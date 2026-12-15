import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import type { SessionPayload } from '@/lib/auth'
import type { TenantPrisma } from '@/lib/prisma-tenant'
import { getAuthenticatedTenant } from '@/lib/tenant'
import { guardRestaurante } from '@/lib/entitlements'
import { assertNotBilled, lockOpenOrder, type Tx } from '@/lib/restaurante-cuenta'
import { AccountError, OPEN_ACCOUNT_STATUSES } from '@/lib/restaurante-server'
import { stationIdsOfUser } from '@/lib/user-stations'
import type { ItemKdsStatus, ItemModifierDTO, KdsBoardDTO, KdsItemDTO, KdsTicketDTO, RoutingDTO, StationDTO } from '@/types/restaurante'

/**
 * Estaciones, ruteo y KDS por estación (R3). Sin precios en nada de lo que sale de aquí.
 * Ruteo: producto → categoría → estación por defecto; el resultado se CONGELA en OrderItem.station_id al enviar.
 */

/* ── Acceso ── */

export interface KdsAccess {
  session: SessionPayload
  db: TenantPrisma
  /** Estaciones que esta persona puede ver: las asignadas al cocinero, o 'all' para el administrador. */
  stationIds: number[] | 'all'
}

/** Puerta del KDS: flag del negocio (404) y rol cocinero (sus estaciones), administrador o caja (todas, para el tablero Despacho). Nadie más (403). */
export async function requireKdsAccess(): Promise<KdsAccess | NextResponse> {
  const { session, db } = await getAuthenticatedTenant()
  const denied = await guardRestaurante(session.businessId)
  if (denied) return denied
  if (session.role === 'admin' || session.role === 'super_admin' || session.role === 'cashier') return { session, db, stationIds: 'all' }
  if (session.role === 'kitchen') return { session, db, stationIds: await stationIdsOfUser(db, session.businessId, session.userId) }
  return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
}

function assertStation(access: KdsAccess, stationId: number): void {
  if (access.stationIds !== 'all' && !access.stationIds.includes(stationId)) throw new AccountError(403, 'Ese punto de preparación no está asignado a tu usuario')
}

/* ── Esquemas (Zod 4) ── */

const minutes = z.number().int().min(1).max(240)
export const stationCreateSchema = z.object({
  name:         z.string().trim().min(1).max(60),
  color:        z.string().trim().max(20).nullish(),
  warn_min:     minutes.optional(),
  critical_min: minutes.optional(),
  is_default:   z.boolean().optional(),
  sort_order:   z.number().int().min(0).max(999).optional(),
  display_mode: z.enum(['texto', 'visual']).optional(),
  voice_enabled: z.boolean().optional(),
})
export const stationPatchSchema = stationCreateSchema.partial()
  .extend({ active: z.boolean().optional(), user_ids: z.array(z.number().int().positive()).max(50).optional() })
  .refine(o => Object.keys(o).length > 0, { message: 'Nada que actualizar' })

/** El umbral rojo tiene que ser mayor que el ámbar. */
export function assertThresholds(warn: number, critical: number): void {
  if (critical <= warn) throw new AccountError(422, 'El umbral rojo debe ser mayor que el ámbar')
}

export const sendSchema = z.object({ course: z.number().int().min(1).max(3).optional() })
export const kdsActionSchema = z.object({ action: z.enum(['iniciar', 'listo', 'deshacer', 'visto', 'entregado']), scope: z.enum(['item', 'comanda']).optional() })
export const fireSchema = z.object({ order_id: z.number().int().positive(), course: z.number().int().min(2).max(3) })
export const routingSchema = z.union([
  z.object({ category_id: z.number().int().positive(), station_id: z.number().int().positive().nullable(), requires_preparation: z.boolean().optional() }),
  z.object({ product_id: z.number().int().positive(), station_id: z.number().int().positive().nullable() }),
])

/* ── Estaciones ── */

export function toStation(s: Prisma.PrepStationGetPayload<object>, extra: { users?: StationDTO['users']; open_tickets?: number } = {}): StationDTO {
  return { id: s.id, name: s.name, color: s.color, warn_min: s.warn_min, critical_min: s.critical_min, is_default: s.is_default, sort_order: s.sort_order, active: s.active,
    display_mode: s.display_mode === 'visual' ? 'visual' : 'texto', voice_enabled: s.voice_enabled, ...extra }
}

/** Comandas vivas (enviadas, en preparación o listas sin servir) de una estación. Con alguna, la estación no se desactiva ni se elimina. */
export async function assertNoLiveTickets(db: TenantPrisma, businessId: number, stationId: number): Promise<void> {
  const live = await db.orderItem.count({ where: { station_id: stationId, kds_status: { in: ['sent', 'preparing', 'ready'] }, order: { business_id: businessId, OR: [{ origin: 'table', account_status: { in: [...OPEN_ACCOUNT_STATUSES] } }, { origin: 'catalog', status: { in: [...CATALOG_LIVE_STATUSES] } }] } } })
  if (live > 0) throw new AccountError(409, `La estación tiene ${live} ${live === 1 ? 'ítem' : 'ítems'} en cocina: termínalos o muévelos antes de desactivarla`, { code: 'STATION_BUSY', live_items: live })
}

/** Deja UNA sola estación por defecto activa por negocio (MySQL no tiene índice único parcial: se valida aquí). */
export async function makeDefault(db: TenantPrisma, stationId: number): Promise<void> {
  await db.$transaction([
    db.prepStation.updateMany({ where: { is_default: true, id: { not: stationId } }, data: { is_default: false } }), // business_id inyectado
    db.prepStation.update({ where: { id: stationId }, data: { is_default: true } }),
  ])
}

/* ── Ruteo ── */

export interface RoutingInput { productStationId: number | null; categoryStationId: number | null; requiresPreparation: boolean }

/**
 * Estación de un ítem al enviarlo: la del producto, si no la de su categoría, si no la por defecto (solo si la categoría exige preparación).
 * null = no pasa por cocina (nace listo). Una estación inactiva cae a la por defecto. Sin estación por defecto → 422.
 */
export async function resolveStationId(tx: Tx, businessId: number, r: RoutingInput): Promise<number | null> {
  const stations = await tx.prepStation.findMany({ where: { business_id: businessId, active: true }, orderBy: { id: 'asc' }, select: { id: true, is_default: true } })
  return pickStation(stations, r)
}

/**
 * La regla de ruteo, sin base de datos: recibe las estaciones ACTIVAS del negocio. La usan resolveStationId y quien ya tiene su propia
 * transacción de prisma base (PATCH /api/orders/[id]/items), para que la regla viva en un solo lugar.
 */
export function pickStation(active: ReadonlyArray<{ id: number; is_default: boolean }>, r: RoutingInput): number | null {
  const explicit = r.productStationId ?? r.categoryStationId
  if (explicit !== null) {
    if (active.some(s => s.id === explicit)) return explicit
  } else if (!r.requiresPreparation) {
    return null
  }
  const def = active.find(s => s.is_default)
  if (!def) throw new AccountError(422, 'Todavía no hay a dónde enviar. Crea un punto de preparación en Configuración › Restaurante › Puntos de preparación.')
  return def.id
}

export async function loadRouting(db: TenantPrisma): Promise<Omit<RoutingDTO, 'is_carta'>> {
  const [categories, overrides, def] = await Promise.all([
    db.category.findMany({ where: { active: true }, orderBy: [{ sort_order: 'asc' }, { name: 'asc' }], select: { id: true, name: true, station_id: true, requires_preparation: true } }),
    db.product.findMany({ where: { active: true, station_id: { not: null } }, orderBy: { name: 'asc' }, take: 200, select: { id: true, name: true, station_id: true, category: { select: { name: true } } } }),
    db.prepStation.findFirst({ where: { is_default: true, active: true }, select: { id: true } }),
  ])
  return {
    categories,
    overrides: overrides.flatMap(p => (p.station_id === null ? [] : [{ id: p.id, name: p.name, station_id: p.station_id, category_name: p.category?.name ?? null }])),
    default_station_id: def?.id ?? null,
  }
}

/** Fija la estación de una categoría o de un producto (null = hereda). La estación tiene que ser del negocio. No mueve ítems ya enviados. */
export async function setRouting(db: TenantPrisma, input: z.infer<typeof routingSchema>): Promise<void> {
  if (input.station_id !== null) {
    const st = await db.prepStation.findFirst({ where: { id: input.station_id, active: true }, select: { id: true } }) // business_id inyectado
    if (!st) throw new AccountError(404, 'Estación no encontrada')
  }
  if ('category_id' in input) {
    const cat = await db.category.findFirst({ where: { id: input.category_id }, select: { id: true } })
    if (!cat) throw new AccountError(404, 'Categoría no encontrada')
    await db.category.update({ where: { id: cat.id }, data: { station_id: input.station_id, ...(input.requires_preparation !== undefined ? { requires_preparation: input.requires_preparation } : {}) } })
  } else {
    const prod = await db.product.findFirst({ where: { id: input.product_id }, select: { id: true } })
    if (!prod) throw new AccountError(404, 'Producto no encontrado')
    await db.product.update({ where: { id: prod.id }, data: { station_id: input.station_id } })
  }
}

/* ── Enviar a estaciones ── */

/**
 * Pasa los borradores de la cuenta (todos, o solo los de un curso) a 'sent', congelando la estación de cada uno. Los ítems que no
 * pasan por cocina (categoría sin preparación y sin estación) nacen 'ready': el mesonero los sirve directo. Todo en una transacción.
 */
export async function sendItems(db: TenantPrisma, businessId: number, orderId: number, userId: number, course: number | null): Promise<{ sent: number; direct: number }> {
  return db.$transaction(async (tx: Tx) => {
    const order = await lockOpenOrder(tx, businessId, orderId)
    await assertNotBilled(tx, order.id)
    const drafts = await tx.orderItem.findMany({ where: { order_id: order.id, kds_status: 'draft', ...(course !== null ? { course } : {}) }, orderBy: { id: 'asc' } })
    if (drafts.length === 0) throw new AccountError(422, course !== null ? `No hay ítems del curso ${course} por enviar` : 'No hay ítems por enviar')

    const products = await tx.product.findMany({
      where:  { id: { in: Array.from(new Set(drafts.map(d => d.product_id))) }, business_id: businessId },
      select: { id: true, station_id: true, category: { select: { station_id: true, requires_preparation: true } } },
    })
    const byId = new Map(products.map(p => [p.id, p]))

    const now = new Date()
    let sent = 0
    let direct = 0
    for (const d of drafts) {
      const p = byId.get(d.product_id)
      const station = await resolveStationId(tx, businessId, {
        productStationId: p?.station_id ?? null, categoryStationId: p?.category?.station_id ?? null, requiresPreparation: p?.category?.requires_preparation ?? false,
      })
      if (station === null) {
        await tx.orderItem.update({ where: { id: d.id }, data: { kds_status: 'ready', sent_at: now, ready_at: now, kds_updated_at: now } })
        direct++
      } else {
        await tx.orderItem.update({ where: { id: d.id }, data: { kds_status: 'sent', station_id: station, sent_at: now, kds_updated_at: now } })
        sent++
      }
    }

    // Enviar algo después de pedir la cuenta la reabre (igual que agregar un ítem).
    if (order.account_status === 'bill_requested') await tx.order.update({ where: { id: order.id }, data: { account_status: 'open', bill_requested_at: null } })
    await tx.tableEvent.create({ data: { business_id: businessId, order_id: order.id, table_id: order.table_id, type: 'send', to_value: course !== null ? `curso ${course}` : 'todo', user_id: userId } })
    return { sent, direct }
  })
}

/* ── Cursos: "Espera curso 1" y Disparar ── */

interface HoldItem { id: number; course: number; kds_status: string | null }

/** Ítems 'sent' de curso 2+ que esperan: hay algo de un curso anterior todavía en cocina (sent o preparing) y ese curso no fue disparado. */
function heldIds(items: readonly HoldItem[], fired: ReadonlySet<number>): Set<number> {
  const pendingBefore = (c: number): boolean => items.some(i => i.course < c && (i.kds_status === 'sent' || i.kds_status === 'preparing'))
  return new Set(items.filter(i => i.kds_status === 'sent' && i.course > 1 && !fired.has(i.course) && pendingBefore(i.course)).map(i => i.id))
}

/** Libera un curso sin esperar al anterior. Queda en la bitácora de la mesa y avisa a las pantallas (kds_updated_at). */
export async function fireCourse(db: TenantPrisma, businessId: number, userId: number, orderId: number, course: number, stations: number[] | 'all' = 'all'): Promise<void> {
  await db.$transaction(async (tx: Tx) => {
    const order = await lockOpenOrder(tx, businessId, orderId)
    // Un cocinero solo dispara cursos que esperan en SUS estaciones.
    if (stations !== 'all') {
      const mine = await tx.orderItem.count({ where: { order_id: order.id, course, kds_status: 'sent', station_id: { in: stations } } })
      if (mine === 0) throw new AccountError(403, 'Ese curso no espera en ninguno de tus puntos de preparación')
    }
    const waiting = await tx.orderItem.count({ where: { order_id: order.id, course, kds_status: 'sent' } })
    if (waiting === 0) throw new AccountError(422, `No hay ítems del curso ${course} esperando en cocina`)
    await tx.tableEvent.create({ data: { business_id: businessId, order_id: order.id, table_id: order.table_id, type: 'fire', to_value: String(course), user_id: userId } })
    await tx.orderItem.updateMany({ where: { order_id: order.id, course, kds_status: 'sent' }, data: { kds_updated_at: new Date() } })
  })
}

/* ── Transiciones de cocina ── */

const UNDO_WINDOW_MS = 30_000

/** Pedidos de la carta (origin 'catalog') que ya validó una persona y están en cocina: los estados en que sus platos siguen en las estaciones. */
const CATALOG_LIVE_STATUSES = ['received', 'preparing', 'ready'] as const

/**
 * El estado de un pedido de la carta SALE de sus platos (decisión de Carlos): todos listos → 'ready'; alguno ya en marcha → 'preparing'.
 * Solo mueve entre received/preparing/ready: un pedido despachado, entregado o cancelado no se toca.
 */
async function syncCatalogOrderStatus(tx: Tx, businessId: number, orderId: number): Promise<void> {
  const order = await tx.order.findFirst({ where: { id: orderId, business_id: businessId, origin: 'catalog' }, select: { status: true } })
  if (!order) return
  const items = await tx.orderItem.findMany({ where: { order_id: orderId }, select: { kds_status: true } })
  const target = catalogStatusFromItems(order.status, items.map(i => i.kds_status))
  if (target !== null) await tx.order.update({ where: { id: orderId }, data: { status: target } })
}

/** La regla de arriba sin base de datos: el estado al que debe pasar el pedido, o null si se queda como está. */
export function catalogStatusFromItems(current: string, kdsStatuses: ReadonlyArray<string | null>): 'received' | 'preparing' | 'ready' | null {
  if (!(CATALOG_LIVE_STATUSES as readonly string[]).includes(current)) return null
  const items = kdsStatuses.filter(s => s !== 'void')
  if (items.length === 0) return null
  const done = (s: string | null): boolean => s === 'ready' || s === 'served'
  const target = items.every(done) ? 'ready' : items.some(s => s === 'preparing' || done(s)) ? 'preparing' : 'received'
  return target !== current ? target : null
}

/**
 * Iniciar (sent→preparing), Listo (preparing→ready), Deshacer (el último paso, 30 s) y Visto (cocina confirma un ítem anulado).
 * scope 'comanda' aplica a todos los ítems de la estación en esa cuenta que estén en el estado de origen. Si nada cambia, 409
 * STALE: otra pantalla se adelantó y la actual solo se refresca (sin duplicar el cambio).
 */
export async function advanceItem(
  db: TenantPrisma, businessId: number, access: KdsAccess, itemId: number, action: 'iniciar' | 'listo' | 'deshacer' | 'visto' | 'entregado', scope: 'item' | 'comanda',
): Promise<{ order_id: number; changed: number }> {
  const first = await db.orderItem.findFirst({ where: { id: itemId, order: { business_id: businessId, origin: { in: ['table', 'catalog'] } } }, select: { id: true, order_id: true, station_id: true } })
  if (!first || first.station_id === null) throw new AccountError(404, 'Ítem no encontrado')
  assertStation(access, first.station_id)
  const stationId = first.station_id
  const userId = access.session.userId

  return db.$transaction(async (tx: Tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${first.order_id} AND business_id = ${businessId} FOR UPDATE`
    const peers = await tx.orderItem.findMany({ where: { order_id: first.order_id, station_id: stationId }, orderBy: { id: 'asc' } })
    const everyone = await tx.orderItem.findMany({ where: { order_id: first.order_id }, select: { id: true, course: true, kds_status: true } })
    const fireEvents = await tx.tableEvent.findMany({ where: { order_id: first.order_id, business_id: businessId, type: 'fire' }, select: { to_value: true } })
    const held = heldIds(everyone, new Set(fireEvents.map(e => Number(e.to_value)).filter(Number.isFinite)))

    const now = new Date()
    const target = scope === 'comanda' ? peers : peers.filter(p => p.id === itemId)
    let changed = 0
    for (const it of target) {
      const age = now.getTime() - (it.kds_updated_at?.getTime() ?? 0)
      if (action === 'iniciar' && it.kds_status === 'sent') {
        if (held.has(it.id)) {
          if (scope === 'item') throw new AccountError(422, 'Este ítem espera al curso anterior. Dispáralo si hay que prepararlo ya.')
          continue
        }
        await tx.orderItem.update({ where: { id: it.id }, data: { kds_status: 'preparing', started_at: now, started_by: userId, kds_updated_at: now } })
        changed++
      } else if (action === 'listo' && it.kds_status === 'preparing') {
        await tx.orderItem.update({ where: { id: it.id }, data: { kds_status: 'ready', ready_at: now, kds_updated_at: now } })
        changed++
      } else if (action === 'deshacer' && it.kds_status === 'preparing' && age <= UNDO_WINDOW_MS) {
        await tx.orderItem.update({ where: { id: it.id }, data: { kds_status: 'sent', started_at: null, started_by: null, kds_updated_at: now } })
        changed++
      } else if (action === 'deshacer' && it.kds_status === 'ready' && age <= UNDO_WINDOW_MS) {
        await tx.orderItem.update({ where: { id: it.id }, data: { kds_status: 'preparing', ready_at: null, kds_updated_at: now } })
        changed++
      } else if (action === 'entregado' && it.kds_status === 'ready') {
        // Despacho (caja): entrega el plato listo sin que el mesonero lo marque; igual que serveItem.
        await tx.orderItem.update({ where: { id: it.id }, data: { kds_status: 'served', served_at: now, kds_updated_at: now } })
        changed++
      } else if (action === 'visto' && it.kds_status === 'void' && it.sent_at !== null && it.served_at === null) {
        // Para un ítem anulado, served_at guarda cuándo cocina confirmó "Visto" (deja de salir en la pantalla).
        await tx.orderItem.update({ where: { id: it.id }, data: { served_at: now, kds_updated_at: now } })
        changed++
      }
    }
    if (changed === 0) throw new AccountError(409, 'El ítem ya cambió: se actualizó la pantalla', { code: 'STALE' })
    await syncCatalogOrderStatus(tx, businessId, first.order_id)
    return { order_id: first.order_id, changed }
  })
}

/** El mesonero (o cajero/admin) marca un ítem listo como servido. */
export async function serveItem(db: TenantPrisma, businessId: number, orderId: number, itemId: number): Promise<void> {
  await db.$transaction(async (tx: Tx) => {
    const order = await lockOpenOrder(tx, businessId, orderId)
    const item = await tx.orderItem.findFirst({ where: { id: itemId, order_id: order.id } })
    if (!item) throw new AccountError(404, 'Ítem no encontrado')
    if (item.kds_status !== 'ready') throw new AccountError(409, 'El ítem todavía no está listo', { code: 'STALE' })
    const now = new Date()
    await tx.orderItem.update({ where: { id: item.id }, data: { kds_status: 'served', served_at: now, kds_updated_at: now } })
  })
}

/* ── Tablero ── */

const OVERLAP_MS = 2_000
/** Cuánto se sigue mostrando en cocina una mesa cancelada (sus platos salen tachados). */
const VOID_VISIBLE_MS = 10 * 60_000
const BOARD_LIMIT = 300
const CHANGED_LIMIT = 100

function parseMods(json: Prisma.JsonValue | null): ItemModifierDTO[] {
  if (!Array.isArray(json)) return []
  const out: ItemModifierDTO[] = []
  for (const m of json) {
    if (m && typeof m === 'object' && !Array.isArray(m)) {
      const r = m as Record<string, Prisma.JsonValue>
      out.push({ group: typeof r.group === 'string' ? r.group : '', option: typeof r.option === 'string' ? r.option : '', price_usd: 0 }) // el KDS nunca lleva precios
    }
  }
  return out
}

/**
 * Primera foto del producto. Solo rutas propias: /uploads/… o /storage/tenants/<business_id de la comanda>/… (donde se guardan las fotos
 * reales). Nunca una URL externa, ni una ruta de otro negocio, ni con ".." o barra invertida para salirse de la carpeta.
 */
export function firstImage(raw: string | null, businessId: number): string | null {
  if (!raw) return null
  try {
    const list: unknown = JSON.parse(raw)
    const first = Array.isArray(list) ? list.find((x): x is string => typeof x === 'string') : undefined
    if (first === undefined || first.includes('..') || first.includes('\\')) return null
    return first.startsWith('/uploads/') || first.startsWith(`/storage/tenants/${businessId}/`) ? first : null
  } catch { return null }
}

/**
 * Comandas de las estaciones que la persona puede ver. Sin since: el tablero completo. Con since (cursor de la respuesta anterior):
 * solo las cuentas que cambiaron, completas — el cliente reemplaza las suyas y quita las que ya no vienen (sondeo liviano).
 */
export async function loadBoard(db: TenantPrisma, businessId: number, access: KdsAccess, station: number | 'todas', since: Date | null): Promise<KdsBoardDTO> {
  const stationRows = await db.prepStation.findMany({
    where:   { active: true, ...(access.stationIds === 'all' ? {} : { id: { in: access.stationIds } }) },
    orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
  })
  const allowed = stationRows.map(s => s.id)
  if (station !== 'todas' && !allowed.includes(station)) throw new AccountError(403, 'Ese punto de preparación no está asignado a tu usuario')
  const targets = station === 'todas' ? allowed : [station]
  const serverTime = new Date(Date.now() - OVERLAP_MS).toISOString()

  const live: Prisma.OrderItemWhereInput = {
    station_id: { in: targets },
    // Una mesa cancelada sigue visible un rato: la cocina ve sus platos tachados y deja de prepararlos.
    order:      {
      business_id: businessId,
      OR: [
        { origin: 'table', OR: [{ account_status: { in: [...OPEN_ACCOUNT_STATUSES] } }, { account_status: 'void', closed_at: { gte: new Date(Date.now() - VOID_VISIBLE_MS) } }] },
        // Pedidos de la carta ya validados (pago o crédito) y enviados; uno cancelado sigue visible un rato con sus platos tachados.
        { origin: 'catalog', status: { in: [...CATALOG_LIVE_STATUSES] } },
        { origin: 'catalog', status: 'cancelled', updated_at: { gte: new Date(Date.now() - VOID_VISIBLE_MS) } },
      ],
    },
    OR:         [{ kds_status: { in: ['sent', 'preparing', 'ready'] } }, { kds_status: 'void', sent_at: { not: null }, served_at: null }],
  }

  let changed: number[] | null = null
  if (since !== null && targets.length > 0) {
    const rows = await db.orderItem.findMany({
      where:    { station_id: { in: targets }, kds_updated_at: { gt: since }, order: { business_id: businessId, origin: { in: ['table', 'catalog'] } } },
      select:   { order_id: true }, distinct: ['order_id'], take: CHANGED_LIMIT + 1,
    })
    // Más cambios de los que cabe devolver: se avisa al cliente para que haga un refresco completo (nunca se pierde un cambio en silencio).
    if (rows.length > CHANGED_LIMIT) {
      return { stations: stationRows.map(s => toStation(s)), station, tickets: [], server_time: serverTime, changed: [], refresh_full: true }
    }
    changed = rows.map(r => r.order_id)
  }

  const items = targets.length === 0 || (changed !== null && changed.length === 0) ? [] : await db.orderItem.findMany({
    where:   { ...live, ...(changed !== null ? { order_id: { in: changed } } : {}) },
    include: { order: { select: { order_number: true, waiter: { select: { name: true } }, table: { select: { label: true, area: { select: { name: true } } } } } } },
    orderBy: [{ sent_at: 'asc' }, { id: 'asc' }], take: BOARD_LIMIT,
  })

  const orderIds = Array.from(new Set(items.map(i => i.order_id)))
  const [pending, fires] = orderIds.length === 0 ? [[], []] : await Promise.all([
    db.orderItem.findMany({ where: { order_id: { in: orderIds }, order: { business_id: businessId }, kds_status: { in: ['sent', 'preparing'] } }, select: { id: true, order_id: true, course: true, kds_status: true } }),
    db.tableEvent.findMany({ where: { order_id: { in: orderIds }, type: 'fire' }, select: { order_id: true, to_value: true } }),
  ])

  // Foto y categoría del producto para el modo visual (una sola consulta; el KDS nunca lleva precios).
  const productIds = Array.from(new Set(items.map(i => i.product_id)))
  const products = productIds.length === 0 ? [] : await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, images: true, category: { select: { name: true, color: true } } } })
  const productById = new Map(products.map(p => [p.id, p]))

  const tickets = new Map<string, KdsTicketDTO>()
  for (const it of items) {
    const key = `${it.order_id}:${it.station_id}`
    const fired = new Set(fires.filter(f => f.order_id === it.order_id).map(f => Number(f.to_value)))
    const held = heldIds(pending.filter(p => p.order_id === it.order_id), fired).has(it.id)
    const dto: KdsItemDTO = {
      id: it.id, quantity: Number(it.quantity), product_name: it.variant_label ? `${it.product_name} · ${it.variant_label}` : it.product_name, modifiers: parseMods(it.modifiers), note: it.note, course: it.course,
      status: (it.kds_status ?? 'sent') as ItemKdsStatus, held, void_reason: it.void_reason,
      image: firstImage(productById.get(it.product_id)?.images ?? null, businessId), category_name: productById.get(it.product_id)?.category?.name ?? null, category_color: productById.get(it.product_id)?.category?.color ?? null,
    }
    const sentAt = it.sent_at ? it.sent_at.toISOString() : serverTime
    const t = tickets.get(key)
    if (t) {
      t.items.push(dto)
      if (it.kds_status !== 'ready' && it.kds_status !== 'void' && sentAt < t.sent_at) t.sent_at = sentAt
    } else {
      tickets.set(key, {
        order_id: it.order_id, station_id: it.station_id ?? 0, order_number: it.order.order_number, table_label: it.order.table?.label ?? null,
        area_name: it.order.table?.area.name ?? null, waiter_name: it.order.waiter?.name ?? null, sent_at: sentAt, ready_at: null, items: [dto],
      })
    }
  }
  // Hora en que quedó lista: la del último ítem listo (todos los vivos lo están cuando la comanda cae en "Listas").
  for (const it of items) {
    const t = tickets.get(`${it.order_id}:${it.station_id}`)
    const at = it.kds_status === 'ready' && it.ready_at ? it.ready_at.toISOString() : null
    if (t && at && (t.ready_at === null || at > t.ready_at)) t.ready_at = at
  }
  const sorted = Array.from(tickets.values()).sort((a, b) => a.sent_at.localeCompare(b.sent_at))
  for (const t of sorted) t.items.sort((a, b) => a.course - b.course || a.id - b.id)

  // Comandas abiertas por estación (pestañas): una consulta liviana, siempre sobre todas las estaciones visibles.
  const open = allowed.length === 0 ? [] : await db.orderItem.findMany({
    where: { ...live, station_id: { in: allowed }, kds_status: { in: ['sent', 'preparing', 'ready'] } }, select: { station_id: true, order_id: true }, distinct: ['station_id', 'order_id'],
  })
  const counts = new Map<number, number>()
  for (const o of open) if (o.station_id !== null) counts.set(o.station_id, (counts.get(o.station_id) ?? 0) + 1)

  return {
    stations: stationRows.map(s => toStation(s, { open_tickets: counts.get(s.id) ?? 0 })),
    station, tickets: sorted, server_time: serverTime, changed, refresh_full: false,
  }
}
