import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { rejectIfTableOrder } from '@/lib/table-order-guard'
import { ORDER_PAGO_INCLUDE, derivePago } from '@/lib/order-payment'
import { clientDebt } from '@/lib/client-credit'
import { avisosNoEnviadoACocina } from '@/lib/kds-aviso'
import { releaseCancelledOrder, orderHasLiveSales, CANCEL_WITH_SALES_ERROR } from '@/lib/order-cancel'
import { cobrosDelPedido } from '@/lib/order-cobros'
import { REALIZED_SALE_STATUSES } from '@/lib/sales-returns'

// PERMISOS — INTENCIONAL: sin guard de rol. cashier edita/cancela pedidos como admin.
// Atención al cliente, no dato sensible. Sellado en MATRIZ_ROLES_PERMISOS_SELLADA.md (#2).

const VALID_TRANSITIONS: Record<string, string[]> = {
  received:   ['preparing', 'cancelled'],
  preparing:  ['ready', 'cancelled'],
  ready:      ['dispatched', 'cancelled'],
  dispatched: ['delivered', 'cancelled'],
  delivered:  [],
  cancelled:  [],
}

const patchSchema = z.object({
  status: z.enum(['received', 'preparing', 'ready', 'dispatched', 'delivered', 'cancelled']),
  // Despachar un pedido sin cobrar: solo un administrador, con motivo (queda en la bitácora).
  override_reason: z.string().trim().min(3).max(200).optional(),
})

function firstImage(raw: string | null): string | null {
  if (!raw) return null
  try { const a = JSON.parse(raw) as unknown; return Array.isArray(a) && typeof a[0] === 'string' ? a[0] : null } catch { return null }
}

/* ── GET /api/orders/[id] ── */

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    const id = Number(params.id)
    if (!Number.isFinite(id)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const found = await db.order.findFirst({
      where: { id }, // business_id inyectado por el tenant layer
      include: {
        items: true,
        client: { select: { id: true, business_id: true, name: true, phone: true, cedula: true, address: true, price_tier: true, credit_authorized: true, credit_limit_usd: true } },
        ...ORDER_PAGO_INCLUDE,
      },
    })

    if (!found) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
    const { sale: _sale, ...order } = found
    void _sale
    // Solo un cliente de ESTE negocio cuenta (business_id de la sesión).
    const ownClient = order.client && order.client.business_id === session.businessId ? order.client : null
    const pago = derivePago(found)

    // Resumen del cliente: saldo por cobrar = ventas a crédito + saldos de financiamiento rechazado ya cobrado (lib/client-credit).
    let client: Record<string, unknown> | null = null
    if (ownClient) {
      const c = ownClient
      const [previos, debt] = await Promise.all([
        db.order.count({ where: { client_id: c.id, id: { not: id }, status: { not: 'cancelled' }, created_at: { lt: order.created_at } } }),
        clientDebt(prisma, session.businessId, c.id),
      ])
      const limite = c.credit_limit_usd === null ? null : Number(c.credit_limit_usd)
      client = {
        id: c.id, name: c.name, cedula: c.cedula, phone: c.phone, address: c.address, price_tier: c.price_tier,
        pedidos_previos: previos, ...debt,
        credit_authorized: c.credit_authorized, credit_limit_usd: limite,
        credito_disponible_usd: !c.credit_authorized ? 0 : limite === null ? null : Math.max(0, Math.round((limite - debt.saldo_por_cobrar_usd) * 100) / 100),
      }
    }

    // Miniatura y SKU por línea (aditivo): primera foto del producto y SKU de la variante (o del producto).
    const [products, variants] = await Promise.all([
      db.product.findMany({ where: { id: { in: order.items.map((i) => i.product_id) } }, select: { id: true, sku: true, images: true, sale_mode: true } }),
      db.productVariant.findMany({ where: { id: { in: order.items.flatMap((i) => (i.variant_id ? [i.variant_id] : [])) } }, select: { id: true, sku: true } }),
    ])
    // Cobros: venta original + adicionales cobradas aparte (aditivo). adicional = ticket de la venta adicional que cobró la línea.
    const { adicional_por_linea, ...cobros } = await cobrosDelPedido(prisma, session.businessId, order)
    // Lo recibido incluye los adicionales realizados (se pagan siempre con métodos reales): el pedido ya suma sus líneas en el total.
    const adicionalesUsd = cobros.cobros.filter((c) => c.tipo === 'adicional' && REALIZED_SALE_STATUSES.some((st) => st === c.status)).reduce((a, c) => a + c.total_usd, 0)
    if (adicionalesUsd > 0) pago.recibido_usd = Math.round((pago.recibido_usd + adicionalesUsd) * 100) / 100
    const items = order.items.map((i) => {
      const p = products.find((x) => x.id === i.product_id)
      return { ...i, image_url: firstImage(p?.images ?? null), sku: variants.find((v) => v.id === i.variant_id)?.sku ?? p?.sku ?? null, adicional: adicional_por_linea[i.id] ?? null, sale_mode: p?.sale_mode ?? 'unit' }
    })

    const kdsAviso = (await avisosNoEnviadoACocina(session.businessId, [{ ...order, pago_estado: pago.pago_estado }])).get(order.id) ?? null
    return NextResponse.json({ ok: true, order: { ...order, client, items, pago_estado: pago.pago_estado, pago, kds_aviso: kdsAviso, ...cobros } })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}

/* ── PATCH /api/orders/[id] ── */

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  const id = Number(params.id)
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  try {
    const body = await req.json()
    const { status, override_reason } = patchSchema.parse(body)
    const blocked = await rejectIfTableOrder(id)
    if (blocked) return blocked

    const order = await prisma.order.findFirst({
      where: { id, business_id: session.businessId },
      select: { id: true, status: true, origin: true, order_number: true, total_usd: true, financing_status: true, sale_id: true, ...ORDER_PAGO_INCLUDE },
    })

    if (!order) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })

    const allowed = VALID_TRANSITIONS[order.status] ?? []
    if (!allowed.includes(status)) {
      return NextResponse.json(
        { error: `No se puede pasar de "${order.status}" a "${status}"` },
        { status: 422 }
      )
    }

    // Un pedido con venta viva (original o cobro adicional) no se cancela: primero la devolución.
    if (status === 'cancelled' && await orderHasLiveSales(prisma, session.businessId, order)) {
      return NextResponse.json({ error: CANCEL_WITH_SALES_ERROR, code: 'HAS_SALES' }, { status: 409 })
    }

    // Guardas de pago (no aplican a cuentas de mesa: se cierran por su propio cobro). financing_status NO participa: Cashea solo
    // registra; lo que cuenta es el estado de pago derivado (cobrado = inicial recibida + saldo asignado a Cashea).
    let overridden = false
    if ((order.origin as string) !== 'table' && (status === 'dispatched' || status === 'delivered')) {
      // Despachar y entregar exigen cobrado o a crédito (cerrar-credito revisa el tope); autorizar crédito al cliente NO basta.
      const pago = derivePago(order)
      if (!pago.puede_avanzar) {
        if (status === 'delivered') {
          return NextResponse.json(
            { error: 'Para entregar, el pedido debe estar cobrado o a crédito.', field: 'payment', code: 'PAYMENT_REQUIRED', pago_estado: pago.pago_estado }, { status: 422 })
        }
        if (!override_reason) {
          return NextResponse.json(
            { error: 'El pedido no está cobrado. Cóbralo o, si un administrador autoriza el despacho sin cobro, indica el motivo.', field: 'payment', code: 'PAYMENT_REQUIRED', pago_estado: pago.pago_estado }, { status: 422 })
        }
        if (session.role !== 'admin' && session.role !== 'super_admin') {
          return NextResponse.json({ error: 'Solo un administrador puede autorizar el despacho sin cobro.', field: 'override_reason', code: 'OVERRIDE_FORBIDDEN' }, { status: 403 })
        }
        overridden = true
      }
    }

    // Cancelar por aquí tiene los mismos efectos que POST /cancelar: libera la reserva y tacha los platos que ya estaban en cocina.
    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.order.update({ where: { id }, data: { status }, include: { items: true } })
      if (overridden) {
        await tx.activityLog.create({
          data: {
            business_id: session.businessId, user_id: session.userId, action: 'order_dispatch_override',
            model_type: 'Order', model_id: id, reason: override_reason,
            old_values: { status: order.status }, new_values: { status, pago_estado: 'por_cobrar' },
          },
        })
      }
      if (status === 'cancelled') await releaseCancelledOrder(tx, { businessId: session.businessId, userId: session.userId }, order)
      return u
    })

    return NextResponse.json({ ok: true, order: updated, ...(overridden ? { override: true } : {}) })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    }
    console.error('orders PATCH error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
