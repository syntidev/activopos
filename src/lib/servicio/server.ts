import { prisma } from '@/lib/prisma'
import { isSoldOutToday } from '@/lib/carta/options'
import type { ApiPOSProduct } from '@/lib/pos-products'
import type { RitualDTO, ServicioContexto } from '@/types/servicio'
import { MOMENTOS, readServicioAjustes, servicioParaUsuario, tipoPorNombre } from './momentos'
import type { Momento, ServicioAjustes, TipoCategoria } from './momentos'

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

/** Contexto completo del motor para el usuario de la sesión. Con Antonio apagado no se calcula nada más. */
export async function contextoServicio(businessId: number, userId: number): Promise<ServicioContexto> {
  const ajustes = await leerAjustes(businessId)
  const base: ServicioContexto = {
    activo:       servicioParaUsuario(ajustes, userId),
    apagadoPorMi: ajustes.activo && ajustes.usuarios_off.includes(userId),
    ajustes:      { chequeo_min: ajustes.chequeo_min, quieta_min: ajustes.quieta_min, max_por_cuenta: ajustes.max_por_cuenta },
    rituales:     [],
    tipos:        {},
    sugerencias:  { postre: [], bebida: [] },
  }
  if (!base.activo) return base

  const [rituales, categorias] = await Promise.all([leerRituales(businessId, true), tiposDeCategoria(businessId, ajustes)])
  const tipoDeCat = new Map(categorias.filter(c => c.tipo !== 'otro').map(c => [c.id, c.tipo as Exclude<TipoCategoria, 'otro'>]))
  if (tipoDeCat.size === 0) return { ...base, rituales }

  const desde = new Date(Date.now() - DIAS_VENTAS * 86_400_000)
  const [productos, stock, vendidos] = await Promise.all([
    prisma.product.findMany({
      where:  { business_id: businessId, active: true, category_id: { in: Array.from(tipoDeCat.keys()) } },
      select: {
        id: true, name: true, category_id: true, sale_mode: true, base_unit_label: true, price_per_unit_usd: true, price_per_kg_usd: true,
        wholesale_price_usd: true, wholesale_price_per_kg_usd: true, images: true, is_favorite: true, has_variants: true,
        is_available: true, available_in_pos: true, sold_out_date: true,
      },
    }),
    prisma.inventoryEntry.groupBy({ by: ['product_id'], where: { business_id: businessId }, _sum: { quantity: true, waste: true } }),
    prisma.saleItem.groupBy({
      by:    ['product_id'],
      where: { sale: { business_id: businessId, status: { in: ['paid', 'partial_return'] }, created_at: { gte: desde } } },
      _sum:  { quantity: true },
    }),
  ])
  const neto = new Map(stock.map(s => [s.product_id, Number(s._sum.quantity ?? 0) - Number(s._sum.waste ?? 0)]))
  const ventas = new Map(vendidos.map(v => [v.product_id, Number(v._sum.quantity ?? 0)]))

  const tipos: ServicioContexto['tipos'] = {}
  const candidatos: Record<'postre' | 'bebida', Array<{ p: typeof productos[number]; ventas: number }>> = { postre: [], bebida: [] }
  for (const p of productos) {
    const tipo = p.category_id ? tipoDeCat.get(p.category_id) : undefined
    if (!tipo) continue
    tipos[String(p.id)] = tipo
    if (tipo === 'fuerte') continue
    // Solo lo que se puede agregar con UN toque y de verdad hay: por unidad, sin variantes, disponible en el POS y con stock.
    const hay = p.sale_mode === 'service' || (neto.get(p.id) ?? 0) > 0
    if (p.sale_mode === 'weight' || p.has_variants || !p.is_available || !p.available_in_pos || !hay || isSoldOutToday(p.sold_out_date)) continue
    candidatos[tipo].push({ p, ventas: ventas.get(p.id) ?? 0 })
  }

  const aApi = (p: typeof productos[number]): ApiPOSProduct => {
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

  return { ...base, rituales, tipos, sugerencias: { postre: ordenar(candidatos.postre), bebida: ordenar(candidatos.bebida) } }
}
