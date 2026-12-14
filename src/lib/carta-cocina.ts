import type { TenantPrisma } from '@/lib/prisma-tenant'
import { canUse, canUseRestaurante, loadEntitlementSource } from '@/lib/entitlements'
import { derivePago, ORDER_PAGO_INCLUDE } from '@/lib/order-payment'
import { resolveStationId } from '@/lib/restaurante-kds'
import { AccountError } from '@/lib/restaurante-server'
import type { Tx } from '@/lib/restaurante-cuenta'

/**
 * "Enviar a cocina" un pedido de la carta (decisión de Carlos, 2026-12-14). Un pedido web NUNCA va a cocina solo por haber entrado:
 * nace en Pedidos y una persona lo envía cuando hay una señal explícita — el pago registrado (venta + stock) o el crédito (quién y
 * cuándo quedan en la bitácora). Sin esa señal esta acción no procede.
 *
 *  - Con el módulo Restaurante: sus platos se crean en las estaciones (resolveStationId, igual que una mesa). Los de categorías sin
 *    "requiere preparación" nacen listos. Si TODOS nacen listos, el pedido pasa a 'ready'.
 *  - Sin Restaurante (KDS de siempre): send_to_kds = true y el pedido sale en /kds. Sin ningún plato que preparar, pasa directo a 'ready'.
 */

export type ModoCocina = 'estaciones' | 'pantalla'

export interface EnvioCocina { modo: ModoCocina; enviados: number; directos: number; via: 'cobrado' | 'a_credito' }

const ENVIABLE = 'received'

export async function enviarACocina(db: TenantPrisma, ctx: { businessId: number; userId: number }, orderId: number): Promise<EnvioCocina> {
  const source = await loadEntitlementSource(ctx.businessId)
  if (!source) throw new AccountError(404, 'Negocio no encontrado')
  const estaciones = canUseRestaurante(source)
  if (!estaciones && !canUse(source, 'kds')) {
    throw new AccountError(403, 'La cocina en pantalla (KDS) no está activa en tu plan o en Configuración › Módulos.', { code: 'KDS_NOT_AVAILABLE' })
  }

  return db.$transaction(async (tx: Tx) => {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND business_id = ${ctx.businessId} FOR UPDATE`
    const order = await tx.order.findFirst({
      where:   { id: orderId, business_id: ctx.businessId },
      include: { items: { orderBy: { id: 'asc' } }, ...ORDER_PAGO_INCLUDE },
    })
    if (!order) throw new AccountError(404, 'Pedido no encontrado')
    if (order.origin !== 'catalog') throw new AccountError(422, 'Solo los pedidos de la carta se envían a cocina desde aquí.', { code: 'NOT_CATALOG' })
    if (order.status !== ENVIABLE) throw new AccountError(422, `El pedido está en "${order.status}": solo se envía uno recién recibido.`, { code: 'BAD_STATUS' })
    if (order.send_to_kds || order.items.some(i => i.kds_status !== null)) throw new AccountError(409, 'Este pedido ya fue enviado a cocina.', { code: 'ALREADY_SENT' })

    const pago = derivePago(order)
    if (pago.pago_estado !== 'cobrado' && pago.pago_estado !== 'a_credito') {
      throw new AccountError(422, 'Primero confirma el pago o autoriza el crédito: sin eso el pedido no va a cocina.', { code: 'VALIDATION_REQUIRED' })
    }

    const products = await tx.product.findMany({
      where:  { id: { in: Array.from(new Set(order.items.map(i => i.product_id))) }, business_id: ctx.businessId },
      select: { id: true, station_id: true, category: { select: { station_id: true, requires_preparation: true } } },
    })
    const byId = new Map(products.map(p => [p.id, p]))
    const now = new Date()
    let enviados = 0
    let directos = 0
    for (const item of order.items) {
      const p = byId.get(item.product_id)
      const prep = p?.category?.requires_preparation ?? false
      // Con Restaurante: estación del ítem (producto → categoría → por defecto). Sin Restaurante no hay estaciones: solo cuenta si hay algo que preparar.
      const station = estaciones
        ? await resolveStationId(tx, ctx.businessId, { productStationId: p?.station_id ?? null, categoryStationId: p?.category?.station_id ?? null, requiresPreparation: prep })
        : (prep ? 0 : null)
      if (station === null) {
        if (estaciones) await tx.orderItem.update({ where: { id: item.id }, data: { kds_status: 'ready', sent_at: now, ready_at: now, kds_updated_at: now } })
        directos++
      } else {
        if (estaciones) await tx.orderItem.update({ where: { id: item.id }, data: { kds_status: 'sent', station_id: station, sent_at: now, kds_updated_at: now } })
        enviados++
      }
    }

    // Nada que preparar: pasa directo a listo (en ambos modos). Con algo que preparar: estaciones ya tienen sus platos; la pantalla de siempre lo lee por send_to_kds.
    const status = enviados === 0 ? 'ready' : order.status
    await tx.order.update({ where: { id: order.id }, data: { status, ...(!estaciones && enviados > 0 ? { send_to_kds: true } : {}) } })
    const via = pago.pago_estado
    await tx.activityLog.create({
      data: {
        business_id: ctx.businessId, user_id: ctx.userId, action: 'order_sent_to_kitchen', model_type: 'Order', model_id: order.id,
        reason: via === 'cobrado' ? 'Pago confirmado' : 'Crédito autorizado',
        new_values: { modo: estaciones ? 'estaciones' : 'pantalla', enviados, directos, pago_estado: via },
      },
    })
    return { modo: estaciones ? 'estaciones' : 'pantalla', enviados, directos, via } satisfies EnvioCocina
  })
}
