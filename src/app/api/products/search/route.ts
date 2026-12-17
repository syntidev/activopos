import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { getActiveRate } from '@/lib/bcv'
import { canSeeCosts } from '@/lib/redact'
import { prisma } from '@/lib/prisma'
import { matchVariant, parseSearch, productSearchWhere, type ParsedSearch } from '@/lib/product-search'
import { readSynonyms, withDefaultSynonyms } from '@/lib/search-synonyms'
import { corregirPalabra, vocabularioDe } from '@/lib/pos-modo-cuentas'

const MAX_IDS = 50

function parseImages(raw: string | null): string[] | null {
  if (!raw) return null
  try { return JSON.parse(raw) as string[] } catch { return null }
}

export async function GET(req: NextRequest) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    const sp           = req.nextUrl.searchParams
    // Búsqueda única (lib/product-search.ts): nombre, barcode, SKU, "Ref" en descripción, SKU y barcode de variante.
    let parsed         = parseSearch(sp.get('q'))
    // Sinónimos del negocio (business.settings.search_synonyms) + los de base, igual que el catálogo: solo SUMAN coincidencias.
    const business     = parsed.q ? await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true } }) : null
    const synonyms     = withDefaultSynonyms(readSynonyms(business?.settings))
    const searchWhere  = productSearchWhere(parsed, synonyms)
    // fuzzy=1 (Modo Caja): con 0 resultados, corrige 1 error de escritura en palabras de ≥5 letras contra los nombres del negocio.
    // Un "código" sin dígitos ("smahs") es una palabra, no un barcode: también se corrige.
    const fuzzy        = sp.get('fuzzy') === '1'
    let corregidoA: string | null = null
    // limit no numérico, vacío o ≤0 → 20 (antes parseInt('abc') = NaN y la búsqueda volvía vacía sin error).
    const rawLimit     = parseInt(sp.get('limit') ?? '', 10)
    const limit        = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20
    const includeEmpty = sp.get('include_empty') !== 'false'

    // Búsqueda por id exacto (hidratar borradores del POS con rol cajero): ?id=12 o ?id=12,15,40 (máx. 50).
    // Mismo formato de respuesta; el orden es el de los ids pedidos; los que no existen o son de otro negocio no salen.
    const idParam = sp.get('id')
    let ids: number[] | null = null
    if (idParam !== null) {
      const parts = idParam.split(',').map(s => s.trim())
      if (parts.length > MAX_IDS || parts.some(s => !/^\d{1,9}$/.test(s))) {
        return NextResponse.json({ error: `El parámetro id acepta de 1 a ${MAX_IDS} ids numéricos separados por coma.` }, { status: 400 })
      }
      ids = Array.from(new Set(parts.map(Number)))
    }

    if (ids === null && !searchWhere) return NextResponse.json({ ok: true, products: [] })

    const findProducts = (where: NonNullable<typeof searchWhere> | null) => db.product.findMany({
        where: {
          // business_id inyectado por el tenant layer
          active:       true,
          is_available: true,
          ...(ids !== null ? { id: { in: ids } } : { AND: [where!] }),
        },
        select: {
          id:                 true,
          name:               true,
          sku:                true,
          barcode:            true,
          sale_mode:          true,
          product_type:       true,
          base_unit_label:    true,
          price_per_unit_usd: true,
          price_per_kg_usd:   true,
          cost_per_unit_usd:  true,
          wholesale_price_usd:        true,
          wholesale_price_per_kg_usd: true,
          images:             true,
          has_variants:       true,
          is_favorite:        true,
          min_stock:          true,
          variants: {
            where:   { is_active: true },
            select:  {
              id:           true,
              tipo:         true,
              valor:        true,
              precio_extra: true,
              price_usd:    true,
              divisa_price_usd: true,
              stock:        true,
              sku:          true,
              barcode:      true,
              color_hex:    true,
              sort_order:   true,
            },
            orderBy: [{ sort_order: 'asc' }],
          },
        },
        take: 50,
      })

    const [firstHits, stockAgg, rate] = await Promise.all([
      findProducts(searchWhere),
      db.inventoryEntry.groupBy({
        by:   ['product_id'],
        // business_id inyectado por el tenant layer
        _sum: { quantity: true, waste: true },
      }),
      getActiveRate(session.businessId).then(r => r.rate),
    ])

    let rawProducts = firstHits
    if (fuzzy && ids === null && rawProducts.length === 0 && parsed.sizes.length === 0 && !/\d/.test(parsed.code ?? '')) {
      const corregido = await corregirConsulta(parsed, db)
      if (corregido) {
        const again = parseSearch(corregido)
        const where = productSearchWhere(again, synonyms)
        if (where) {
          const hits = await findProducts(where)
          if (hits.length > 0) { rawProducts = hits; parsed = again; corregidoA = corregido }
        }
      }
    }
    const q = parsed.q

    const stockMap = new Map(
      stockAgg.map(s => [
        s.product_id,
        Number(s._sum.quantity ?? 0) - Number(s._sum.waste ?? 0),
      ])
    )

    const qLower = q.toLowerCase()

    const scored = rawProducts
      .map(p => {
        const net_qty  = stockMap.get(p.id) ?? 0
        const priceUsd =
          p.sale_mode === 'weight'
            ? (p.price_per_kg_usd   ? Number(p.price_per_kg_usd)   : null)
            : (p.price_per_unit_usd ? Number(p.price_per_unit_usd) : null)

        const match = matchVariant(p.variants, parsed)
        const nameLower = p.name.toLowerCase()
        let score       = nameLower === qLower ? 100 : nameLower.startsWith(qLower) ? 60 : 20
        if (p.is_favorite) score += 5
        // Un barcode exacto (del producto o de una de sus tallas) va SIEMPRE primero: Enter en el POS toma el primer resultado.
        if (match.matched_by === 'barcode' || (parsed.code !== null && p.barcode === parsed.code)) score += 1000
        else if (match.matched_by === 'sku') score += 500

        return {
          id:                 p.id,
          name:               p.name,
          sku:                p.sku,
          sale_mode:          p.sale_mode,
          base_unit_label:    p.base_unit_label,
          price_per_unit_usd: p.price_per_unit_usd ? Number(p.price_per_unit_usd) : null,
          price_per_kg_usd:   p.price_per_kg_usd   ? Number(p.price_per_kg_usd)   : null,
          // Solo admin ve costos (mismo criterio que GET /api/products: canSeeCosts); cajero y mesero nunca. El servidor toma el costo de la DB al vender.
          cost_per_unit_usd:  !canSeeCosts(session.role) ? null : (p.cost_per_unit_usd ? Number(p.cost_per_unit_usd) : null),
          wholesale_price_usd:        p.wholesale_price_usd        != null ? Number(p.wholesale_price_usd)        : null,
          wholesale_price_per_kg_usd: p.wholesale_price_per_kg_usd != null ? Number(p.wholesale_price_per_kg_usd) : null,
          images:             parseImages(p.images),
          has_variants:       p.has_variants,
          // price_usd = precio propio de la talla (override absoluto, sin equivalente Divisa); null si usa el del producto.
          variants:           p.variants.map(v => ({ ...v, precio_extra: Number(v.precio_extra), price_usd: v.price_usd != null ? Number(v.price_usd) : null, divisa_price_usd: v.divisa_price_usd != null ? Number(v.divisa_price_usd) : null })),
          // Talla que coincidió (barcode exacto o SKU único): id y valor; null si fue otra coincidencia.
          ...match,
          is_favorite:        p.is_favorite,
          stock:              { net_qty },
          price_bs:           priceUsd ? Math.round(priceUsd * rate * 100) / 100 : null,
          _score:             score,
        }
      })
      .filter(p => includeEmpty || p.stock.net_qty > 0)
      .sort((a, b) => ids !== null ? ids.indexOf(a.id) - ids.indexOf(b.id) : b._score - a._score)
      .slice(0, ids !== null ? MAX_IDS : limit)
      .map(({ _score, ...p }) => p)

    return NextResponse.json({ ok: true, products: scored, rate, ...(corregidoA ? { corregido_a: corregidoA } : {}) })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}

type TenantDb = Awaited<ReturnType<typeof getAuthenticatedTenant>>['db']

/** "smahs burguer" → "smash burger": cada palabra de ≥5 letras se acerca (1 error, transposición incluida) al vocabulario de los nombres. */
async function corregirConsulta(parsed: ParsedSearch, db: TenantDb): Promise<string | null> {
  const nombres = await db.product.findMany({ where: { active: true, is_available: true }, select: { name: true }, take: 5000 })
  const vocab = vocabularioDe(nombres.map(n => n.name))
  let cambio = false
  const palabras = parsed.words.map(w => {
    const c = corregirPalabra(w, vocab)
    if (c) { cambio = true; return c }
    return w
  })
  return cambio ? palabras.join(' ') : null
}
