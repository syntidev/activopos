import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { businessHour } from '@/lib/business-day'
import { isSoldOutToday } from '@/lib/carta/options'
import { REALIZED_SALE_STATUSES } from '@/lib/sales-returns'
import type { ApiPOSProduct } from '@/lib/pos-products'
import type { RitualDTO, ServicioContexto } from '@/types/servicio'
import { MOMENTOS, asistenteDe, franjaDeHora, readServicioAjustes, servicioParaUsuario, textoEnTrato, tipoPorNombre } from './momentos'
import type { Momento, ServicioAjustes, TipoCategoria } from './momentos'
import { calcularPares } from './pares'
import type { Cesta, ParesPorFranja } from './pares'

/**
 * Servicio inteligente — lado servidor: contexto del motor (rituales, tipos de producto y sugerencias reales) y lectura de
 * los ajustes. Todo filtrado por business_id de la sesión; quien llama lo pasa desde getSession().
 */

/** Roles que trabajan cuentas (Modo Caja y /mesero) y por tanto reciben tips. */
export const ROLES_SERVICIO = ['super_admin', 'admin', 'cashier', 'mesero'] as const
export const puedeUsarServicio = (role: string): boolean => (ROLES_SERVICIO as readonly string[]).includes(role)
export const esDueno = (role: string): boolean => role === 'admin' || role === 'super_admin'

/** Ventana de ventas para ordenar las sugerencias (lo que más sale primero). */
const DIAS_VENTAS = 30
/** Sugerencias por tipo que viajan al cliente (la primera es la que se ofrece; el resto cubre si se agota en el turno). */
const SUGERENCIAS_MAX = 3

const esMomento = (m: string): m is Momento => (MOMENTOS as readonly string[]).includes(m)

/* ── "Combina con…": pares reales de sale_items con caché por negocio ── */

/** Ventana de ventas para los pares. */
export const DIAS_PARES = 60
/** Caché por negocio y umbrales: los pares se recalculan a lo sumo cada 10 min (o al guardar Configuración › Servicio). */
const PARES_TTL_MS = 10 * 60_000
/** Tope de líneas leídas por cálculo (un negocio muy grande usa las más recientes; un café no llega ni cerca). */
const LINEAS_MAX = 200_000

interface EntradaPares { clave: string; at: number; pares: ParesPorFranja }
/** En globalThis: una sola caché aunque el módulo se cargue en varios bundles de rutas. */
const cachePares: Map<number, EntradaPares> = ((globalThis as { __servicioPares?: Map<number, EntradaPares> }).__servicioPares ??= new Map())

/** Olvida los pares del negocio (el dueño cambió los umbrales): el próximo contexto los recalcula. */
export function invalidarPares(businessId: number): void { cachePares.delete(businessId) }

/** Pares de los últimos 60 días por franja horaria. Una sola consulta (sin N+1) sobre el índice sales(business_id, status, created_at). */
export async function paresDelNegocio(businessId: number, ajustes: Pick<ServicioAjustes, 'soporte_min' | 'confianza_min'>): Promise<ParesPorFranja> {
  const clave = `${ajustes.soporte_min}:${ajustes.confianza_min}`
  const ahora = Date.now()
  const c = cachePares.get(businessId)
  if (c && c.clave === clave && ahora - c.at < PARES_TTL_MS) return c.pares

  const desde = new Date(ahora - DIAS_PARES * 86_400_000)
  const filas = await prisma.$queryRaw<Array<{ sid: number; at: Date; pid: number }>>`
    SELECT s.id AS sid, s.created_at AS at, si.product_id AS pid
    FROM sales s
    JOIN sale_items si ON si.sale_id = s.id
    WHERE s.business_id = ${businessId}
      AND s.status IN (${Prisma.join([...REALIZED_SALE_STATUSES])})
      AND s.created_at >= ${desde}
    ORDER BY s.id DESC
    LIMIT ${Prisma.raw(String(LINEAS_MAX))}`
  const porVenta = new Map<number, Cesta>()
  for (const f of filas) {
    const sid = Number(f.sid)
    let cesta = porVenta.get(sid)
    if (!cesta) porVenta.set(sid, (cesta = { franja: franjaDeHora(businessHour(new Date(f.at))), productos: [] }))
    cesta.productos.push(Number(f.pid))
  }
  const pares = calcularPares(Array.from(porVenta.values()), { soporteMin: ajustes.soporte_min, confianzaMin: ajustes.confianza_min })
  cachePares.set(businessId, { clave, at: ahora, pares })
  return pares
}

/** Ids de los productos sugeridos (consecuentes) y de sus orígenes en todos los pares. */
function idsDePares(pares: ParesPorFranja): { sugeridos: Set<number>; origenes: Set<number> } {
  const sugeridos = new Set<number>()
  const origenes = new Set<number>()
  for (const porProducto of Object.values(pares)) {
    for (const [a, lista] of Object.entries(porProducto)) {
      origenes.add(Number(a))
      for (const p of lista) sugeridos.add(p.id)
    }
  }
  return { sugeridos, origenes }
}

export async function leerAjustes(businessId: number): Promise<ServicioAjustes> {
  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true } })
  return readServicioAjustes(b?.settings)
}

export async function leerRituales(businessId: number, soloActivos: boolean): Promise<RitualDTO[]> {
  const filas = await prisma.servicioRitual.findMany({
    where:   { business_id: businessId, ...(soloActivos ? { activo: true } : {}) },
    orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    select:  { id: true, texto: true, momento: true, activo: true, orden: true },
  })
  return filas.flatMap(r => (esMomento(r.momento) ? [{ ...r, momento: r.momento }] : []))
}

/** Tipo efectivo de cada categoría activa: el que eligió el dueño o, sin elección, el deducido del nombre. */
export async function tiposDeCategoria(businessId: number, ajustes: ServicioAjustes): Promise<Array<{ id: number; nombre: string; tipo: TipoCategoria; deducido: TipoCategoria }>> {
  const cats = await prisma.category.findMany({
    where:   { business_id: businessId, active: true },
    orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    select:  { id: true, name: true, requires_preparation: true },
  })
  return cats.map(c => {
    const deducido = tipoPorNombre(c.name, c.requires_preparation)
    return { id: c.id, nombre: c.name, deducido, tipo: ajustes.tipos_categoria[String(c.id)] ?? deducido }
  })
}

/** Contexto completo del motor para el usuario de la sesión. Con el asistente apagado no se calcula nada más. */
export async function contextoServicio(businessId: number, userId: number): Promise<ServicioContexto> {
  const ajustes = await leerAjustes(businessId)
  const base: ServicioContexto = {
    activo:       servicioParaUsuario(ajustes, userId),
    asistente:    asistenteDe(ajustes),
    apagadoPorMi: ajustes.activo && ajustes.usuarios_off.includes(userId),
    ajustes:      { chequeo_min: ajustes.chequeo_min, quieta_min: ajustes.quieta_min, max_por_cuenta: ajustes.max_por_cuenta },
    rituales:     [],
    tipos:        {},
    sugerencias:  { postre: [], bebida: [] },
    combina:      { activo: false, pares: { todo: {}, manana: {}, mediodia: {}, tarde: {}, noche: {} }, productos: {}, nombres: {} },
  }
  if (!base.activo) return base

  const [rituales, categorias, pares] = await Promise.all([
    // Un ritual tal cual salió de una plantilla se dice en el trato del asistente; los escritos por el dueño no se tocan.
    leerRituales(businessId, true).then(rs => rs.map(r => ({ ...r, texto: textoEnTrato(r.texto, base.asistente.trato, r.momento) }))),
    tiposDeCategoria(businessId, ajustes),
    ajustes.combina_activo ? paresDelNegocio(businessId, ajustes) : Promise.resolve(null),
  ])
  const tipoDeCat = new Map(categorias.filter(c => c.tipo !== 'otro').map(c => [c.id, c.tipo as Exclude<TipoCategoria, 'otro'>]))
  const { sugeridos, origenes } = pares ? idsDePares(pares) : { sugeridos: new Set<number>(), origenes: new Set<number>() }
  if (tipoDeCat.size === 0 && sugeridos.size === 0) return { ...base, rituales }

  const desde = new Date(Date.now() - DIAS_VENTAS * 86_400_000)
  const [productos, stock, vendidos] = await Promise.all([
    prisma.product.findMany({
      where:  {
        business_id: businessId, active: true,
        OR: [{ category_id: { in: Array.from(tipoDeCat.keys()) } }, { id: { in: Array.from(sugeridos).concat(Array.from(origenes)) } }],
      },
      select: {
        id: true, name: true, category_id: true, sale_mode: true, base_unit_label: true, price_per_unit_usd: true, price_per_kg_usd: true,
        wholesale_price_usd: true, wholesale_price_per_kg_usd: true, images: true, is_favorite: true, has_variants: true,
        is_available: true, available_in_pos: true, sold_out_date: true,
      },
    }),
    prisma.inventoryEntry.groupBy({ by: ['product_id'], where: { business_id: businessId }, _sum: { quantity: true, waste: true } }),
    prisma.saleItem.groupBy({
      by:    ['product_id'],
      where: { sale: { business_id: businessId, status: { in: [...REALIZED_SALE_STATUSES] }, created_at: { gte: desde } } },
      _sum:  { quantity: true },
    }),
  ])
  const neto = new Map(stock.map(s => [s.product_id, Number(s._sum.quantity ?? 0) - Number(s._sum.waste ?? 0)]))
  const ventas = new Map(vendidos.map(v => [v.product_id, Number(v._sum.quantity ?? 0)]))

  // Solo lo que se puede agregar con UN toque y de verdad hay: por unidad, sin variantes, disponible en el POS y con stock.
  const ofrecible = (p: typeof productos[number]): boolean => {
    const hay = p.sale_mode === 'service' || (neto.get(p.id) ?? 0) > 0
    return p.sale_mode !== 'weight' && !p.has_variants && p.is_available && p.available_in_pos && hay && !isSoldOutToday(p.sold_out_date)
  }

  const tipos: ServicioContexto['tipos'] = {}
  const candidatos: Record<'postre' | 'bebida', Array<{ p: typeof productos[number]; ventas: number }>> = { postre: [], bebida: [] }
  const combinaProductos: Record<string, ApiPOSProduct> = {}
  const nombres: Record<string, string> = {}
  for (const p of productos) {
    if (origenes.has(p.id)) nombres[String(p.id)] = p.name
    if (sugeridos.has(p.id) && ofrecible(p)) combinaProductos[String(p.id)] = aApi(p)
    const tipo = p.category_id ? tipoDeCat.get(p.category_id) : undefined
    if (!tipo) continue
    tipos[String(p.id)] = tipo
    if (tipo === 'fuerte' || !ofrecible(p)) continue
    candidatos[tipo].push({ p, ventas: ventas.get(p.id) ?? 0 })
  }

  function aApi(p: typeof productos[number]): ApiPOSProduct {
    let images: string[] | null = null
    try { images = p.images ? JSON.parse(p.images) as string[] : null } catch { images = null }
    return {
      id: p.id, name: p.name, sale_mode: p.sale_mode, base_unit_label: p.base_unit_label,
      price_per_unit_usd: p.price_per_unit_usd != null ? Number(p.price_per_unit_usd) : null,
      price_per_kg_usd: p.price_per_kg_usd != null ? Number(p.price_per_kg_usd) : null,
      wholesale_price_usd: p.wholesale_price_usd != null ? Number(p.wholesale_price_usd) : null,
      wholesale_price_per_kg_usd: p.wholesale_price_per_kg_usd != null ? Number(p.wholesale_price_per_kg_usd) : null,
      // Sin costo: la tableta y el cajero nunca lo ven (lib/redact.ts) y para sugerir no hace falta.
      cost_per_unit_usd: null,
      images, is_favorite: p.is_favorite, has_variants: false,
      stock: { net_qty: p.sale_mode === 'service' ? 0 : neto.get(p.id) ?? 0 },
    }
  }
  const ordenar = (lista: Array<{ p: typeof productos[number]; ventas: number }>): ApiPOSProduct[] => lista
    .sort((a, b) => b.ventas - a.ventas || a.p.id - b.p.id)
    .slice(0, SUGERENCIAS_MAX)
    .map(x => aApi(x.p))

  return {
    ...base, rituales, tipos, sugerencias: { postre: ordenar(candidatos.postre), bebida: ordenar(candidatos.bebida) },
    combina: pares ? { activo: true, pares, productos: combinaProductos, nombres } : base.combina,
  }
}
