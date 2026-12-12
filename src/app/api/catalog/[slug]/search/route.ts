import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { catalogLimiter, catalogSearchSlugLimiter, getClientIp } from '@/lib/rate-limit'
import { CATALOG_WHERE_FILTER, isCatalogLive } from '@/lib/catalog'
import { matchVariant, parseSearch, productSearchWhere, type MatchedVariant, type ParsedSearch } from '@/lib/product-search'
import { logError } from '@/lib/safe-log'
import { corregir, sugerir } from '@/lib/search-correction'
import { readSynonyms, withDefaultSynonyms, type SynonymGroups } from '@/lib/search-synonyms'

/**
 * GET /api/catalog/[slug]/search?q=...   (público, sin sesión)
 * Misma búsqueda que Productos y el POS (lib/product-search.ts: nombre, barcode, SKU, "Ref" en la descripción,
 * SKU y barcode de variante), SOLO sobre productos visibles en el catálogo. Devuelve únicamente ids y la talla que
 * coincidió: el catálogo ya tiene los datos de cada producto y los códigos de barras no salen al público.
 *   { ok, q, results: [{ id, matched_variant_id, matched_variant_value, matched_by }] }
 * Con 0 resultados corrige la ortografía contra el vocabulario del negocio y repite: suma
 *   corregido_de / corregido_a   (la búsqueda se hizo con la palabra corregida)
 * y si sigue en 0 suma sugerencias: { productos: [id], categorias: [{ nombre, href }] }. Campos opcionales.
 * Los sinónimos de base (gomas = tenis = zapatillas…) se suman a los del negocio.
 * business_id sale del slug (validado con regex), nunca del cliente.
 */
const slugSchema = z.string().regex(/^[a-z0-9-]{3,50}$/)
const MAX_RESULTS = 60

type Resultado = { id: number } & MatchedVariant

async function buscar(businessId: number, parsed: ParsedSearch, synonyms: SynonymGroups): Promise<Resultado[]> {
  const where = productSearchWhere(parsed, synonyms, { inStockOnly: true })
  if (!where) return []
  const products = await prisma.product.findMany({
    where: {
      business_id:      businessId,
      active:           true,
      available_in_pos: true,
      ...CATALOG_WHERE_FILTER,
      AND:              [where],
    },
    select: { id: true, variants: { where: { is_active: true }, select: { id: true, valor: true, sku: true, barcode: true } } },
    take:   MAX_RESULTS,
  })
  return products
    .map(p => ({ id: p.id, ...matchVariant(p.variants, parsed) }))
    // los que coinciden por una talla concreta (barcode / SKU) primero
    .sort((a, b) => Number(b.matched_variant_id !== null) - Number(a.matched_variant_id !== null))
}

export async function GET(req: NextRequest, { params }: { params: { slug: string } }): Promise<NextResponse> {
  try {
    await catalogLimiter.consume(getClientIp(req))
  } catch {
    return NextResponse.json({ error: 'Demasiadas búsquedas. Espera un momento.' }, { status: 429 })
  }

  const slug = slugSchema.safeParse(params.slug)
  if (!slug.success) return NextResponse.json({ error: 'Slug inválido' }, { status: 400 })

  // Tope por catálogo (además del de IP): muchas IPs no pueden raspar el mismo slug.
  try {
    await catalogSearchSlugLimiter.consume(slug.data)
  } catch {
    return NextResponse.json({ error: 'Demasiadas búsquedas. Espera un momento.' }, { status: 429 })
  }

  try {
    const parsed = parseSearch(req.nextUrl.searchParams.get('q'))
    if (!parsed.q) return NextResponse.json({ ok: true, q: '', results: [] })

    const business = await prisma.business.findFirst({
      where:  { catalog_slug: slug.data, catalog_active: true, active: true },
      select: { id: true, settings: true, catalog_plan: true, subscription_active: true, subscription_expires_at: true },
    })
    if (!business || !isCatalogLive(business)) return NextResponse.json({ error: 'Catálogo no encontrado' }, { status: 404 })

    const synonyms = withDefaultSynonyms(readSynonyms(business.settings))
    const results = await buscar(business.id, parsed, synonyms)
    if (results.length > 0) return NextResponse.json({ ok: true, q: parsed.q, results })

    // 0 resultados: corregir cada palabra contra el vocabulario del negocio y repetir (las tallas no se corrigen).
    const fix = parsed.sizes.length === 0 ? await corregir(business.id, parsed.words) : null
    if (fix) {
      const corregido = fix.join(' ')
      const again = await buscar(business.id, parseSearch(corregido), synonyms)
      if (again.length > 0) {
        return NextResponse.json({ ok: true, q: parsed.q, results: again, corregido_de: parsed.q, corregido_a: corregido })
      }
    }
    return NextResponse.json({ ok: true, q: parsed.q, results: [], sugerencias: await sugerir(business.id, slug.data, fix ?? parsed.words) })
  } catch (err) {
    logError('catalog search error', err)
    return NextResponse.json({ error: 'No se pudo buscar. Intenta de nuevo.' }, { status: 500 })
  }
}
