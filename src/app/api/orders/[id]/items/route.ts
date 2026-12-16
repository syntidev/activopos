import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { rejectIfTableOrder } from '@/lib/table-order-guard'
import { priceModeSchema } from '@/lib/price-mode'
import { FinancingError, reconcileFinancingAfterItemsChangeTx } from '@/lib/ticket-financing'
import { resolveLinePrice, VARIANT_PRICING_SELECT } from '@/lib/pricing'
import { modifiersExtraUsd } from '@/lib/carta/options'
import { catalogStatusFromItems, pickStation } from '@/lib/restaurante-kds'
import { AccountError } from '@/lib/restaurante-server'

type Context = { params: { id: string } }
type OrderItemRow = Prisma.OrderItemGetPayload<object>
type KitchenFields = Pick<Prisma.OrderItemUncheckedCreateInput, 'kds_status' | 'station_id' | 'sent_at' | 'ready_at' | 'kds_updated_at'>

// Estados en los que el pedido admite editar ítems — deja de ser editable en
// 'dispatched'/'delivered'/'cancelled' o si ya generó una Sale (cobrado o a crédito: sale_id).
const EDITABLE_STATUSES = ['received', 'preparing', 'ready']

// PERMISOS: editar ítems solo los roles que cobran pedidos (matriz sellada #2: super_admin, admin, cashier). Los roles restringidos
// (waiter, kitchen, operador_reservas) ya los frena el middleware; esto es la defensa dentro de la ruta.
// "Pago parcial" no existe en un pedido editable: todo pago (cobro, crédito, abono) crea la Sale y el pedido deja de ser editable (409).
const EDIT_ROLES: readonly string[] = ['super_admin', 'admin', 'cashier']

// Platos que la cocina tiene a la vista: quitarlos o cambiarles la cantidad los TACHA (void) en su estación, igual que cancelar.
const KITCHEN_LIVE: readonly (string | null)[] = ['sent', 'preparing', 'ready']
const VOID_REASON = 'Modificado en caja'

const itemSchema = z.object({
  // Línea que ya existe en el pedido (conserva nota, opciones de carta, variante y estado de cocina). Sin id = línea nueva.
  id:            z.number().int().positive().optional(),
  product_id:    z.number().int().positive(),
  product_name:  z.string().min(1).max(120),
  variant_label: z.string().max(100).optional(),
  // La línea conserva su variante: sin esto el precio_extra se perdía al editar el pedido y al cobrar.
  variant_id:    z.number().int().positive().optional(),
  quantity:      z.number().positive(),
  // Nota para la cocina de una línea NUEVA (OrderItem.note, VarChar 200). La de una línea existente no se cambia aquí.
  note:          z.string().trim().max(200).optional(),
  // price_per_unit_usd NO se acepta del cliente — siempre se recalcula desde la DB
})

const patchSchema = z.object({
  items: z.array(itemSchema).min(1),
  // Concurrencia optimista: las líneas vivas (id + cantidad) sobre las que el cliente armó su edición. Si el pedido cambió
  // mientras tanto (otra caja agregó o quitó algo), 409 ORDER_STALE: nunca se pisa lo que guardó el otro.
  base:  z.array(z.object({ id: z.number().int().positive(), quantity: z.number().positive() })),
})

class EditError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message) }
}

const r2 = (x: number): number => Number(x.toFixed(2))
const qtyKey = (q: unknown): string => Number(q).toFixed(3)
const label = (i: { product_name: string; variant_label: string | null }): string => (i.variant_label ? `${i.product_name} · ${i.variant_label}` : i.product_name)

/* ── PATCH /api/orders/[id]/items — edita los ítems de un pedido activo ── */

export async function PATCH(req: NextRequest, { params }: Context) {
  const orderId = Number(params.id)
  if (!Number.isFinite(orderId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  try {
    const { session } = await getAuthenticatedTenant()
    if (!EDIT_ROLES.includes(session.role)) return NextResponse.json({ error: 'Sin permiso para editar pedidos' }, { status: 403 })
    // El guard de cuenta de mesa va ANTES de validar el cuerpo: una cuenta de mesa responde 422 TABLE_ORDER_USE_ACCOUNT
    // aunque el cuerpo venga incompleto (como las demás rutas de Pedidos), nunca un 400 que esconda el motivo real.
    const blocked = await rejectIfTableOrder(orderId)
    if (blocked) return blocked

    let data: z.infer<typeof patchSchema>
    try {
      data = patchSchema.parse(await req.json())
    } catch {
      return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    }
    const ctx = { businessId: session.businessId, userId: session.userId }

    const updated = await prisma.$transaction(async (tx) => {
      // Cerrojo de la fila del pedido (con business_id): serializa contra el cobro, el cambio de modo, el financiamiento y otra edición.
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND business_id = ${session.businessId} FOR UPDATE`
      const order = await tx.order.findFirst({
        where:   { id: orderId, business_id: session.businessId },
        include: { items: { orderBy: { id: 'asc' } } },
      })
      if (!order) throw new Error('ORDER_NOT_FOUND')
      if (!EDITABLE_STATUSES.includes(order.status)) throw new Error('ORDER_NOT_EDITABLE')
      // Cobrado o cerrado a crédito: la venta ya existe con SUS líneas y su stock descontado. Editar el pedido la desincronizaría.
      if (order.sale_id !== null) throw new EditError(409, 'El pedido ya tiene el pago registrado: no admite edición de ítems.', 'ORDER_CHARGED')

      // Las líneas tachadas (void) quedan como historia; solo las vivas se editan.
      const live = order.items.filter((i) => i.kds_status !== 'void')
      const liveById = new Map(live.map((i) => [i.id, i]))

      const baseKey  = data.base.map((b) => `${b.id}:${qtyKey(b.quantity)}`).sort().join('|')
      const liveKey  = live.map((i) => `${i.id}:${qtyKey(i.quantity)}`).sort().join('|')
      if (baseKey !== liveKey) throw new EditError(409, 'El pedido cambió mientras lo editabas. Se recargó: revisa y guarda de nuevo.', 'ORDER_STALE')

      const keptIds = data.items.flatMap((i) => (i.id !== undefined ? [i.id] : []))
      if (new Set(keptIds).size !== keptIds.length) throw new EditError(400, 'Línea repetida en la edición', 'LINE_DUPLICATED')
      for (const item of data.items) {
        if (item.id === undefined) continue
        const stored = liveById.get(item.id)
        if (!stored) throw new EditError(409, 'El pedido cambió mientras lo editabas. Se recargó: revisa y guarda de nuevo.', 'ORDER_STALE')
        if (stored.product_id !== item.product_id || (stored.variant_id ?? null) !== (item.variant_id ?? null)) {
          throw new EditError(400, 'La línea no corresponde a ese producto', 'LINE_MISMATCH')
        }
        if (item.note !== undefined && item.note !== (stored.note ?? '')) {
          throw new EditError(400, 'La nota de una línea ya pedida no se cambia: agrega una línea nueva con su nota.', 'NOTE_IMMUTABLE')
        }
      }

      const keptSet  = new Set(keptIds)
      const removed  = live.filter((i) => !keptSet.has(i.id))
      const qtyOf    = new Map(data.items.flatMap((i) => (i.id !== undefined ? [[i.id, i.quantity] as const] : [])))
      const changed  = live.filter((i) => keptSet.has(i.id) && qtyKey(i.quantity) !== qtyKey(qtyOf.get(i.id)))
      // Un plato ya servido salió de cocina y llegó al cliente: no se quita ni se cambia (se agrega una línea nueva si hace falta).
      if ([...removed, ...changed].some((i) => i.kds_status === 'served')) {
        throw new EditError(409, 'Ese plato ya fue servido: no se quita ni se cambia. Agrega una línea nueva si hace falta.', 'LINE_SERVED')
      }

      // Cocina: 'estaciones' si sus platos ya están en las estaciones del Restaurante; 'pantalla' si va por el KDS de siempre
      // (send_to_kds, que lee las líneas del pedido en vivo y por eso queda al día sin más). null = todavía no está en cocina.
      const cocina: 'estaciones' | 'pantalla' | null = live.some((i) => i.kds_status !== null) ? 'estaciones' : order.send_to_kds ? 'pantalla' : null

      // A5-1: precios desde DB — nunca confiar en el cliente (anti price-tampering)
      const productIds = Array.from(new Set(data.items.map((i) => i.product_id)))
      const products = await tx.product.findMany({
        where:  { id: { in: productIds }, business_id: session.businessId, active: true },
        select: {
          id: true, sale_mode: true, price_per_unit_usd: true, price_per_kg_usd: true,
          wholesale_price_usd: true, wholesale_price_per_kg_usd: true,
          station_id: true, category: { select: { station_id: true, requires_preparation: true } },
        },
      })
      if (products.length !== productIds.length) throw new Error('PRODUCT_NOT_FOUND')
      // Con financiamiento vivo: los productos nuevos deben seguir siendo elegibles y un 'approved' vuelve a 'requested'.
      await reconcileFinancingAfterItemsChangeTx(tx, ctx, 'order', orderId, order, productIds)
      const productMap = new Map(products.map((p) => [p.id, p]))
      // Variantes: deben pertenecer al producto de su línea (y este ya es del negocio).
      const variantIds = Array.from(new Set(data.items.flatMap((i) => (i.variant_id ? [i.variant_id] : []))))
      const variants = variantIds.length > 0
        ? await tx.productVariant.findMany({ where: { id: { in: variantIds }, product_id: { in: productIds } }, select: { id: true, product_id: true, ...VARIANT_PRICING_SELECT } })
        : []
      const variantMap = new Map(variants.map((v) => [v.id, v]))
      if (data.items.some((i) => i.variant_id && variantMap.get(i.variant_id)?.product_id !== i.product_id)) throw new Error('PRODUCT_NOT_FOUND')
      // Las líneas se precian con el modo que ya tiene el pedido (bcv | divisa), igual que repriceOrderTx:
      // respeta el precio manual y suma las opciones de carta (modifiers) de la línea.
      const mode = priceModeSchema.catch('bcv').parse(order.price_mode)

      const priced = data.items.map((item) => {
        const stored  = item.id !== undefined ? liveById.get(item.id) : undefined
        const product = productMap.get(item.product_id)!
        const manual  = stored?.price_source === 'manual' ? Number(stored.price_per_unit_usd) : null
        const { price: base, source: price_source } = resolveLinePrice(product, item.variant_id ? variantMap.get(item.variant_id) : undefined, { mode, saleMode: product.sale_mode, manualPrice: manual })
        const priceUsd = manual === null ? r2(base + modifiersExtraUsd(stored?.modifiers ?? null)) : base
        if (priceUsd <= 0) throw new Error('PRICE_NOT_SET')
        return { item, stored, price_per_unit_usd: priceUsd, subtotal_usd: r2(item.quantity * priceUsd), price_source }
      })

      // GAP-CATALOGO-1: los pedidos de catálogo bloquean stock disponible con una reserva (InventoryEntry entry_type='reservation')
      // creada al crear el pedido (ver catalog/[slug]/order/route.ts). Se recalcula acá contra las cantidades NUEVAS (sumadas por
      // producto: dos líneas del mismo plato con notas distintas reservan juntas) — nunca una reserva vieja huérfana.
      const qtyByProduct = new Map<number, { qty: number; name: string }>()
      for (const p of priced) {
        const cur = qtyByProduct.get(p.item.product_id)
        qtyByProduct.set(p.item.product_id, { qty: (cur?.qty ?? 0) + p.item.quantity, name: p.item.product_name })
      }
      if (order.origin === 'catalog') {
        const [stockAgg, ownReservations] = await Promise.all([
          tx.inventoryEntry.groupBy({
            by:    ['product_id'],
            where: { business_id: session.businessId, product_id: { in: productIds } },
            _sum:  { quantity: true, waste: true },
          }),
          tx.inventoryEntry.findMany({
            where:  { business_id: session.businessId, entry_type: 'reservation', notes: { endsWith: order.order_number } },
            select: { product_id: true, quantity: true },
          }),
        ])
        const stockMap = new Map(stockAgg.map((s) => [s.product_id, Number(s._sum.quantity ?? 0) - Number(s._sum.waste ?? 0)]))
        // La reserva propia ya está restada en stockMap: se suma de vuelta antes de chequear si la cantidad NUEVA entra.
        const ownReservedByProduct = new Map<number, number>()
        for (const r of ownReservations) {
          ownReservedByProduct.set(r.product_id, (ownReservedByProduct.get(r.product_id) ?? 0) + Math.abs(Number(r.quantity)))
        }
        for (const [productId, { qty, name }] of Array.from(qtyByProduct)) {
          if ((stockMap.get(productId) ?? 0) + (ownReservedByProduct.get(productId) ?? 0) < qty) throw new Error(`STOCK_INSUFICIENTE:${name}`)
        }
      }

      const now = new Date()
      // Estación de una línea que entra a cocina (misma regla que enviar-cocina): null = nace lista (no requiere preparación).
      // Estaciones activas del negocio (una sola consulta) para la misma regla de ruteo de resolveStationId.
      const stations = cocina === 'estaciones'
        ? await tx.prepStation.findMany({ where: { business_id: session.businessId, active: true }, orderBy: { id: 'asc' }, select: { id: true, is_default: true } })
        : []
      const kitchenFields = (productId: number): KitchenFields => {
        if (cocina !== 'estaciones') return {}
        const p = productMap.get(productId)
        const station = pickStation(stations, {
          productStationId: p?.station_id ?? null, categoryStationId: p?.category?.station_id ?? null, requiresPreparation: p?.category?.requires_preparation ?? false,
        })
        return station === null
          ? { kds_status: 'ready', sent_at: now, ready_at: now, kds_updated_at: now }
          : { kds_status: 'sent', station_id: station, sent_at: now, kds_updated_at: now }
      }
      const voidLine = (id: number) => tx.orderItem.update({
        where: { id },
        data:  { kds_status: 'void', void_reason: VOID_REASON, void_by: session.userId, kds_updated_at: now },
      })

      // 1) Líneas quitadas: en cocina se tachan (aviso en la estación); fuera de cocina se borran.
      for (const line of removed) {
        if (KITCHEN_LIVE.includes(line.kds_status)) await voidLine(line.id)
        else await tx.orderItem.delete({ where: { id: line.id } })
      }

      // 2) Líneas que quedan y 3) nuevas.
      const agregadas: { id: number; producto: string; cantidad: number; nota: string | null }[] = []
      const cantidades: { id: number; producto: string; antes: number; despues: number; nueva_linea_id?: number }[] = []
      for (const p of priced) {
        const money = { price_per_unit_usd: p.price_per_unit_usd, subtotal_usd: p.subtotal_usd, price_source: p.price_source }
        const s = p.stored
        if (s) {
          const qtyChanged = qtyKey(s.quantity) !== qtyKey(p.item.quantity)
          if (qtyChanged && KITCHEN_LIVE.includes(s.kds_status)) {
            // Plato en cocina con otra cantidad: se tacha el viejo y entra uno nuevo con la cantidad nueva, con su nota y opciones.
            await voidLine(s.id)
            const k = kitchenFields(s.product_id)
            const fresh = await tx.orderItem.create({
              data: {
                ...k, ...money, order_id: orderId, product_id: s.product_id, product_name: s.product_name, variant_label: s.variant_label, variant_id: s.variant_id,
                quantity: p.item.quantity, note: s.note, modifiers: s.modifiers ?? undefined, course: s.course, seat: s.seat,
              },
            })
            cantidades.push({ id: s.id, producto: label(s), antes: Number(s.quantity), despues: p.item.quantity, nueva_linea_id: fresh.id })
          } else {
            await tx.orderItem.update({ where: { id: s.id }, data: { ...money, quantity: p.item.quantity } })
            if (qtyChanged) cantidades.push({ id: s.id, producto: label(s), antes: Number(s.quantity), despues: p.item.quantity })
          }
        } else {
          const k = kitchenFields(p.item.product_id)
          const note = p.item.note ? p.item.note : null
          const created = await tx.orderItem.create({
            data: {
              ...k, ...money, order_id: orderId, product_id: p.item.product_id, product_name: p.item.product_name,
              variant_label: p.item.variant_label, variant_id: p.item.variant_id, quantity: p.item.quantity, note,
            },
          })
          agregadas.push({ id: created.id, producto: label({ product_name: p.item.product_name, variant_label: p.item.variant_label ?? null }), cantidad: p.item.quantity, nota: note })
        }
      }

      const itemsTotal = priced.reduce((acc, i) => acc + i.subtotal_usd, 0)
      const total_usd  = r2(itemsTotal + Number(order.delivery_fee))
      const total_bs   = r2(total_usd * Number(order.rate_used))
      await tx.order.update({ where: { id: orderId }, data: { total_usd, total_bs } })

      if (order.origin === 'catalog') {
        // Reemplazo completo de la reserva — no un ajuste incremental. Libera también la de lo quitado.
        await tx.inventoryEntry.deleteMany({
          where: { business_id: session.businessId, entry_type: 'reservation', notes: { endsWith: order.order_number } },
        })
        await tx.inventoryEntry.createMany({
          data: Array.from(qtyByProduct).map(([productId, { qty }]) => ({
            business_id: session.businessId,
            product_id:  productId,
            quantity:    -qty,
            waste:       0,
            entry_type:  'reservation',
            notes:       `Reserva pedido catálogo #${order.order_number}`,
            created_by:  session.userId,
          })),
        })
        // El estado de un pedido de la carta en estaciones sale de sus platos (un plato nuevo saca a un pedido 'ready' de listo).
        if (cocina === 'estaciones') {
          const statuses = await tx.orderItem.findMany({ where: { order_id: orderId }, select: { kds_status: true } })
          const target = catalogStatusFromItems(order.status, statuses.map((i) => i.kds_status))
          if (target !== null) await tx.order.update({ where: { id: orderId }, data: { status: target } })
        }
      }

      // Bitácora: quién (user_id), cuándo (created_at) y qué cambió.
      const quitadas = removed.map((l: OrderItemRow) => ({ id: l.id, producto: label(l), cantidad: Number(l.quantity), tachada_en_cocina: KITCHEN_LIVE.includes(l.kds_status) }))
      const total_antes = Number(order.total_usd)
      if (agregadas.length > 0 || quitadas.length > 0 || cantidades.length > 0 || total_antes !== total_usd) {
        await tx.activityLog.create({
          data: {
            business_id: session.businessId, user_id: session.userId, action: 'order_items_edited', model_type: 'Order', model_id: orderId,
            reason:      cocina ? VOID_REASON : null,
            old_values:  { total_usd: total_antes },
            new_values:  { agregadas, quitadas, cantidades, total_antes, total_despues: total_usd, cocina },
          },
        })
      }

      return tx.order.findFirstOrThrow({ where: { id: orderId, business_id: session.businessId }, include: { items: { orderBy: { id: 'asc' } } } })
    })

    return NextResponse.json({ ok: true, order: updated })
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof FinancingError) {
      return NextResponse.json({ error: err.message, blocked_products: err.blockedProducts }, { status: err.status })
    }
    if (err instanceof EditError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    // Sin punto de preparación por defecto para una línea nueva de un pedido ya en estaciones (pickStation).
    if (err instanceof AccountError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status })
    if (err instanceof Error) {
      if (err.message === 'ORDER_NOT_FOUND')   return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
      if (err.message === 'ORDER_NOT_EDITABLE')  return NextResponse.json({ error: 'El pedido ya no admite edición de ítems' }, { status: 409 })
      if (err.message === 'PRODUCT_NOT_FOUND')   return NextResponse.json({ error: 'Uno o más productos no existen o están inactivos' }, { status: 400 })
      if (err.message === 'PRICE_NOT_SET')       return NextResponse.json({ error: 'Uno o más productos no tienen precio configurado' }, { status: 400 })
      if (err.message.startsWith('STOCK_INSUFICIENTE:')) {
        return NextResponse.json(
          { error: `Stock insuficiente: ${err.message.split(':')[1]}` },
          { status: 409 },
        )
      }
    }
    console.error('order items PATCH error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
