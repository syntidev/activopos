import { cache } from 'react'
import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { isCatalogLive, isOutOfStock, CATALOG_WHERE_FILTER } from '@/lib/catalog'
import { parseKitConfig } from '@/lib/kit-config'
import { whatsappUrl } from '@/lib/whatsapp-message'
import type { Tienda404Datos, Tienda404Producto } from '@/types/tienda-404'

const SLUG_RE = /^[a-z0-9-]{1,60}$/
const SUGERIDOS = 6
const CANDIDATOS = 60

/**
 * Contexto de la petición para el 404 de la tienda. `not-found.tsx` no recibe params: el layout del catálogo fija el slug
 * y la ficha fija la categoría del producto que ya no existe. `cache` de React es por petición, así que nada se filtra entre tiendas.
 */
const contexto = cache((): { slug: string | null; categoriaId: number | null } => ({ slug: null, categoriaId: null }))

export const fijarTienda = (slug: string): void => { contexto().slug = slug }
export const tiendaDeLaPeticion = (): string | null => contexto().slug
export const categoriaDeLaPeticion = (): number | null => contexto().categoriaId

/** Producto retirado u oculto: si todavía existe, su categoría ordena los sugeridos. Siempre con business_id. */
export async function recordarCategoria(businessId: number, productId: number): Promise<void> {
  const p = await prisma.product.findFirst({ where: { id: productId, business_id: businessId }, select: { category_id: true } })
  contexto().categoriaId = p?.category_id ?? null
}

const imagenDe = (raw: string | null): string | null => {
  try { return (JSON.parse(raw ?? '[]') as string[])[0] ?? null } catch { return null }
}

/** Nombre del negocio para el título de la pestaña. null = no es una tienda premium viva. */
export async function nombreTienda404(slug: string): Promise<string | null> {
  if (!SLUG_RE.test(slug)) return null
  const b = await prisma.business.findFirst({
    where: { catalog_slug: slug, catalog_active: true, active: true, catalog_template: 'premium' }, select: { name: true },
  })
  return b?.name ?? null
}

/** Metadata de una 404 de la tienda: "<frase> | <negocio>" (absolute: sin "| ActivoPOS"). Sin tienda viva, la frase sola. */
export async function metaNoEncontrada(frase: string, slug: string | null): Promise<Metadata> {
  const nombre = slug ? await nombreTienda404(slug) : null
  return { title: nombre ? { absolute: `${frase} | ${nombre}` } : frase, robots: 'noindex, follow' }
}

/** Datos de la 404 con marca de la tienda. null = no es una tienda premium viva → queda la 404 de ActivoPOS. */
export async function cargarTienda404(slug: string, categoriaId: number | null): Promise<Tienda404Datos | null> {
  if (!SLUG_RE.test(slug)) return null
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: slug, catalog_active: true, active: true, catalog_template: 'premium' },
    select: {
      id: true, name: true, phone: true, logo_path: true, theme_color: true, city: true, state: true, catalog_desc: true,
      catalog_instagram: true, catalog_hours: true, rif: true, address: true, kit200k_config: true,
      catalog_plan: true, subscription_active: true, subscription_expires_at: true,
    },
  })
  if (!business || !isCatalogLive(business)) return null

  const [candidatos, rate] = await Promise.all([
    prisma.product.findMany({
      where:   { business_id: business.id, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER },
      select:  {
        id: true, name: true, images: true, price_per_unit_usd: true, price_per_kg_usd: true, catalog_visibility: true,
        category_id: true, sale_mode: true, has_variants: true, category: { select: { name: true } },
        variants: { where: { is_active: true }, select: { stock: true } },
      },
      orderBy: [{ is_featured: 'desc' }, { id: 'desc' }],
      take:    CANDIDATOS,
    }),
    getActiveRate(business.id).then(r => r.rate),
  ])
  // Primero la misma categoría (si se conoce), después los destacados; sort estable = el orden de la consulta se conserva.
  const elegidos = [...candidatos]
    .sort((a, b) => Number(b.category_id === categoriaId && categoriaId !== null) - Number(a.category_id === categoriaId && categoriaId !== null))
    .slice(0, SUGERIDOS)
  const stock = await prisma.inventoryEntry.groupBy({
    by: ['product_id'], where: { business_id: business.id, product_id: { in: elegidos.map(p => p.id) } }, _sum: { quantity: true, waste: true },
  })
  const neto = new Map(stock.map(s => [s.product_id, Number(s._sum.quantity ?? 0) - Number(s._sum.waste ?? 0)]))

  const productos: Tienda404Producto[] = elegidos.map(p => {
    const consulta = p.catalog_visibility === 'on_request'
    const usd = consulta ? 0 : Number(p.price_per_unit_usd ?? p.price_per_kg_usd ?? 0)
    return {
      id: p.id, name: p.name, image: imagenDe(p.images), categoryName: p.category?.name ?? null,
      priceUsd: usd, priceBs: usd > 0 ? usd * rate : null, catalogVisibility: p.catalog_visibility,
      hasVariants: p.has_variants,
      outOfStock: !consulta && isOutOfStock({ sale_mode: p.sale_mode, has_variants: p.has_variants, variants: p.variants, net_stock: neto.get(p.id) ?? 0 }),
    }
  })
  return {
    slug,
    nombre: business.name,
    logo: business.logo_path,
    color: business.theme_color,
    ciudad: [business.city, business.state].filter(Boolean).join(', ') || null,
    descripcion: business.catalog_desc,
    instagram: business.catalog_instagram,
    horario: business.catalog_hours,
    rif: business.rif,
    direccion: business.address,
    telefono: business.phone,
    mostrarKit: parseKitConfig(business.kit200k_config).mostrar_en_header,
    whatsapp: whatsappUrl(business.phone, `Hola, busqué un producto en ${business.name} y ya no está disponible. ¿Me ayudas?`),
    misma_categoria: categoriaId !== null && productos.length > 0 && elegidos[0].category_id === categoriaId,
    productos,
  }
}
