import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { unstable_cache } from 'next/cache'
import { sinPrecio } from '@/lib/catalog-sin-precio'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { catalogLimiter, getClientIp } from '@/lib/rate-limit'
import { isFinancingEffective, readFinancingConfig, toPublicFinancing } from '@/lib/financing'
import { CATALOG_WHERE_FILTER, computeAvailability, effectiveStock, isOutOfStock, isCatalogLive , stockDisplayOf } from '@/lib/catalog'

const slugSchema = z.string().regex(/^[a-z0-9-]{3,50}$/)

function parseImages(raw: string | null): string[] {
  if (!raw) return []
  try { return JSON.parse(raw) as string[] } catch { return [] }
}

// Cachea business+products 60s por slug — son los 2 datos que solo cambian
// cuando el dueño edita algo (revalidados on-demand vía revalidateTag desde
// products/route.ts). rate e inventoryEntry quedan FUERA: rate ya tiene su
// propio cache de 1h en DB (lib/bcv.ts), e inventoryEntry debe ser fresco
// siempre — cachearlo arriesga overselling en catálogos con checkout.
function getCachedCatalogData(slug: string) {
  return unstable_cache(
    async () => {
      const business = await prisma.business.findFirst({
        where: { catalog_slug: slug, catalog_active: true, active: true },
        select: {
          id:           true,
          name:         true,
          logo_path:    true,
          phone:        true,
          city:         true,
          state:        true,
          catalog_title: true,
          catalog_desc:  true,
          theme_color:   true,
          catalog_plan:            true,
          subscription_active:     true,
          subscription_expires_at: true,
          settings:                true,
        },
      })
      if (!business) return null

      const products = await prisma.product.findMany({
        where: {
          business_id:        business.id,
          active:             true,
          available_in_pos:   true,
          ...CATALOG_WHERE_FILTER,
        },
        select: {
          has_variants:       true,
          variants:           { where: { is_active: true }, select: { stock: true } },
          id:                 true,
          name:               true,
          description:        true,
          price_per_unit_usd: true,
          price_per_kg_usd:   true,
          sku:                true,
          images:             true,
          sale_mode:          true,
          base_unit_label:    true,
          min_stock:          true,
          badge:              true,
          subcategory:        true,
          gender:             true,
          is_featured:        true,
          availability:       true,
          catalog_visibility: true,
          brand_id:           true,
          financing_excluded: true,
          brand: { select: { name: true } },
          category: { select: { name: true } },
        },
        orderBy: [{ is_featured: 'desc' }, { category_id: 'asc' }, { name: 'asc' }],
      })

      return { business, products }
    },
    ['catalog-data', slug],
    { revalidate: 60, tags: [`catalog-${slug}`] },
  )()
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    await catalogLimiter.consume(getClientIp(_req))
  } catch {
    return NextResponse.json(
      { error: 'Demasiados intentos. Intenta más tarde.' },
      { status: 429 }
    )
  }

  const parsed = slugSchema.safeParse(params.slug)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid slug' }, { status: 400 })
  }

  const { data: slug } = parsed

  const cached = await getCachedCatalogData(slug)

  if (!cached || !isCatalogLive(cached.business)) {
    return NextResponse.json({ error: 'Catálogo no encontrado' }, { status: 404 })
  }

  const { business, products } = cached
  // Financiamiento configurable por negocio; un producto aplica si está activado Y no está excluido.
  const financingCfg = readFinancingConfig(business.settings, business.id)

  // No filtrar campos de suscripción al público
  // settings contiene config interna (delivery, etc.): nunca va al público.
  const { catalog_plan, subscription_active, subscription_expires_at, settings: _settings, ...publicBusiness } = business

  const [rate, stockEntries] = await Promise.all([
    getActiveRate(business.id).then(r => r.rate),
    prisma.inventoryEntry.groupBy({
      by:    ['product_id'],
      where: { business_id: business.id },
      _sum:  { quantity: true, waste: true },
    }),
  ])

  const stockMap = new Map<number, number>()
  for (const e of stockEntries) {
    stockMap.set(
      e.product_id,
      Number(e._sum.quantity ?? 0) - Number(e._sum.waste ?? 0),
    )
  }

  return NextResponse.json({
    ok:       true,
    business: {
      ...publicBusiness,
      catalog_title: publicBusiness.catalog_title ?? publicBusiness.name,
      financing:     toPublicFinancing(financingCfg),
    },
    products: products.map(sinPrecio).map(p => {
      const imgs     = parseImages(p.images)
      const priceUsd = Number(p.price_per_unit_usd ?? p.price_per_kg_usd ?? 0)
      const hideStock = stockDisplayOf(business.settings) === 'status'
      const netQty   = stockMap.get(p.id)
      const isService = p.sale_mode === 'service'
      return {
        id:            p.id,
        name:          p.name,
        description:   p.description,
        sku:           p.sku,
        price_usd:     priceUsd > 0 ? priceUsd : null,
        price_bs:      priceUsd > 0 ? Math.round(priceUsd * rate * 100) / 100 : null,
        image_url:     imgs[0] ?? null,
        sale_mode:     p.sale_mode,
        base_unit_label: p.base_unit_label,
        category_name:      p.category?.name ?? null,
        brand_id:           p.brand_id,
        financing_available: isFinancingEffective(financingCfg, p),
        brand_name:         p.brand?.name ?? null,
        badge:              p.badge ?? 'none',
        subcategory:        p.subcategory ?? null,
        gender:             p.gender,
        is_featured:        p.is_featured,
        stockQty:           hideStock || isService ? null : effectiveStock({ has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
        stockHidden:         hideStock,
        outOfStock:         isOutOfStock({ sale_mode: p.sale_mode, has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
        availability:       computeAvailability({
          sale_mode:    p.sale_mode,
          availability: p.availability ?? 'in_stock',
          net_stock:    netQty ?? null,
          min_stock:    p.min_stock !== null ? Number(p.min_stock) : null,
          has_variants: p.has_variants,
          variants:     p.variants,
        }),
        catalog_visibility: p.catalog_visibility,
      }
    }),
    rate,
  })
}
