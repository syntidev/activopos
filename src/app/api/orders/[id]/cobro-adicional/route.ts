import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { rejectIfTableOrder } from '@/lib/table-order-guard'
import { getActiveRate } from '@/lib/bcv'
import { generateTicketNumber } from '@/lib/ticket'
import { priceModeSchema } from '@/lib/price-mode'
import { resolveLinePrice, VARIANT_PRICING_SELECT } from '@/lib/pricing'
import { deductOrderStockTx, type OrderSaleLines } from '@/lib/order-sale'
import { catalogStatusFromItems, pickStation } from '@/lib/restaurante-kds'
import { AccountError } from '@/lib/restaurante-server'

type Context = { params: { id: string } }
type KitchenFields = Pick<Prisma.OrderItemUncheckedCreateInput, 'kds_status' | 'station_id' | 'sent_at' | 'ready_at' | 'kds_updated_at'>

/**
 * POST /api/orders/[id]/cobro-adicional — "Agregar y cobrar aparte" (decisión de Carlos, 2026-12-15).
 * El pedido ya tiene venta (cobrado o a crédito) y el cliente pide un extra. No se edita la venta original (PATCH items → 409
 * ORDER_CHARGED): se crea una SEGUNDA venta PAGADA, enlazada al pedido por sales.extra_of_order_id.
 *  - Precios desde la DB con el modo del pedido (bcv | divisa); tasa del día. qty × precio; por peso admite decimales.
 *  - Las líneas se agregan al pedido (OrderItem) y cada línea de la venta apunta a la suya (sale_items.order_item_id): el pedido
 *    muestra todo lo que recibió el cliente y la cocina las ve como cualquier otra línea.
 *  - Cocina: si el pedido está en cocina, lo que requiere preparación entra a su estación (misma regla pickStation que la edición
 *    blindada); lo demás nace listo. Por el KDS de siempre (send_to_kds) aparece solo, porque esa pantalla lee el pedido en vivo.
 *  - Stock: se descuenta al pagar (deductOrderStockTx, solo con las líneas nuevas: no hay reserva que liberar).
 *  - Dinero: la adicional es una venta más (reportes, caja y finanzas la cuentan por sí misma); el pedido no suma nada propio.
 *    orders.total_usd sube por el extra para que el pedido cuadre con sus líneas; la venta original y su deuda (crédito) no cambian.
 */

// Los mismos roles que cobran y editan pedidos (matriz sellada #2). waiter/kitchen/operador_reservas: 403 (además del middleware).
const COBRO_ROLES: readonly string[] = ['super_admin', 'admin', 'cashier']
const IN_KITCHEN_STATUSES: readonly string[] = ['received', 'preparing', 'ready']

const itemSchema = z.object({
  product_id: z.number().int().positive(),
  variant_id: z.number().int().positive().optional(),
  quantity:   z.number().positive().max(9999),
  note:       z.string().trim().max(200).optional(),
})

const bodySchema = z.object({
  items:             z.array(itemSchema).min(1).max(30),
  payment_method_id: z.number().int().positive(),
  reference:         z.string().trim().max(100).optional(),
})

class CobroError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message) }
}

const r2 = (x: number): number => Math.round(x * 100) / 100

export async function POST(req: NextRequest, { params }: Context) {
  const orderId = Number(params.id)
  if (!Number.isFinite(orderId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await req.json())
  } catch {
    return NextResponse.json({ error: 'Datos inválidos: indica productos, cantidades y método de pago.' }, { status: 400 })
  }

  try {
    const { session, db } = await getAuthenticatedTenant()
    if (!COBRO_ROLES.includes(session.role)) return NextResponse.json({ error: 'Sin permiso para cobrar pedidos' }, { status: 403 })
    const blocked = await rejectIfTableOrder(orderId)
    if (blocked) return blocked

    // Método real del negocio. Un financiador (Cashea) no se usa para un extra: exige inicial, cédula y aprobación aparte.
    const pm = await db.paymentMethod.findFirst({
      where:  { id: body.payment_method_id, is_active: true }, // business_id inyectado
      select: { id: true, name: true, is_financing: true },
    })
    if (!pm) return NextResponse.json({ error: 'Método de pago inválido' }, { status: 400 })
    if (pm.is_financing) return NextResponse.json({ error: 'El adicional se cobra con un método real (no financiador).', field: 'payment_method_id' }, { status: 422 })

    // Llamada de red fuera de la transacción: la tasa del día.
    const { rate } = await getActiveRate(session.businessId)
    const ctx = { businessId: session.businessId, userId: session.userId }

    const result = await prisma.$transaction(async (tx) => {
      // Cerrojo de la fila del pedido (con business_id): serializa contra otro adicional, una edición o un cambio de estado.
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND business_id = ${session.businessId} FOR UPDATE`
      const order = await tx.order.findFirst({ where: { id: orderId, business_id: session.businessId }, include: { items: { orderBy: { id: 'asc' } } } })
      if (!order) throw new CobroError(404, 'Pedido no encontrado', 'ORDER_NOT_FOUND')
      if (order.status === 'cancelled') throw new CobroError(422, 'El pedido está cancelado', 'ORDER_TERMINAL')
      // Sin venta todavía el pedido se edita y se cobra completo (un solo ticket): el adicional es solo para lo ya cobrado.
      if (order.sale_id === null) throw new CobroError(409, 'El pedido todavía no está cobrado: agrega el producto al pedido y cóbralo completo.', 'ORDER_NOT_CHARGED')

      // Precios desde la DB (anti price-tampering), con el modo del pedido.
      const productIds = Array.from(new Set(body.items.map((i) => i.product_id)))
      const products = await tx.product.findMany({
        where:  { id: { in: productIds }, business_id: session.businessId, active: true },
        select: {
          id: true, name: true, sale_mode: true, base_unit_label: true, product_type: true, cost_per_unit_usd: true,
          price_per_unit_usd: true, price_per_kg_usd: true, wholesale_price_usd: true, wholesale_price_per_kg_usd: true,
          station_id: true, category: { select: { station_id: true, requires_preparation: true } },
          components: { select: { component_id: true, quantity: true, unit_label: true, component: { select: { id: true, name: true } } } },
        },
      })
      if (products.length !== productIds.length) throw new CobroError(400, 'Uno o más productos no existen o están inactivos', 'PRODUCT_NOT_FOUND')
      const productMap = new Map(products.map((p) => [p.id, p]))
      const variantIds = Array.from(new Set(body.items.flatMap((i) => (i.variant_id ? [i.variant_id] : []))))
      const variants = variantIds.length > 0
        ? await tx.productVariant.findMany({ where: { id: { in: variantIds }, product_id: { in: productIds } }, select: { id: true, product_id: true, valor: true, ...VARIANT_PRICING_SELECT } })
        : []
      const variantMap = new Map(variants.map((v) => [v.id, v]))
      if (body.items.some((i) => i.variant_id && variantMap.get(i.variant_id)?.product_id !== i.product_id)) {
        throw new CobroError(400, 'La variante no corresponde al producto', 'PRODUCT_NOT_FOUND')
      }
      const mode = priceModeSchema.catch('bcv').parse(order.price_mode)

      const lines = body.items.map((item) => {
        const p = productMap.get(item.product_id)!
        // Paradigma de venta: por unidad la cantidad es entera; por peso (kg) admite decimales.
        if (p.sale_mode !== 'weight' && !Number.isInteger(item.quantity)) throw new CobroError(400, `${p.name} se vende por unidad: la cantidad debe ser entera.`, 'QTY_NOT_INTEGER')
        const variant = item.variant_id ? variantMap.get(item.variant_id) : undefined
        const { price, source } = resolveLinePrice(p, variant, { mode, saleMode: p.sale_mode })
        if (price <= 0) throw new CobroError(400, `${p.name} no tiene precio configurado`, 'PRICE_NOT_SET')
        const quantity = Math.round(item.quantity * 1000) / 1000
        const subtotal_usd = r2(quantity * price)
        return { item, p, variant, quantity, price, source, subtotal_usd }
      })
      const total_usd = r2(lines.reduce((a, l) => a + l.subtotal_usd, 0))
      const total_bs  = r2(total_usd * rate)

      // Cocina: 'estaciones' si los platos del pedido ya están en las estaciones; 'pantalla' si va por el KDS de siempre. Solo
      // mientras el pedido sigue en cocina (recibido / preparando / listo); despachado o entregado → la línea entra sin cocina.
      const live = order.items.filter((i) => i.kds_status !== 'void')
      const enCocina = IN_KITCHEN_STATUSES.includes(order.status)
      const cocina: 'estaciones' | 'pantalla' | null = !enCocina ? null : live.some((i) => i.kds_status !== null) ? 'estaciones' : order.send_to_kds ? 'pantalla' : null
      const stations = cocina === 'estaciones'
        ? await tx.prepStation.findMany({ where: { business_id: session.businessId, active: true }, orderBy: { id: 'asc' }, select: { id: true, is_default: true } })
        : []
      const now = new Date()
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

      // 1) Líneas del pedido (lo que recibió el cliente y lo que ve la cocina).
      const created: Prisma.OrderItemGetPayload<object>[] = []
      for (const l of lines) {
        created.push(await tx.orderItem.create({
          data: {
            ...kitchenFields(l.p.id), order_id: orderId, product_id: l.p.id, product_name: l.p.name,
            variant_label: l.variant?.valor ?? null, variant_id: l.variant?.id ?? null,
            quantity: l.quantity, price_per_unit_usd: l.price, subtotal_usd: l.subtotal_usd, price_source: l.source,
            note: l.item.note ? l.item.note : null,
          },
        }))
      }

      // 2) La venta adicional, pagada y enlazada al pedido; cada línea apunta a su línea del pedido.
      const ticket_number = await generateTicketNumber(session.businessId, tx)
      const saleItems: Prisma.SaleItemUncheckedCreateWithoutSaleInput[] = lines.map((l, idx) => ({
        product_id:         l.p.id,
        product_name:       l.p.name,
        sale_mode:          l.p.sale_mode,
        unit_label:         l.p.base_unit_label,
        quantity:           l.quantity,
        price_per_unit_usd: l.price,
        // Costo desconocido = NULL (igual que POST /api/sales y el cobro del pedido): con 0 sería ganancia ficticia.
        cost_per_unit_usd:  l.p.cost_per_unit_usd != null ? Number(l.p.cost_per_unit_usd) : null,
        subtotal_usd:       l.subtotal_usd,
        subtotal_bs:        r2(l.subtotal_usd * rate),
        rate_used:          rate,
        discount_usd:       0,
        recipe_snapshot:    l.p.product_type !== 'simple' && l.p.components.length > 0
          ? JSON.stringify(l.p.components.map((c) => ({ component_id: c.component_id, component_name: c.component.name, quantity: c.quantity, unit_label: c.unit_label })))
          : null,
        variant_id:         l.variant?.id ?? null,
        price_source:       l.source,
        order_item_id:      created[idx].id,
      }))
      const sale = await tx.sale.create({
        data: {
          business_id:       session.businessId,
          cashier_id:        session.userId,
          ticket_number,
          status:            'paid',
          origin:            'catalog',
          price_mode:        mode,
          total_usd,
          total_bs,
          rate_used:         rate,
          client_id:         order.client_id,
          client_name:       order.client_name,
          client_phone:      order.client_phone,
          client_cedula:     order.client_cedula,
          notes:             `Adicional del pedido ${order.order_number}`,
          sold_at:           now,
          extra_of_order_id: orderId,
          items:             { create: saleItems },
          payments:          { create: [{ payment_method_id: pm.id, amount_bs: total_bs, amount_usd: total_usd, reference: body.reference || null, rate_used: rate }] },
        },
        select: { id: true },
      })

      // 3) Stock: solo las líneas nuevas (el camino del cobro de pedidos, sin duplicar la deducción de la venta original).
      const stockLines: OrderSaleLines = {
        mode, saleItems, total_usd, total_bs, productMap,
        variantIds: new Set(variants.map((v) => v.id)),
      }
      await deductOrderStockTx(tx, ctx, { ...order, items: created }, stockLines, ticket_number)

      // 4) El pedido cuadra con sus líneas: su total sube por el extra (a la tasa del pedido). La venta original no cambia.
      const orderTotalUsd = r2(Number(order.total_usd) + total_usd)
      await tx.order.update({ where: { id: orderId }, data: { total_usd: orderTotalUsd, total_bs: r2(orderTotalUsd * Number(order.rate_used)) } })
      // Un plato nuevo en estaciones saca a un pedido de la carta de 'listo' (el estado sale de sus platos).
      if (cocina === 'estaciones' && order.origin === 'catalog') {
        const statuses = await tx.orderItem.findMany({ where: { order_id: orderId }, select: { kds_status: true } })
        const target = catalogStatusFromItems(order.status, statuses.map((i) => i.kds_status))
        if (target !== null) await tx.order.update({ where: { id: orderId }, data: { status: target } })
      }

      // 5) Bitácora: quién (user_id), cuándo (created_at), qué se cobró y con qué.
      await tx.activityLog.create({
        data: {
          business_id: session.businessId, user_id: session.userId, action: 'order_cobro_adicional', model_type: 'Order', model_id: orderId,
          old_values:  { total_usd: Number(order.total_usd) },
          new_values:  {
            sale_id: sale.id, ticket_number, total_usd, total_bs, rate, metodo: pm.name, cocina,
            lineas: lines.map((l, idx) => ({ order_item_id: created[idx].id, producto: l.variant ? `${l.p.name} · ${l.variant.valor}` : l.p.name, cantidad: l.quantity, subtotal_usd: l.subtotal_usd })),
          },
        },
      })

      return { sale_id: sale.id, ticket_number, total_usd, total_bs }
    })

    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    if (err instanceof TenantError) return NextResponse.json({ error: err.message }, { status: err.status })
    if (err instanceof CobroError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    // Sin punto de preparación por defecto para una línea que requiere preparación (pickStation).
    if (err instanceof AccountError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status })
    console.error('cobro-adicional POST error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
