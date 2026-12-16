import type { Prisma } from '@prisma/client'
import sharp from 'sharp'
import { prisma } from '@/lib/prisma'
import { loadImageBytes } from '@/lib/og/images'
import { esPortadaPropia } from '@/lib/catalog/portada'
import { getActiveRate } from '@/lib/bcv'
import { netByProduct } from '@/lib/sales-returns'
import { catalogOpenState, readCoverMeta } from '@/lib/carta/settings'
import {
  CATALOG_WHERE_FILTER, STATUS_QTY_CAP, computeAvailability, effectiveStock, isOutOfStock, stockDisplayOf,
} from '@/lib/catalog'
import type { EstadoProductoV2, NegocioV2, ProductoV2, SeccionV2, TasaV2 } from '@/types/catalogo-v2'

/**
 * Datos del catálogo estándar 360 (v2) — servidor. Lee lo mismo que la portada actual (page.tsx) y agrega:
 *  - venta por peso (sale_mode='weight', precio por kg),
 *  - "Los más pedidos": ventas NETAS reales de 30 días (lib/sales-returns, fuente única); sin ventas → lista vacía (no se muestra),
 *  - estado abierto/cerrado SOLO con horario por día configurado (settings.carta_hours); sin él → null.
 */

export interface NegocioFila {
  id:                   number
  name:                 string
  catalog_title:        string | null
  logo_path:            string | null
  phone:                string | null
  city:                 string | null
  state:                string | null
  catalog_desc:         string | null
  catalog_hours:        string | null
  catalog_instagram:    string | null
  catalog_cover_path:   string | null
  settings:             unknown
}

/** Columnas del negocio que usan las tres pantallas del 360 (portada, listado y ficha). */
export const NEGOCIO_V2_SELECT = {
  id: true, name: true, catalog_title: true, logo_path: true, phone: true, city: true, state: true, catalog_desc: true,
  catalog_desc_enabled: true, catalog_hours: true, catalog_instagram: true, catalog_cover_path: true, settings: true,
  theme_color: true, updated_at: true,
} as const

/** Negocio + versión de portada, listo para cargarMarcoV2 (respeta el interruptor de la descripción). */
export async function leerNegocioV2(businessId: number): Promise<{ fila: NegocioFila; version: number; color: string | null }> {
  const b = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: NEGOCIO_V2_SELECT })
  return {
    fila:    { ...b, catalog_desc: b.catalog_desc_enabled ? b.catalog_desc : null },
    version: b.updated_at.getTime(),
    color:   b.theme_color,
  }
}

/** Lo que comparten las tres pantallas: encabezado, franja, pedido y pie. */
export interface MarcoV2 {
  negocio: NegocioV2
  tasa:    TasaV2
}

export interface DatosV2 {
  negocio:    NegocioV2
  tasa:       TasaV2
  secciones:  SeccionV2[]
  masPedidos: ProductoV2[]
}

const MAS_PEDIDOS_MAX = 4
const MAS_PEDIDOS_DIAS = 30
/** Anchos de la banda de portada (px). El navegador elige con `sizes`. */
const PORTADA_ANCHOS = [480, 800, 1200, 1600]

/** Medidas reales de la portada (para mostrarla entera y sin salto de diseño). Caché por ruta + versión: se lee una vez. */
const medidas = new Map<string, { ancho: number; alto: number } | null>()
async function medidasPortada(ruta: string, businessId: number, version: number): Promise<{ ancho: number; alto: number } | null> {
  const clave = `${businessId}:${ruta}:${version}`
  if (medidas.has(clave)) return medidas.get(clave)!
  const bytes = await loadImageBytes(ruta, businessId)
  let m: { ancho: number; alto: number } | null = null
  if (bytes) {
    try {
      const meta = await sharp(bytes).rotate().metadata()
      // rotate() no cambia metadata(): con orientación EXIF 5-8 la imagen se ve girada (ancho ↔ alto).
      const girada = (meta.orientation ?? 1) >= 5
      if (meta.width && meta.height) m = girada ? { ancho: meta.height, alto: meta.width } : { ancho: meta.width, alto: meta.height }
    } catch { m = null }
  }
  if (medidas.size > 500) medidas.clear()
  medidas.set(clave, m)
  return m
}

function primeraFoto(raw: string | null): string | null {
  if (!raw) return null
  try {
    const arr = JSON.parse(raw) as unknown
    return Array.isArray(arr) && typeof arr[0] === 'string' ? arr[0] : null
  } catch {
    return null
  }
}

/** dd/mm/aaaa en hora de Caracas (UTC-4 todo el año). */
function fechaCaracas(now: Date): string {
  const d = new Date(now.getTime() - 4 * 3600 * 1000)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`
}

/** Ancla estable por categoría: minúsculas, sin acentos ni signos. */
function anclaDe(nombre: string, usadas: Set<string>): string {
  const base = 'cat-' + (nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x')
  let id = base
  for (let i = 2; usadas.has(id); i++) id = `${base}-${i}`
  usadas.add(id)
  return id
}

export async function cargarMarcoV2(b: NegocioFila, slug: string, portadaVersion: number): Promise<MarcoV2> {
  const [tasa, metodos] = await Promise.all([
    getActiveRate(b.id).then(r => r.rate),
    prisma.paymentMethod.findMany({ where: { business_id: b.id, is_active: true }, select: { name: true, is_financing: true }, orderBy: { sort_order: 'asc' } }),
  ])

  // Horario por día (Configuración › Empresa, settings.carta_hours): sin tramos guardados → null (no se muestra estado).
  const estado = catalogOpenState(b.settings)
  const delivery = ((b.settings ?? {}) as Record<string, unknown>).delivery as Record<string, unknown> | undefined
  const zonas = Array.isArray(delivery?.delivery_zones) ? delivery!.delivery_zones.length : 0
  const tarifa = Number(delivery?.delivery_fee_default ?? 0)
  const portadaUrl = (w: number): string => `/api/catalog/${slug}/portada?w=${w}&v=${portadaVersion}`
  // Solo la portada PROPIA del negocio (subida a sus carpetas). Sin ella → cabecera simple (nombre, logo, horario), nunca una
  // imagen genérica o de marketing. El enfoque es el de Configuración (settings.carta_cover_meta['1']) si existe.
  const propia = esPortadaPropia(b.catalog_cover_path, b.id) ? b.catalog_cover_path! : null
  const medida = propia ? await medidasPortada(propia, b.id, portadaVersion) : null
  const foco = readCoverMeta(b.settings)[0]

  return {
    negocio: {
      slug,
      nombre:       b.catalog_title ?? b.name,
      logo:         b.logo_path,
      zona:         [b.city, b.state].filter(Boolean).join(', ') || null,
      descripcion:  b.catalog_desc,
      telefono:     b.phone?.replace(/\D/g, '') ?? '',
      instagram:    b.catalog_instagram,
      horarioTexto: b.catalog_hours,
      estado:       estado ? { abierto: estado.open, texto: estado.label } : null,
      portada:      medida
        ? {
          src:    portadaUrl(800),
          srcSet: PORTADA_ANCHOS.map(w => `${portadaUrl(w)} ${w}w`).join(', '),
          ancho:  medida.ancho,
          alto:   medida.alto,
          foco:   `${foco?.focus_x ?? 50}% ${foco?.focus_y ?? 50}%`,
        }
        : null,
      metodosPago:  metodos.map(m => m.name),
      financiadora: metodos.find(m => m.is_financing)?.name ?? null,
      entrega:      delivery?.delivery_enabled ? { tarifaUsd: zonas === 0 && tarifa > 0 ? tarifa : null, zonas } : null,
    },
    tasa: { valor: tasa, fecha: fechaCaracas(new Date()) },
  }
}

/**
 * Productos del catálogo como ProductoV2 (precio por kg o unidad, estado, tope). `filtro` acota la consulta (p. ej. una
 * categoría para "relacionados"); siempre dentro del negocio y con el mismo filtro público del catálogo.
 */
export async function cargarProductosV2(
  businessId: number, settings: unknown, filtro: Prisma.ProductWhereInput = {}, take?: number,
): Promise<ProductoV2[]> {
  const productos = await prisma.product.findMany({
    where: { ...filtro, business_id: businessId, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER },
    select: {
      id: true, name: true, images: true, sale_mode: true, has_variants: true, min_stock: true,
      price_per_unit_usd: true, price_per_kg_usd: true, availability: true, catalog_visibility: true, is_featured: true,
      category: { select: { name: true } },
      variants: { where: { is_active: true }, select: { stock: true } },
    },
    orderBy: [{ is_featured: 'desc' }, { name: 'asc' }],
    take,
  })
  const existencias = await prisma.inventoryEntry.groupBy({
    by: ['product_id'],
    where: { business_id: businessId, ...(take !== undefined || Object.keys(filtro).length > 0 ? { product_id: { in: productos.map(p => p.id) } } : {}) },
    _sum: { quantity: true, waste: true },
  })

  const netos = new Map<number, number>()
  for (const e of existencias) netos.set(e.product_id, Number(e._sum.quantity ?? 0) - Number(e._sum.waste ?? 0))
  const soloEstado = stockDisplayOf(settings) === 'status'

  return productos.map(p => {
    const porPeso = p.sale_mode === 'weight'
    // Por peso manda el precio por kg; si no hay, el de unidad (igual que el POS).
    const precio = Number((porPeso ? p.price_per_kg_usd ?? p.price_per_unit_usd : p.price_per_unit_usd ?? p.price_per_kg_usd) ?? 0)
    const net = netos.get(p.id) ?? null
    const disp = computeAvailability({
      sale_mode: p.sale_mode, availability: p.availability ?? 'in_stock', net_stock: net,
      min_stock: p.min_stock !== null ? Number(p.min_stock) : null, has_variants: p.has_variants, variants: p.variants,
    })
    const agotado = isOutOfStock({ sale_mode: p.sale_mode, has_variants: p.has_variants, variants: p.variants, net_stock: net })
    const estado: EstadoProductoV2 =
      disp === 'discontinued' ? 'descontinuado'
      : p.catalog_visibility === 'on_request' || precio <= 0 ? 'consultar'
      : agotado || disp === 'out_of_stock' ? 'agotado'
      : 'disponible'
    const stock = effectiveStock({ has_variants: p.has_variants, variants: p.variants, net_stock: net })
    return {
      id:           p.id,
      nombre:       p.name,
      foto:         primeraFoto(p.images),
      categoria:    p.category?.name ?? null,
      precioUsd:    precio,
      porPeso,
      estado,
      conVariantes: p.has_variants && p.variants.length > 0,
      tope:         p.sale_mode === 'service' ? null : soloEstado ? STATUS_QTY_CAP : Math.max(0, stock),
      pocas:        disp === 'low_stock',
    }
  })
}

/** Secciones en el orden de las categorías del negocio; sin categoría → "Otros" al final. Agotados al final de cada sección. */
export function agruparSecciones(lista: ProductoV2[], categorias: string[]): SeccionV2[] {
  const usadas = new Set<string>()
  const porCat = new Map<string, ProductoV2[]>()
  const otros: ProductoV2[] = []
  for (const p of lista) {
    if (p.categoria) porCat.set(p.categoria, [...(porCat.get(p.categoria) ?? []), p])
    else otros.push(p)
  }
  const nombres = categorias.filter(n => porCat.has(n))
  for (const n of Array.from(porCat.keys())) if (!nombres.includes(n)) nombres.push(n)
  const alFinal = (xs: ProductoV2[]): ProductoV2[] => [...xs.filter(p => p.estado !== 'agotado'), ...xs.filter(p => p.estado === 'agotado')]
  const secciones: SeccionV2[] = nombres.map(n => ({ id: anclaDe(n, usadas), nombre: n, productos: alFinal(porCat.get(n) ?? []) }))
  if (otros.length) secciones.push({ id: anclaDe('otros', usadas), nombre: 'Otros', productos: alFinal(otros) })
  return secciones
}

export async function cargarCatalogoV2(
  b: NegocioFila, slug: string, portadaVersion: number, opciones: { masPedidos?: boolean } = {},
): Promise<DatosV2> {
  const conMasPedidos = opciones.masPedidos ?? true
  const desde = new Date(Date.now() - MAS_PEDIDOS_DIAS * 24 * 3600 * 1000)
  const [marco, lista, categorias, ventas] = await Promise.all([
    cargarMarcoV2(b, slug, portadaVersion),
    cargarProductosV2(b.id, b.settings),
    prisma.category.findMany({ where: { business_id: b.id, active: true }, select: { name: true }, orderBy: [{ sort_order: 'asc' }, { name: 'asc' }] }),
    conMasPedidos ? netByProduct(b.id, desde) : Promise.resolve(null),
  ])

  const secciones = agruparSecciones(lista, categorias.map(c => c.name))

  // Los más pedidos: unidades/kg netos de 30 días; solo productos que hoy se pueden pedir.
  const masPedidos = ventas ? lista
    .filter(p => p.estado === 'disponible' && (ventas.get(p.id)?.netQty ?? 0) > 0)
    .sort((a, c) => (ventas.get(c.id)!.netQty - ventas.get(a.id)!.netQty) || a.nombre.localeCompare(c.nombre))
    .slice(0, MAS_PEDIDOS_MAX) : []

  return { ...marco, secciones, masPedidos }
}
