import type { Prisma } from '@prisma/client'

/**
 * Efectos de cancelar un pedido, en UN solo lugar (los usan POST /api/orders/[id]/cancelar y PATCH /api/orders/[id] con status=cancelled):
 *  - libera la RESERVA de inventario (reservar ≠ descontar: el descuento real es la venta, al cobrar);
 *  - si el pedido ya estaba en las estaciones de cocina, sus platos pasan a 'void' (tachados y con aviso a cocina, no desaparecen en silencio).
 * Va dentro de la transacción que cambia el estado. Siempre con business_id.
 */
export async function releaseCancelledOrder(
  tx: Prisma.TransactionClient,
  ctx: { businessId: number; userId: number },
  order: { id: number; order_number: string },
): Promise<{ voided: number }> {
  // InventoryEntry no tiene order_id: la reserva se vincula por notes (igual que cobrar y order-sale.ts).
  await tx.inventoryEntry.deleteMany({
    where: { business_id: ctx.businessId, entry_type: 'reservation', notes: { endsWith: order.order_number } },
  })
  const now = new Date()
  const { count } = await tx.orderItem.updateMany({
    where: { order_id: order.id, order: { business_id: ctx.businessId }, kds_status: { in: ['sent', 'preparing', 'ready'] } },
    data:  { kds_status: 'void', void_reason: 'Pedido cancelado en el panel', void_by: ctx.userId, kds_updated_at: now },
  })
  return { voided: count }
}
