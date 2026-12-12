import { divisaPriceOf } from '@/lib/catalog-divisa'
import { notFound } from 'next/navigation'
import { sinPrecio } from '@/lib/catalog-sin-precio'
import { prisma } from '@/lib/prisma'
import { parseKitConfig } from '@/lib/kit-config'
import { getSession } from '@/lib/auth'
import { getActiveRate } from '@/lib/bcv'
import { CatalogoGrid } from './CatalogoGrid'
import { readSynonyms, withDefaultSynonyms } from '@/lib/search-synonyms'
import type { CatalogProduct, PaymentMethod } from './CatalogoGrid'
import { CatalogFooter } from './CatalogFooter'
import { CATALOG_WHERE_FILTER, computeAvailability, effectiveStock, isOutOfStock, isCatalogLive , stockDisplayOf } from '@/lib/catalog'
import styles from './catalogo.module.css'
import { serializeJsonLd } from '@/lib/seo-schema'
import { siteOrigin } from '@/lib/og/site-url'
import { serverCatalogHref } from '@/lib/catalog-links-server'
import { readCobroEffective } from '@/lib/cobro-precios'

export interface PageProps {
  params: { slug: string }
  searchParams: { categoria?: string; sub?: string; buscar?: string; marca?: string; deporte?: string; talla?: string | string[] }
}

function parseImages(raw: string | null): string[] {
  if (!raw) return []
  try { return JSON.parse(raw) as string[] } catch { return [] }
}

/** Tienda y Marcas: mismos datos, mismo marco (header, menú, barra inferior, pie); cambia el contenido. */
export async function TiendaPagina({ params, searchParams, modo }: PageProps & { modo: 'productos' | 'marcas' }) {
  const business = await prisma.business.findFirst({
    where: { catalog_slug: params.slug, catalog_active: true, active: true },
    select: {
      id:                      true,
      name:                    true,
      logo_path:               true,
      phone:                   true,
      city:                    true,
      state:                   true,
      catalog_title:           true,
      catalog_desc:            true,
      catalog_default_currency: true, settings: true,
      catalog_hours:           true,
      catalog_instagram:       true,
      catalog_cover_path:      true,
      catalog_cover_path_2:    true,
      catalog_cover_path_3:    true,
      theme_color:             true,
      catalog_plan:            true,
      kit200k_config:          true,
      catalog_template:        true,
      subscription_active:     true,
      subscription_expires_at: true,
      legal_name:              true,
      rif:                     true,
      address:                 true,
    },
  })
  if (!business) notFound()
  // Aislamiento de plantilla — ver nota en ../page.tsx.
  if (business.catalog_template !== 'premium') notFound()

  const session = await getSession()
  const isOwnerPreview =
    session?.role === 'super_admin' ||
    (session?.role === 'admin' && session.businessId === business.id)
  if (!isOwnerPreview && !isCatalogLive(business)) notFound()

  const [products, rate, stockEntries, paymentMethods, dbCategories, brandRows] = await Promise.all([
    prisma.product.findMany({
      where: {
        business_id:      business.id,
        active:           true,
        available_in_pos: true,
        ...CATALOG_WHERE_FILTER,
      },
      include: {
        category: { select: { name: true, color: true, sort_order: true } },
        brand:    { select: { name: true } },
        variants: {
          where:  { is_active: true },
          select: { id: true, tipo: true, valor: true, stock: true, precio_extra: true, combination_key: true, variant_group: true, sku: true },
        },
      },
      orderBy: [{ is_featured: 'desc' }, { category_id: 'asc' }, { name: 'asc' }],
    }),
    getActiveRate(business.id).then(r => r.rate),
    prisma.inventoryEntry.groupBy({
      by:    ['product_id'],
      where: { business_id: business.id },
      _sum:  { quantity: true, waste: true },
    }),
    prisma.paymentMethod.findMany({
      where:   { business_id: business.id, is_active: true },
      select:  { id: true, name: true, type: true, is_financing: true },
      orderBy: { sort_order: 'asc' },
    }),
    prisma.category.findMany({
      where:   { business_id: business.id, active: true },
      select:  { name: true, color: true, sort_order: true, image_url: true },
      orderBy: { sort_order: 'asc' },
    }),
    // "Marca" del panel de filtros -- mismo query que ../page.tsx (home).
    prisma.brand.findMany({
      where:   { business_id: business.id, visible: true },
      select:  { id: true, name: true, image_url: true, search_term: true },
      orderBy: { order: 'asc' },
    }).catch((error: unknown) => {
      console.error('[catalogo-premium] brands falló en /productos, se renderiza sin marcas', { slug: params.slug, business_id: business.id, error })
      return []
    }),
  ])

  const stockMap = new Map<number, number>()
  for (const e of stockEntries) {
    stockMap.set(
      e.product_id,
      Number(e._sum.quantity ?? 0) - Number(e._sum.waste ?? 0),
    )
  }

  const catalogProducts: CatalogProduct[] = products.map(sinPrecio).map(p => {
    const imgs     = parseImages(p.images)
    const priceUsd = Number(p.price_per_unit_usd ?? p.price_per_kg_usd ?? 0)
    const priceBs  = priceUsd > 0 ? priceUsd * rate : null
    const hideStock = stockDisplayOf(business.settings) === 'status'

    const netQty   = stockMap.get(p.id)
    return {
      id:                p.id,
      name:              p.name,
      description:       p.description,
      image:             imgs[0] ?? null,
      images:            imgs,
      categoryName:      p.category?.name ?? null,
      brandId:           p.brand_id ?? null,
      brandName:         p.brand?.name ?? null,
      priceUsd,
      divisaUsd: readCobroEffective(business.settings).divisaActive ? divisaPriceOf(p) : null,
      priceBs,
      isService:         p.sale_mode === 'service',
      stockQty:          hideStock || p.sale_mode === 'service' ? null : effectiveStock({ has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
      stockHidden:        hideStock,

      outOfStock:        isOutOfStock({ sale_mode: p.sale_mode, has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
      badge:             p.badge ?? null,
      subcategory:       p.subcategory ?? null,
      gender:            p.gender,
      isFeatured:        p.is_featured,
      catalogVisibility: p.catalog_visibility ?? 'visible',
      availability:      computeAvailability({
        sale_mode:    p.sale_mode,
        availability: p.availability ?? 'in_stock',
        net_stock:    netQty ?? null,
        min_stock:    p.min_stock !== null ? Number(p.min_stock) : null,
        has_variants: p.has_variants,
        variants:     p.variants,
      }),
      variants: p.variants.map(v => ({
        id:              v.id,
        tipo:            v.tipo,
        valor:           v.valor,
        stock:           hideStock ? null : v.stock,
        soldOut:         v.stock <= 0,
        precio_extra:    Number(v.precio_extra),
        combination_key: v.combination_key,
        variant_group:   v.variant_group,
        sku:             v.sku,
      })),
    }
  })

  const catMeta = new Map<string, { sortOrder: number; color: string | null }>()
  for (const p of products) {
    const c = p.category
    if (c?.name && !catMeta.has(c.name)) {
      catMeta.set(c.name, { sortOrder: c.sort_order, color: c.color })
    }
  }
  const categories = Array.from(catMeta.keys()).sort(
    (a, b) => (catMeta.get(a)!.sortOrder - catMeta.get(b)!.sortOrder) || a.localeCompare(b),
  )
  const categoryColors: Record<string, string | null> = {}
  Array.from(catMeta.entries()).forEach(([name, meta]) => {
    categoryColors[name] = meta.color
  })

  const categoryImages: Record<string, string | null> = {}
  dbCategories.forEach(c => { categoryImages[c.name] = c.image_url ?? null })

  const displayTitle = business.catalog_title ?? business.name
  const location     = [business.city, business.state].filter(Boolean).join(', ')
  const waPhone      = business.phone?.replace(/\D/g, '') ?? ''

  return (
    <div
      data-theme="light"
      className={styles.root}
      style={business.theme_color
        ? ({ '--biz-color': business.theme_color } as React.CSSProperties)
        : undefined}
    >
      {modo === 'marcas' && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd({
            '@context': 'https://schema.org',
            '@type': 'ItemList',
            itemListElement: brandRows
              .filter(b => catalogProducts.some(p => p.brandId === b.id))
              .map((b, i) => ({ '@type': 'ListItem', position: i + 1, name: b.name, url: `${siteOrigin()}${serverCatalogHref('premium', params.slug, `/productos?marca=${b.id}`)}` })),
          }) }}
        />
      )}
      <CatalogoGrid
        searchSynonyms={withDefaultSynonyms(readSynonyms(business.settings))}
        businessId={business.id}
        products={catalogProducts}
        categories={categories}
        categoryColors={categoryColors}
        categoryImages={categoryImages}
        brands={brandRows}
        showKitLink={(() => { const k = parseKitConfig(business.kit200k_config); return k.activo && k.mostrar_en_header })()}
        slug={params.slug}
        rate={rate}
        currency={business.catalog_default_currency}
        paymentMethods={paymentMethods as PaymentMethod[]}
        businessPhone={waPhone}
        businessName={displayTitle}
        businessLogo={business.logo_path}
        businessCity={location || null}
        businessDesc={business.catalog_desc ?? null}
        businessHours={business.catalog_hours ?? null}
        businessInstagram={business.catalog_instagram ?? null}
        heroCover={null}
        heroCovers={[
          business.catalog_cover_path,
          business.catalog_cover_path_2,
          business.catalog_cover_path_3,
        ].filter((x): x is string => Boolean(x))}
        businessLegalName={business.legal_name ?? null}
        businessRif={business.rif ?? null}
        businessAddress={business.address ?? null}
        catalogMode={modo}
        initialCategory={searchParams.categoria ?? null}
        initialSub={searchParams.sub ?? null}
        initialQuery={[searchParams.buscar].flat()[0] ?? null}
        initialDeporte={searchParams.deporte ?? null}
        initialTallas={[searchParams.talla ?? []].flat().map(t => t.slice(0, 12)).slice(0, 8)}
        initialBrandId={/^\d{1,9}$/.test(searchParams.marca ?? '') ? Number(searchParams.marca) : null}
      />
      <CatalogFooter
        slug={params.slug}
        displayTitle={displayTitle}
        logoPath={business.logo_path}
        catalogDesc={business.catalog_desc ?? null}
        rif={business.rif ?? null}
        address={business.address ?? null}
        location={location}
        waPhone={waPhone}
        phone={business.phone}
        catalogInstagram={business.catalog_instagram ?? null}
        catalogHours={business.catalog_hours ?? null}
      />
    </div>
  )
}
