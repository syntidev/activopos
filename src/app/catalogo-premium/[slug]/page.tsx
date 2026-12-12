import { divisaPriceOf } from '@/lib/catalog-divisa'
import { redirect, notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { sinPrecio } from '@/lib/catalog-sin-precio'
import { prisma } from '@/lib/prisma'
import { shareMetadata } from '@/lib/og/metadata'
import { withSeo } from '@/lib/seo'
import { StoreSchema } from '@/components/catalog/CatalogSeo'
import { parseKitConfig } from '@/lib/kit-config'
import { getSession } from '@/lib/auth'
import { getActiveRate } from '@/lib/bcv'
import { CatalogoGrid } from './CatalogoGrid'
import { readSynonyms, withDefaultSynonyms } from '@/lib/search-synonyms'
import { readTrustStrip } from '@/lib/trust-strip'
import { businessDateKey } from '@/lib/business-day'
import type { CatalogProduct, PaymentMethod } from './CatalogoGrid'
import { CatalogFooter } from './CatalogFooter'
import { getCartelera } from './cartelera'
import { fotosAutomaticas, prepararFotos, readDeporteFotos } from '@/lib/catalog-deportes-fotos'
import { CONFIG_SCHEMAS, isSectionType } from '@/lib/landing-sections'
import type { RenderableLandingSection, CollectionGridProduct } from '@/lib/landing-sections'
import { CATALOG_WHERE_FILTER, computeAvailability, effectiveStock, isOutOfStock, isCatalogLive , stockDisplayOf } from '@/lib/catalog'
import styles from './catalogo.module.css'
import { readCobroEffective } from '@/lib/cobro-precios'

interface PageProps {
  params: { slug: string }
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

// Resuelve las secciones collection_grid: {collection_id} guardado en DB ->
// nombre + productos activos de esa colección, mismo tenant. Batched (1 query
// para todas las secciones) en vez de N+1. Colecciones sin productos activos
// o inexistentes se descartan silenciosamente (mismo criterio que config corrupta).
async function resolveCollectionGridSections(
  sections: RenderableLandingSection[],
  businessId: number,
  rate: number,
  divisaActive: boolean,
): Promise<RenderableLandingSection[]> {
  const collectionIds = Array.from(new Set(
    sections
      .filter((s): s is Extract<RenderableLandingSection, { type: 'collection_grid' }> => s.type === 'collection_grid')
      .map(s => s.config.collection_id),
  ))
  if (collectionIds.length === 0) return sections

  const collections = await prisma.collection.findMany({
    where:   { id: { in: collectionIds }, business_id: businessId, active: true },
    select: {
      id: true, name: true,
      products: {
        select: {
          product: {
            select: {
              id: true, name: true, images: true, has_variants: true,
              price_per_unit_usd: true, price_per_kg_usd: true,
              wholesale_price_usd: true, wholesale_price_per_kg_usd: true,
              active: true, catalog_visibility: true,
            },
          },
        },
      },
    },
  })

  const byId = new Map(collections.map(c => {
    const products: CollectionGridProduct[] = c.products
      .map(pc => pc.product)
      .filter(p => p.active && p.catalog_visibility !== 'hidden')
      .map(sinPrecio)
      .map(p => {
        const priceUsd = Number(p.price_per_unit_usd ?? p.price_per_kg_usd ?? 0)
        return {
          id:       p.id,
          name:     p.name,
          image:    parseImages(p.images)[0] ?? null,
          priceUsd,
          priceBs:  priceUsd > 0 ? priceUsd * rate : null,
          divisaUsd: divisaActive ? divisaPriceOf(p) : null,
          hasVariants: p.has_variants,
          catalogVisibility: p.catalog_visibility,
        }
      })
    return [c.id, { name: c.name, products }]
  }))

  return sections.flatMap((s): RenderableLandingSection[] => {
    if (s.type !== 'collection_grid') return [s]
    const resolved = byId.get(s.config.collection_id)
    // Colección inexistente/de otro tenant -> se descarta (config corrupta,
    // mismo criterio que el resto de landing sections). Colección real con
    // products:[] SÍ se mantiene -- el componente muestra un placeholder en
    // vez de desaparecer, para que la sección quede lista desde ya y solo
    // falte cargar productos reales de la línea 200K.
    if (!resolved) return []
    return [{
      id: s.id, order: s.order, type: 'collection_grid',
      config: { ...s.config, collection_name: resolved.name, products: resolved.products },
    }]
  })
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
      kit200k_config:       true,
      catalog_deportes_fotos: true,
      theme_color:   true,
      catalog_plan:            true,
      catalog_template:        true,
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

export default async function CatalogoPage({ params }: PageProps) {
  const business = await getBusiness(params.slug)
  if (!business) redirect('/catalogo/no-disponible')

  // Aislamiento de plantilla: este fork es exclusivo de tenants con
  // catalog_template='premium'. Sin bypass de owner/super_admin -- a
  // diferencia del plan-gate de abajo, esto no es un preview, es la
  // plantilla que el negocio tiene asignada.
  if (business.catalog_template !== 'premium') notFound()

  // SEC: bypass del plan-gate solo para el propio negocio — super_admin ve cualquiera
  // (acceso global, igual que el resto del sistema); admin solo el suyo.
  const session = await getSession()
  const isOwnerPreview =
    session?.role === 'super_admin' ||
    (session?.role === 'admin' && session.businessId === business.id)

  if (!isOwnerPreview && !isCatalogLive(business)) redirect('/catalogo/no-disponible')

  const [products, rate, stockEntries, paymentMethods, dbCategories, landingSectionRows, brandRows] = await Promise.all([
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
      select:  { id: true, name: true, color: true, sort_order: true, image_url: true },
      orderBy: { sort_order: 'asc' },
    }),
    // Landing Sections (Fase 1) — directo por Prisma, igual que products/categories:
    // esta página es un server component sin sesión de usuario (visitante anónimo),
    // así que /api/landing-sections (autenticado, getAuthenticatedTenant) no aplica
    // acá. Try/catch propio: un fallo acá nunca debe tumbar el resto del catálogo.
    prisma.landingSection.findMany({
      where:   { business_id: business.id, visible: true },
      select:  { id: true, type: true, order: true, config: true },
      orderBy: { order: 'asc' },
    }).catch((error: unknown) => {
      // Degrada sin tumbar el catálogo, pero deja evidencia: sin este log, una
      // caída de DB/pool se veía como "la página a veces trae menos secciones".
      console.error('[catalogo-premium] landing_sections falló, se renderiza sin secciones', { slug: params.slug, business_id: business.id, error })
      return []
    }),
    // "Comprá por marca" (Configuración > Marcas) — mismo motivo que Landing
    // Sections: server component sin sesión, /api/brands no aplica acá.
    prisma.brand.findMany({
      where:   { business_id: business.id, visible: true },
      select:  { id: true, name: true, image_url: true, search_term: true },
      orderBy: { order: 'asc' },
    }).catch((error: unknown) => {
      console.error('[catalogo-premium] brands falló, se renderiza sin marcas', { slug: params.slug, business_id: business.id, error })
      return []
    }),
  ])

  // Config es JSON crudo en DB — se revalida contra el mismo schema Zod que la
  // API de admin usa para escribir (fuente única de verdad). Una fila con tipo
  // desconocido o config corrupta se descarta en vez de romper el render.
  const parsedSections = landingSectionRows.flatMap(row => {
    if (!isSectionType(row.type)) return []
    const parsed = CONFIG_SCHEMAS[row.type].safeParse(row.config)
    if (!parsed.success) return []
    return [{ id: row.id, order: row.order, type: row.type, config: parsed.data } as RenderableLandingSection]
  })

  // collection_grid solo guarda collection_id en DB -- acá se resuelve nombre +
  // productos vía Prisma directo (mismo motivo que Landing Sections: page.tsx es
  // server component sin sesión, GET /api/collections/[slug]/products es
  // autenticado y no aplica a un visitante anónimo). Una query batched (in:) en
  // vez de N+1 por sección. Colección sin productos activos o inexistente -> la
  // sección se descarta, no rompe el resto del catálogo.
  const landingSections = await resolveCollectionGridSections(parsedSections, business.id, rate, readCobroEffective(business.settings).divisaActive)

  // Cartelera de campaña (grid premium 1+4): null si no hay una activa o si le
  // faltan productos. Un fallo acá nunca tumba el catálogo: se registra (para
  // que quede evidencia) y se cae al bloque de colección de siempre.
  const cartelera = await getCartelera(business.id, rate, readCobroEffective(business.settings).divisaActive).catch((error: unknown) => {
    console.error('[catalogo-premium] cartelera falló, se usa el bloque de colección', { slug: params.slug, business_id: business.id, error })
    return null
  })

  const stockMap = new Map<number, number>()
  for (const e of stockEntries) {
    stockMap.set(
      e.product_id,
      Number(e._sum.quantity ?? 0) - Number(e._sum.waste ?? 0),
    )
  }

  // Serialize products for client component — no Decimal/Date types
  const catalogProducts: CatalogProduct[] = products.map(sinPrecio).map(p => {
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
      divisaUsd: readCobroEffective(business.settings).divisaActive ? divisaPriceOf(p) : null,
      priceBs,
      isService:    p.sale_mode === 'service',
      stockQty:     hideStock || p.sale_mode === 'service' ? null : effectiveStock({ has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
      stockHidden:   hideStock,

      outOfStock:   isOutOfStock({ sale_mode: p.sale_mode, has_variants: p.has_variants, variants: p.variants, net_stock: netQty ?? null }),
      badge:            p.badge ?? null,
      subcategory:      p.subcategory ?? null,
      gender:           p.gender,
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

  // product_list / category_list: se resuelven contra lo que el catálogo YA cargó
  // (mismos filtros de visibilidad que el grid), sin query extra salvo el modo
  // automático por colección. Sección sin nada visible -> se descarta.
  const listCollectionIds = landingSections.flatMap(s =>
    s.type === 'product_list' && s.config.collection_id ? [s.config.collection_id] : [])
  const collectionLinks = listCollectionIds.length === 0 ? [] : await prisma.productCollection.findMany({
    where:  { collection_id: { in: listCollectionIds }, collection: { business_id: business.id, active: true } },
    select: { collection_id: true, product_id: true },
  }).catch((error: unknown) => {
    console.error('[catalogo-premium] product_list por colección falló, se omite', { slug: params.slug, business_id: business.id, error })
    return []
  })
  const productById       = new Map(catalogProducts.map(p => [p.id, p]))
  const categoryOfProduct = new Map(products.map(p => [p.id, p.category_id]))
  const renderSections = landingSections.flatMap((s): RenderableLandingSection[] => {
    if (s.type === 'product_list') {
      const c = s.config
      const list = c.modo === 'manual'
        ? (c.product_ids ?? []).flatMap(id => productById.get(id) ?? [])
        : catalogProducts
            .filter(p => c.category_id != null
              ? categoryOfProduct.get(p.id) === c.category_id
              : collectionLinks.some(l => l.collection_id === c.collection_id && l.product_id === p.id))
            .slice(0, c.cantidad_maxima ?? 8)
      if (list.length === 0) return []
      return [{ ...s, config: { ...c, products: list.map(p => ({
        id: p.id, name: p.name, image: p.image, priceUsd: p.priceUsd, priceBs: p.priceBs, divisaUsd: p.divisaUsd ?? null, hasVariants: p.variants.length > 0, catalogVisibility: p.catalogVisibility,
      })) } }]
    }
    if (s.type === 'category_list') {
      // Solo categorías con productos visibles -- el link filtra el catálogo por
      // nombre, una categoría vacía llevaría a una página en blanco.
      const categoriesOut = s.config.category_ids.flatMap(id => {
        const cat = dbCategories.find(c => c.id === id)
        return cat && catMeta.has(cat.name) ? [{ name: cat.name, image: categoryImages[cat.name] ?? null }] : []
      })
      if (categoriesOut.length === 0) return []
      return [{ ...s, config: { ...s.config, categories: categoriesOut } }]
    }
    return [s]
  })

  // Tarjetas de "¿Qué practicas?": la foto propia manda sobre la automática. `products` ya excluye los ocultos.
  const deporteFotos = await prepararFotos({
    ...fotosAutomaticas(products.map(p => ({
      description: p.description, images: parseImages(p.images), isFeatured: p.is_featured, createdAt: p.created_at.getTime(),
    }))),
    ...readDeporteFotos(business.catalog_deportes_fotos),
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
        trustStrip={readTrustStrip(business.settings)}
        dayKey={businessDateKey()}
        businessId={business.id}
        products={catalogProducts}
        categories={categories}
        categoryColors={categoryColors}
        categoryImages={categoryImages}
        landingSections={renderSections}
        cartelera={cartelera}
        deporteFotos={deporteFotos}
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
        businessDesc={businessDesc}
        businessHours={business.catalog_hours ?? null}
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
