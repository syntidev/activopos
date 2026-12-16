import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { shareMetadata } from '@/lib/og/metadata'
import { ProductSchema } from '@/components/catalog/CatalogSeo'
import { getActiveRate } from '@/lib/bcv'
import { subcategoryKey } from '@/lib/subcategory'
import { isCatalogLive, isOutOfStock, CATALOG_WHERE_FILTER , stockDisplayOf } from '@/lib/catalog'
import { isFinancingEffective, readFinancingConfig, toPublicFinancing } from '@/lib/financing'
import { ProductoDetalle } from '../../ProductoDetalle'
import type { PaymentMethod } from '../../CatalogoGrid'
import { CatalogFooter } from '../../CatalogFooter'
import styles from '../../catalogo.module.css'
import { getSession } from '@/lib/auth'
import { catalogoV2Activo } from '@/lib/catalog/v2'
import { FichaV2 } from '../../v2/FichaV2'

interface PageProps {
  params: { slug: string; id: string }
  searchParams?: { vista?: string }
}

function parseImages(raw: string | null): string[] {
  if (!raw) return []
  try { return JSON.parse(raw) as string[] } catch { return [] }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const productId = parseInt(params.id, 10)
  if (isNaN(productId)) return { title: 'Producto no encontrado' }

  // SEC: sin scope por business_id, esta query filtraba por id de producto
  // solamente — un product_id de OTRO tenant filtraba nombre/desc/imagen en
  // el <title>/OG de este slug (IDOR cross-tenant). Mismo scope que la page.
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: params.slug, catalog_active: true, active: true },
    select: { id: true, catalog_plan: true, subscription_active: true, subscription_expires_at: true },
  })
  if (!business || !isCatalogLive(business)) return { title: 'Producto no encontrado' }

  const product = await prisma.product.findFirst({
    where: { id: productId, business_id: business.id, active: true, ...CATALOG_WHERE_FILTER },
    select: { name: true, description: true, updated_at: true },
  })
  if (!product) return { title: 'Producto no encontrado' }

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
      catalog_plan: true, subscription_active: true, subscription_expires_at: true,
      city: true, state: true, catalog_desc: true, catalog_instagram: true,
      catalog_hours: true, legal_name: true, rif: true, address: true,
      catalog_default_currency: true, settings: true,
    },
  })
  if (!business || !isCatalogLive(business)) notFound()

  // Catálogo estándar 360: mismo interruptor que la portada. La vista previa (?vista=v2) solo para el dueño o super_admin.
  const v2 = catalogoV2Activo(business.settings)
  if (v2 || searchParams?.vista === 'v2') {
    const session = v2 ? null : await getSession()
    if (v2 || session?.role === 'super_admin' || (session?.role === 'admin' && session.businessId === business.id)) {
      return <FichaV2 slug={params.slug} businessId={business.id} productId={productId} vista={!v2} />
    }
  }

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
  if (!product) notFound()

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

  const imgs     = parseImages(product.images)
  const priceUsd  = Number(product.price_per_unit_usd ?? product.price_per_kg_usd ?? 0)
  const priceBs   = priceUsd > 0 ? priceUsd * rate : null
  const location  = [business.city, business.state].filter(Boolean).join(', ')

  const relatedRaw = await prisma.product.findMany({
    where: {
      business_id:       business.id,
      active:            true,
      available_in_pos:  true,
      category_id:       product.category_id,
      id:                { not: productId },
      ...CATALOG_WHERE_FILTER,
    },
    select: {
      id:                 true,
      name:               true,
      images:             true,
      price_per_unit_usd: true,
      price_per_kg_usd:   true,
      subcategory:        true,
      sale_mode:          true,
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
    priceUsd: Number(rp.price_per_unit_usd ?? rp.price_per_kg_usd ?? 0),
    byWeight: rp.sale_mode === 'weight',
  }))

  return (
    <div
      data-theme="light"
      className={`${styles.root} ${styles.rootDetail}`}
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
        priceUsd={priceUsd}
        priceBs={priceBs}
        byWeight={product.sale_mode === 'weight'}
        variants={product.variants.map(v => ({
          id:              v.id,
          tipo:            v.tipo,
          valor:           v.valor,
          stock:           hideStock ? null : v.stock,
          soldOut:         v.stock <= 0,
          precio_extra:    Number(v.precio_extra),
          combination_key: v.combination_key,
          variant_group:   v.variant_group,
          sku:             v.sku,
        }))}
        businessName={business.name}
        slug={params.slug}
        rate={rate}
        currency={business.catalog_default_currency}
        paymentMethods={paymentMethods as PaymentMethod[]}
        catalogUrl={`/catalogo/${params.slug}`}
        relatedProducts={relatedProducts}
        businessLogo={business.logo_path}
        outOfStock={outOfStock}
        financing={financing}
        stockHidden={hideStock}
        businessPhone={business.phone ?? ''}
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
      />
    </div>
  )
}
