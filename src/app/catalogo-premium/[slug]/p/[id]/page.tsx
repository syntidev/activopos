import { divisaPriceOf } from '@/lib/catalog-divisa'
import { chipMethods, readCobroEffective } from '@/lib/cobro-precios'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { shareMetadata } from '@/lib/og/metadata'
import { ProductSchema } from '@/components/catalog/CatalogSeo'
import { parseKitConfig } from '@/lib/kit-config'
import { GUIDE_MODELS, garminGuideEnabled, isGarminBrand, matchModelIndex } from '@/lib/garmin-guide'
import { serverCatalogHref } from '@/lib/catalog-links-server'
import { getActiveRate } from '@/lib/bcv'
import { subcategoryKey } from '@/lib/subcategory'
import { readFichaConfianza } from '@/lib/ficha-confianza'
import { brandSlug, resolveVitrinaBrand } from '@/lib/vitrina'
import type { VitrinaContext } from '@/types/vitrina'
import { isCatalogLive, isOutOfStock, CATALOG_WHERE_FILTER , stockDisplayOf } from '@/lib/catalog'
import { isFinancingEffective, readFinancingConfig, toPublicFinancing } from '@/lib/financing'
import { recordarCategoria } from '@/lib/tienda-404'
import { ProductoDetalle } from '../../ProductoDetalle'
import type { PaymentMethod } from '../../CatalogoGrid'
import { CatalogFooter } from '../../CatalogFooter'
import styles from '../../catalogo.module.css'

interface PageProps {
  params: { slug: string; id: string }
  /** ?vitrina=<marca>: la ficha se abrió desde una vitrina de marca (ver /marca/[marca]). */
  searchParams: { vitrina?: string }
}

function parseImages(raw: string | null): string[] {
  if (!raw) return []
  try { return JSON.parse(raw) as string[] } catch { return [] }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const productId = parseInt(params.id, 10)

  // SEC: sin scope por business_id, esta query filtraba por id de producto
  // solamente — un product_id de OTRO tenant filtraba nombre/desc/imagen en
  // el <title>/OG de este slug (IDOR cross-tenant). Mismo scope que la page.
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: params.slug, catalog_active: true, active: true },
    select: { id: true, name: true, catalog_plan: true, subscription_active: true, subscription_expires_at: true },
  })
  if (!business || !isCatalogLive(business)) return { title: 'Producto no encontrado' }
  // La 404 de la tienda: el título termina en el negocio, no en "| ActivoPOS".
  const noEncontrado: Metadata = { title: { absolute: `Producto no encontrado | ${business.name}` } }
  if (isNaN(productId)) return noEncontrado

  const product = await prisma.product.findFirst({
    where: { id: productId, business_id: business.id, active: true, ...CATALOG_WHERE_FILTER },
    select: { name: true, description: true, updated_at: true },
  })
  if (!product) return noEncontrado

  // Tarjeta 1200×630 generada (JPEG liviano, URL absoluta); ?v= cambia al editar el producto y WhatsApp renueva la vista previa.
  return shareMetadata({
    title:       product.name,
    description: product.description ?? `Ver ${product.name} en el catálogo`,
    path:        `/c/${params.slug}/p/${productId}`,
    imagePath:   `/api/og/producto/${params.slug}/${productId}?v=${product.updated_at.getTime()}`,
    imageAlt:    product.name,
    kind:        'product',
  })
}

const RELATED_MAX = 4

export default async function ProductoPage({ params, searchParams }: PageProps) {
  const productId = parseInt(params.id, 10)
  if (isNaN(productId)) notFound()

  const business = await prisma.business.findFirst({
    where:  { catalog_slug: params.slug, catalog_active: true, active: true },
    select: {
      id: true, name: true, phone: true, theme_color: true, logo_path: true,
      catalog_plan: true, catalog_template: true, subscription_active: true, subscription_expires_at: true,
      city: true, state: true, catalog_desc: true, catalog_instagram: true,
      catalog_hours: true, legal_name: true, rif: true, address: true,
      catalog_default_currency: true, settings: true, kit200k_config: true,
    },
  })
  if (!business || !isCatalogLive(business)) notFound()
  // Aislamiento de plantilla — ver nota en ../../page.tsx.
  if (business.catalog_template !== 'premium') notFound()

  const [product, rate, paymentMethods] = await Promise.all([
    prisma.product.findFirst({
      where: {
        id:               productId,
        business_id:      business.id,
        active:           true,
        available_in_pos: true,
        ...CATALOG_WHERE_FILTER,
      },
      include: {
        category: { select: { name: true, color: true } },
        brand:    { select: { name: true } },
        variants: {
          where:  { is_active: true },
          select: { id: true, tipo: true, valor: true, stock: true, precio_extra: true, combination_key: true, variant_group: true, sku: true },
        },
      },
    }),
    getActiveRate(business.id).then(r => r.rate),
    prisma.paymentMethod.findMany({
      where:   { business_id: business.id, is_active: true },
      select:  { id: true, name: true, type: true, is_financing: true },
      orderBy: { sort_order: 'asc' },
    }),
  ])
  if (!product) {
    await recordarCategoria(business.id, productId)   // ordena los sugeridos del 404 de la tienda
    notFound()
  }
  const isGarminProduct = isGarminBrand(product.brand?.name)
  const garminModelIdx = isGarminProduct ? matchModelIndex(product.name) : null

  // Contexto vitrina: solo vale si la marca existe, es visible y es la del producto; si no, ficha normal
  // (un ?vitrina= ajeno nunca acota ni cambia nada).
  const vitrinaBrand = searchParams.vitrina ? await resolveVitrinaBrand(business.id, searchParams.vitrina) : null
  const vitrina: VitrinaContext | undefined = vitrinaBrand && product.brand_id === vitrinaBrand.id
    ? {
        href:       serverCatalogHref('premium', params.slug, `/marca/${brandSlug(vitrinaBrand.name)}`),
        marca:      brandSlug(vitrinaBrand.name),
        brandName:  vitrinaBrand.name,
        brandImage: vitrinaBrand.image_url,
      }
    : undefined
  // Anterior/siguiente y relacionados solo de la misma marca cuando hay vitrina.
  const brandScope = vitrinaBrand && vitrina ? { brand_id: vitrinaBrand.id } : {}

  // Anterior/Siguiente: mismo orden que la home (sort_order, luego id como
  // desempate estable), dentro de la categoría del producto -- o de todo el
  // catálogo si no tiene categoría, nunca "sin navegación" por esa causa.
  const adjacentWhere = {
    business_id:       business.id,
    active:            true,
    available_in_pos:  true,
    category_id:       product.category_id,
    ...brandScope,
    ...CATALOG_WHERE_FILTER,
  }
  const [prevRaw, nextRaw] = await Promise.all([
    prisma.product.findFirst({
      where: {
        ...adjacentWhere,
        OR: [
          { sort_order: { lt: product.sort_order } },
          { sort_order: product.sort_order, id: { lt: product.id } },
        ],
      },
      select:  { id: true, name: true },
      orderBy: [{ sort_order: 'desc' }, { id: 'desc' }],
    }),
    prisma.product.findFirst({
      where: {
        ...adjacentWhere,
        OR: [
          { sort_order: { gt: product.sort_order } },
          { sort_order: product.sort_order, id: { gt: product.id } },
        ],
      },
      select:  { id: true, name: true },
      orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
    }),
  ])

  // Agotado + visible SÍ abre; solo se bloquea la compra (el API de pedido valida igual).
  const stockAgg = await prisma.inventoryEntry.aggregate({
    where: { business_id: business.id, product_id: product.id },
    _sum:  { quantity: true, waste: true },
  })
  const outOfStock = isOutOfStock({
    sale_mode:    product.sale_mode,
    has_variants: product.has_variants,
    variants:     product.variants,
    net_stock:    Number(stockAgg._sum.quantity ?? 0) - Number(stockAgg._sum.waste ?? 0),
  })

  const hideStock = stockDisplayOf(business.settings) === 'status'



  // Sello: producto marcado Y toggle del negocio activo; si falta uno, no se muestra nada.
  // Elegible = financiamiento activado en Configuración Y producto no excluido (por defecto todos entran).
  const financingCfg = readFinancingConfig(business.settings, business.id)
  const financing = isFinancingEffective(financingCfg, product) ? toPublicFinancing(financingCfg) : null

  const imgs      = parseImages(product.images)
  // "Solo consulta": ningún precio ni existencia viaja al navegador.
  const onRequest = product.catalog_visibility === 'on_request'
  const priceUsd     = onRequest ? 0 : Number(product.price_per_unit_usd ?? product.price_per_kg_usd ?? 0)
  const priceBs      = priceUsd > 0 ? priceUsd * rate : null
  const payMethods   = chipMethods(paymentMethods, business.settings)
  const location  = [business.city, business.state].filter(Boolean).join(', ')

  const relatedRaw = await prisma.product.findMany({
    where: {
      business_id:       business.id,
      active:            true,
      available_in_pos:  true,
      category_id:       product.category_id,
      id:                { not: productId },
      ...brandScope,
      ...CATALOG_WHERE_FILTER,
    },
    select: {
      id:                 true,
      name:               true,
      images:             true,
      price_per_unit_usd: true,
      price_per_kg_usd:   true,
      subcategory:        true,
      catalog_visibility: true,
    },
    orderBy: { is_featured: 'desc' },
  })
  // Primero la misma subcategoría (por clave normalizada), luego el resto de la categoría; máximo 4.
  const subKey = product.subcategory ? subcategoryKey(product.subcategory) : null
  const isSameSub = (sub: string | null): boolean => subKey !== null && sub !== null && subcategoryKey(sub) === subKey
  const relatedProducts = [...relatedRaw]
    .sort((a, b) => Number(isSameSub(b.subcategory)) - Number(isSameSub(a.subcategory)))
    .slice(0, RELATED_MAX)
    .map(rp => ({
    id:       rp.id,
    name:     rp.name,
    image:    parseImages(rp.images)[0] ?? null,
    priceUsd: rp.catalog_visibility === 'on_request' ? null : Number(rp.price_per_unit_usd ?? rp.price_per_kg_usd ?? 0),
  }))

  return (
    <div
      data-theme="light"
      className={`${styles.root} ${styles.rootDetail} ${onRequest ? styles.rootConsulta : ''}`}
      style={business.theme_color
        ? ({ '--biz-color': business.theme_color } as React.CSSProperties)
        : undefined}
    >
      <ProductSchema slug={params.slug} id={product.id} />
      <ProductoDetalle
        productId={product.id}
        name={product.name}
        description={product.description}
        images={imgs}
        categoryName={product.category?.name ?? null}
        subcategory={product.subcategory ?? null}
        categoryColor={product.category?.color ?? null}
        catalogVisibility={product.catalog_visibility}
        priceUsd={priceUsd}
        divisaUsd={!onRequest && readCobroEffective(business.settings).divisaActive ? divisaPriceOf(product) : null}
        confianza={readFichaConfianza(business.settings)}
        divisaMethods={payMethods.divisa}
        bsMethods={payMethods.bs}
        priceBs={priceBs}
        variants={product.variants.map(v => ({
          id:              v.id,
          tipo:            v.tipo,
          valor:           v.valor,
          stock:           hideStock || onRequest ? null : v.stock,
          soldOut:         !onRequest && v.stock <= 0,
          precio_extra:    onRequest ? 0 : Number(v.precio_extra),
          combination_key: v.combination_key,
          variant_group:   v.variant_group,
          sku:             v.sku,
        }))}
        businessName={business.name}
        slug={params.slug}
        rate={rate}
        currency={business.catalog_default_currency}
        paymentMethods={paymentMethods as PaymentMethod[]}
        catalogUrl={serverCatalogHref('premium', params.slug)}
        showKitLink={(() => { const k = parseKitConfig(business.kit200k_config); return k.mostrar_en_header })()}
        garminGuideHref={isGarminProduct && garminGuideEnabled(business.settings) ? serverCatalogHref('premium', params.slug, `/guia/garmin?producto=${product.id}`) : null}
        garminModelName={garminModelIdx !== null ? GUIDE_MODELS[garminModelIdx].name : product.name}
        relatedProducts={relatedProducts}
        prevProduct={prevRaw}
        nextProduct={nextRaw}
        businessLogo={business.logo_path}
        outOfStock={!onRequest && outOfStock}
        financing={onRequest ? null : financing}
        stockHidden={hideStock}
        businessCity={location || null}
        businessDesc={business.catalog_desc ?? null}
        businessPhone={business.phone ?? ''}
        businessInstagram={business.catalog_instagram ?? null}
        businessHours={business.catalog_hours ?? null}
        vitrina={vitrina}
      />
      <CatalogFooter
        slug={params.slug}
        displayTitle={business.name}
        logoPath={business.logo_path}
        catalogDesc={business.catalog_desc ?? null}
        rif={business.rif ?? null}
        address={business.address ?? null}
        location={location}
        waPhone={business.phone?.replace(/\D/g, '') ?? ''}
        phone={business.phone}
        catalogInstagram={business.catalog_instagram ?? null}
        catalogHours={business.catalog_hours ?? null}
        hideNav={!!vitrina}
      />
    </div>
  )
}
