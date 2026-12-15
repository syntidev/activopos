import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { rejectIfTableOrder } from '@/lib/table-order-guard'
import { releaseCancelledOrder, orderHasLiveSales, CANCEL_WITH_SALES_ERROR } from '@/lib/order-cancel'

type Context = { params: { id: string } }

// PERMISOS — INTENCIONAL: sin guard de rol. cashier cancela pedidos como admin.
// Atención al cliente, no dato sensible. Sellado en MATRIZ_ROLES_PERMISOS_SELLADA.md (#2).

/* ── POST /api/orders/[id]/cancelar ── */

export async function POST(_req: NextRequest, { params }: Context) {
  const orderId = Number(params.id)
  if (!Number.isFinite(orderId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  try {
    const { session, db } = await getAuthenticatedTenant()
    const blocked = await rejectIfTableOrder(orderId)
    if (blocked) return blocked

    const order = await db.order.findFirst({
      where:  { id: orderId }, // business_id inyectado por el tenant layer
      select: { id: true, status: true, order_number: true, sale_id: true },
    })

    if (!order) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })

    if (['delivered', 'cancelled'].includes(order.status)) {
      return NextResponse.json(
        { error: `No se puede cancelar un pedido en estado "${order.status}"` },
        { status: 422 }
      )
    }

    // Un pedido con venta viva (original o cobro adicional) no se cancela: primero la devolución.
    if (await orderHasLiveSales(prisma, session.businessId, order)) {
      return NextResponse.json({ error: CANCEL_WITH_SALES_ERROR, code: 'HAS_SALES' }, { status: 409 })
    }

    // Estado + reserva + platos de cocina en una sola transacción: nunca un pedido cancelado con la reserva viva.
    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { status: 'cancelled' } })
      await releaseCancelledOrder(tx, { businessId: session.businessId, userId: session.userId }, order)
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('cancelar POST error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
