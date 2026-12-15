import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { shareMetadata } from '@/lib/og/metadata'
import { withSeo } from '@/lib/seo'
import { StoreSchema } from '@/components/catalog/CatalogSeo'
import { getSession } from '@/lib/auth'
import { getActiveRate } from '@/lib/bcv'
import { catalogOpenState } from '@/lib/carta/settings'
import { CatalogoGrid } from './CatalogoGrid'
import { readSynonyms, withDefaultSynonyms } from '@/lib/search-synonyms'
import type { CatalogProduct, PaymentMethod } from './CatalogoGrid'
import { CatalogFooter } from './CatalogFooter'
import { CATALOG_WHERE_FILTER, computeAvailability, effectiveStock, isOutOfStock, isCatalogLive , stockDisplayOf } from '@/lib/catalog'
import styles from './catalogo.module.css'
import { catalogoV2Activo } from '@/lib/catalog/v2'
import { PaginaV2 } from './v2/PaginaV2'

interface PageProps {
  params: { slug: string }
  searchParams?: { vista?: string }
}

function parseImages(raw: string | null): string[] {
  if (!raw) return []
  try { return JSON.parse(raw) as string[] } catch { return [] }
}

/* Fallback de descripción cuando el negocio no escribió catalog_desc (o lo
   desactivó con el toggle): usa el headline real del Segment (oración
   completa tipo "Vendés al kilo. Cobrás en dólares y Bs.") en vez de
   tag_line (categorías separadas por · — menos natural como texto de hero).
   Match EXACTO por slug -- Business.segment usa el vocabulario del wizard
   de /registro (bodega, ferreteria, farmacia...), que NO siempre coincide
   con Segment.slug (ferreterias, farmacias, plural -- ver diagnóstico). Si
   no hay match, cae en null -- mismo comportamiento que "sin segmento". */
async function getSegmentFallbackDesc(segment: string | null): Promise<string | null> {
  if (!segment) return null
  const seg = await prisma.segment.findFirst({ where: { slug: segment }, select: { headline: true } })
  return seg?.headline ?? null
}

async function getBusiness(slug: string) {
  return prisma.business.findFirst({
    where: { catalog_slug: slug, catalog_active: true, active: true },
    select: {
      id:            true,
      name:          true,
      logo_path:     true,
      phone:         true,
      city:          true,
      state:         true,
      legal_name: true,
      rif:        true,
      address:    true,
      catalog_title: true,
      catalog_desc:  true,
      catalog_desc_enabled: true,
      catalog_default_currency: true, settings: true,
      segment:       true,
      catalog_hours:     true,
      catalog_instagram: true,
      catalog_cover_path: true,
      catalog_cover_path_2: true,
      catalog_cover_path_3: true,
      theme_color:   true,
      catalog_plan:            true,
      subscription_active:     true,
      subscription_expires_at: true,
    },
  })
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const biz = await prisma.business.findFirst({
    where:  { catalog_slug: params.slug, active: true },
    select: { name: true, catalog_title: true, catalog_desc: true, updated_at: true, settings: true },
  })
  if (!biz) return { title: 'Catálogo no encontrado' }

  const title       = biz.catalog_title ?? biz.name
  const description = biz.catalog_desc ?? `Catálogo de productos de ${biz.name}`

  // Portada 1200×630 generada (imagen de portada o color de marca + logo + nombre); URL absoluta.
  // SEO del negocio (Configuración > SEO y Analítica): seo_title/seo_description mandan sobre el título y la descripción del catálogo.
  return shareMetadata(withSeo({
    title:       `${title} — Catálogo`,
    description,
    path:        `/c/${params.slug}`,
    imagePath:   `/api/og/portada/${params.slug}?v=${biz.updated_at.getTime()}`,
    imageAlt:    title,
    kind:        'website',
    robots:      'index, follow',
  }, biz.settings))
}

export default async function CatalogoPage({ params, searchParams }: PageProps) {
  const business = await getBusiness(params.slug)
  if (!business) redirect('/catalogo/no-disponible')

  // SEC: bypass del plan-gate solo para el propio negocio — super_admin ve cualquiera
  // (acceso global, igual que el resto del sistema); admin solo el suyo.
  const session = await getSession()
  const isOwnerPreview =
    session?.role === 'super_admin' ||
    (session?.role === 'admin' && session.businessId === business.id)

  if (!isOwnerPreview && !isCatalogLive(business)) redirect('/catalogo/no-disponible')

  // Catálogo estándar 360: interruptor por negocio (Configuración › Tema Visual). El dueño puede verlo antes con ?vista=v2.
  if (catalogoV2Activo(business.settings) || (isOwnerPreview && searchParams?.vista === 'v2')) {
    return <PaginaV2 slug={params.slug} businessId={business.id} vista={!catalogoV2Activo(business.settings)} />
  }

  const [products, rate, stockEntries, paymentMethods, dbCategories] = await Promise.all([
    prisma.product.findMany({
      where: {
        business_id:        business.id,
        active:             true,
        available_in_pos:   true,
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
  ])

  const stockMap = new Map<number, number>()
  for (const e of stockEntries) {
    stockMap.set(
      e.product_id,
      Number(e._sum.quantity ?? 0) - Number(e._sum.waste ?? 0),
    )
  }

  // Serialize products for client component — no Decimal/Date types
  const catalogProducts: CatalogProduct[] = products.map(p => {
    const imgs     = parseImages(p.images)
    const priceUsd = Number(p.price_per_unit_usd ?? p.price_per_kg_usd ?? 0)
    const priceBs  = priceUsd > 0 ? priceUsd * rate : null
    const hideStock = stockDisplayOf(business.settings) === 'status'
    const netQty   = stockMap.get(p.id)
    return {
      id:           p.id,
      name:         p.name,
      description:  p.description,
      image:        imgs[0] ?? null,
      images:       imgs,
      categoryName: p.category?.name ?? null,
      brandId:      p.brand_id ?? null,
      brandName:    p.brand?.name ?? null,
      priceUsd,
      priceBs,
      isService:    p.sale_mode === 'service',
      byWeight:     p.sale_mode === 'weight',
      stockQty:     hideStock || p.sale_mode === 'service' ? null : effectiveStock({ has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
      stockHidden:   hideStock,
      outOfStock:   isOutOfStock({ sale_mode: p.sale_mode, has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
      badge:            p.badge ?? null,
      subcategory:      p.subcategory ?? null,
      isFeatured:       p.is_featured,
      catalogVisibility: p.catalog_visibility ?? 'visible',
      availability:     computeAvailability({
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

  // Categorías ordenadas por sort_order + mapa de color por categoría.
  // Se deriva de `products` (crudo) porque trae category.sort_order/color.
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
  Array.from(catMeta.entries()).forEach(([name, meta]) => { categoryColors[name] = meta.color })

  // Imagen del círculo de categoría: la propia de Category.image_url si existe; si NO
  // (dato faltante, la causa de círculos vacíos en cada demo — nota Carlos 16 jul),
  // fallback a la imagen del primer producto de esa categoría (catalogProducts ya viene
  // ordenado is_featured desc -> el "destacado" representa la categoría). Así el círculo
  // nunca sale vacío aunque nadie haya subido la imagen a mano.
  const categoryImages: Record<string, string | null> = {}
  dbCategories.forEach(c => {
    if (c.image_url) { categoryImages[c.name] = c.image_url; return }
    const firstWithImg = catalogProducts.find(p => p.categoryName === c.name && p.image)
    categoryImages[c.name] = firstWithImg?.image ?? null
  })

  const displayTitle = business.catalog_title ?? business.name
  const location     = [business.city, business.state].filter(Boolean).join(', ')
  const waPhone      = business.phone?.replace(/\D/g, '') ?? ''
  // Toggle apagado -> nada, sin importar si hay texto guardado (no se pierde,
  // solo se oculta). Toggle prendido -> texto propio, o fallback de segmento.
  const businessDesc = business.catalog_desc_enabled
    ? (business.catalog_desc ?? await getSegmentFallbackDesc(business.segment))
    : null

  return (
    <div
      data-theme="light"
      className={styles.root}
      style={business.theme_color
        ? { '--biz-color': business.theme_color } as React.CSSProperties
        : undefined}
    >
      <StoreSchema slug={params.slug} />
      {/* ── CatalogoGrid: header + hero + search + tabs + grid + modals ── */}
      <CatalogoGrid
        searchSynonyms={withDefaultSynonyms(readSynonyms(business.settings))}
        products={catalogProducts}
        categories={categories}
        categoryColors={categoryColors}
        categoryImages={categoryImages}
        slug={params.slug}
        rate={rate}
        currency={business.catalog_default_currency}
        paymentMethods={paymentMethods as PaymentMethod[]}
        businessPhone={waPhone}
        businessName={displayTitle}
        businessLogo={business.logo_path}
        businessCity={location || null}
        businessDesc={businessDesc}
        businessHours={business.catalog_hours ?? null}
        openStatus={catalogOpenState(business.settings)}
        businessInstagram={business.catalog_instagram ?? null}
        heroCover={business.catalog_cover_path ?? null}
        heroCovers={[
          business.catalog_cover_path,
          business.catalog_cover_path_2,
          business.catalog_cover_path_3,
        ].filter((x): x is string => Boolean(x))}
        businessLegalName={business.legal_name ?? null}
        businessRif={business.rif ?? null}
        businessAddress={business.address ?? null}
      />

      <CatalogFooter
        slug={params.slug}
        displayTitle={displayTitle}
        logoPath={business.logo_path}
        catalogDesc={businessDesc}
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
