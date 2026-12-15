import { avisosNoEnviadoACocina } from '@/lib/kds-aviso'
import { vencerPedidosSinPago } from '@/lib/pedido-vence'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { createNotification } from '@/lib/notifications'
import { sendPushToBusinessSubscribers } from '@/lib/push-notify'
import { fromBound, toBoundExclusive } from '@/lib/business-day'
import { logError } from '@/lib/safe-log'
import { resolveLinePrice } from '@/lib/pricing'
import { priceModeSchema } from '@/lib/price-mode'
import { ORDER_PAGO_INCLUDE, derivePago } from '@/lib/order-payment'
import { findUniqueClientId } from '@/lib/order-client'
import { guardEntitlement } from '@/lib/entitlements'

// ─────────────────────────────────────────────────────────────────────────────
// PERMISOS — INTENCIONAL: Pedidos NO tiene guard de rol. cashier ve/crea/edita
// pedidos igual que admin. Es atención al cliente en mostrador, no dato financiero
// sensible (el costo/utilidad no se expone aquí). Decisión de negocio sellada en
// .doc/MATRIZ_ROLES_PERMISOS_SELLADA.md (hallazgo #2). NO agregar un check de rol
// sin reconfirmar con Carlos — la ausencia de guard aquí es deliberada, no un hueco.
// ─────────────────────────────────────────────────────────────────────────────

/* ── Query schema ── */

const querySchema = z.object({
  status:      z.enum(['received', 'preparing', 'ready', 'dispatched', 'delivered', 'cancelled']).optional(),
  from:        z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to:          z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  send_to_kds: z.enum(['true', 'false']).optional(),
  page:        z.coerce.number().int().min(1).default(1),
  limit:       z.coerce.number().int().min(1).max(100).default(50),
})

/* ── Item schema ── */

const orderItemSchema = z.object({
  product_id:    z.number().int().positive(),
  product_name:  z.string().min(1).max(120),
  variant_label: z.string().max(100).optional(),
  quantity:      z.number().positive(),
  // price_per_unit_usd NOT accepted from client — A5-1: always fetched from DB
})

/* ── Create schema ── */

const createSchema = z.object({
  client_id:      z.number().int().positive().optional(),
  client_name:    z.string().min(1).max(120).optional(),
  client_phone:   z.string().max(20).optional(),
  client_cedula:  z.string().max(20).optional(),
  client_address: z.string().max(500).optional(),
  notes:         z.string().max(500).optional(),
  delivery_fee:   z.number().nonnegative().default(0),
  origin:         z.enum(['whatsapp', 'catalog', 'phone', 'pos']).default('whatsapp'),
  estimated_time: z.number().int().positive().optional(),
  items:          z.array(orderItemSchema).min(1),
  // Modo de precio del pedido (bcv por defecto); se puede cambiar luego con PATCH /api/orders/[id]/price-mode.
  price_mode:     priceModeSchema.default('bcv'),
})

/* ── GET /api/orders ── */

export async function GET(req: NextRequest) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    const params = Object.fromEntries(req.nextUrl.searchParams.entries())
    const query = querySchema.parse(params)

    // La lista de la pantalla de cocina (/kds) es USO del KDS: send_to_kds=true exige derecho + módulo encendido.
    if (query.send_to_kds === 'true') {
      const denied = await guardEntitlement(session.businessId, 'kds')
      if (denied) return denied
    }

    await vencerPedidosSinPago(session.businessId) // sin cron: el vencimiento se revisa al leer Pedidos

    const where = {
      // business_id inyectado por el tenant layer
      // Las cuentas de mesa del módulo Restaurante (origin = 'table') no son pedidos: nacen con send_to_kds=false y aquí se excluyen
      // para no ensuciar el tablero de Pedidos. (/api/kds/orders no filtra por send_to_kds y tiene su propio filtro por origen.)
      origin: { not: 'table' as const },
      ...(query.status && { status: query.status }),
      ...(query.send_to_kds !== undefined && { send_to_kds: query.send_to_kds === 'true' }),
      ...(query.from || query.to
        ? {
            created_at: {
              ...(query.from && { gte: fromBound(query.from) }),
              ...(query.to && { lt: toBoundExclusive(query.to) }),
            },
          }
        : {}),
    }

    const [orders, total] = await Promise.all([
      db.order.findMany({
        where,
        include: {
          items: true,
          client: { select: { id: true, name: true, phone: true } },
          ...ORDER_PAGO_INCLUDE,
        },
        orderBy: { created_at: 'desc' },
        take: query.limit,
        skip: (query.page - 1) * query.limit,
      }),
      db.order.count({ where }),
    ])

    // Carta: pedido que no llegó a cocina (aviso derivado, nunca rechaza nada).
    const avisos = await avisosNoEnviadoACocina(session.businessId, orders.map(({ sale, ...o }) => ({ ...o, pago_estado: derivePago({ ...o, sale }).pago_estado })))

    return NextResponse.json({
      ok: true,
      // Estado de pago derivado (por_cobrar | cobrado | a_credito) y su desglose; la venta enlazada no se expone aquí.
      orders: orders.map(({ sale, ...o }) => {
        const pago = derivePago({ ...o, sale })
        return { ...o, pago_estado: pago.pago_estado, pago, kds_aviso: avisos.get(o.id) ?? null }
      }),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        pages: Math.ceil(total / query.limit),
      },
    })
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Parámetros inválidos' }, { status: 400 })
    }
    logError('orders GET error', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}

/* ── POST /api/orders ── */

// Errors thrown inside the transaction that map to 400
const ORDER_400_ERRORS = [
  'Producto no encontrado',
  'Precio no configurado',
  'Cliente no encontrado',
]

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  try {
    const body: unknown = await req.json().catch(() => undefined)
    if (body === undefined) return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
    const data = createSchema.parse(body)

    // Fetch active rate (manual override del tenant o BCV) fuera de la transacción
    const { rate } = await getActiveRate(session.businessId)

    const order = await prisma.$transaction(async (tx) => {
      // client_id llega del body: sin esta comprobación un pedido podía colgarse de un cliente de OTRO
      // negocio (IDOR). Misma regla de siempre: el id solo vale si pertenece al business_id de la sesión.
      if (data.client_id !== undefined) {
        const ownClient = await tx.client.findFirst({
          where:  { id: data.client_id, business_id: session.businessId },
          select: { id: true },
        })
        if (!ownClient) throw new Error('Cliente no encontrado')
      }

      // Sin client_id: se enlaza solo si UN cliente del negocio coincide por cédula o teléfono normalizado; si no, queda sin cliente.
      const linkedClientId = data.client_id ?? await findUniqueClientId(tx, session.businessId, { cedula: data.client_cedula, phone: data.client_phone })

      // A5-1: prices from DB — anti price-tampering (never trust client-supplied prices)
      const productIds = Array.from(new Set(data.items.map((i) => i.product_id)))
      const products   = await tx.product.findMany({
        where:  { id: { in: productIds }, business_id: session.businessId, active: true },
        select: {
          id: true, sale_mode: true, price_per_unit_usd: true, price_per_kg_usd: true,
          wholesale_price_usd: true, wholesale_price_per_kg_usd: true,
        },
      })
      if (products.length !== productIds.length) {
        throw new Error('Producto no encontrado o inactivo')
      }
      const productMap = new Map(products.map((p) => [p.id, p]))

      const itemsWithPrices = data.items.map((item) => {
        const product  = productMap.get(item.product_id)!
        const { price: priceUsd, source: price_source } = resolveLinePrice(product, undefined, { mode: data.price_mode, saleMode: product.sale_mode })
        if (priceUsd <= 0) {
          throw new Error(`Precio no configurado para el producto ${item.product_id}`)
        }
        const subtotal_usd = Number((item.quantity * priceUsd).toFixed(2))
        return { ...item, price_per_unit_usd: priceUsd, subtotal_usd, price_source }
      })

      const itemsTotal = itemsWithPrices.reduce((acc, item) => acc + item.subtotal_usd, 0)
      const total_usd  = Number((itemsTotal + data.delivery_fee).toFixed(2))
      const total_bs   = Number((total_usd * rate).toFixed(2))

      // A3-1: atomic order_number — no race with concurrent POSTs
      const last = await tx.order.findFirst({
        where:   { business_id: session.businessId },
        orderBy: { id: 'desc' },
        select:  { id: true },
      })
      const next         = (last?.id ?? 0) + 1
      const order_number = `PED-${String(next).padStart(5, '0')}`

      return tx.order.create({
        data: {
          business_id:    session.businessId,
          order_number,
          status:         'received',
          origin:         data.origin,
          client_id:      linkedClientId,
          client_name:    data.client_name,
          client_phone:   data.client_phone,
          client_cedula:  data.client_cedula,
          client_address: data.client_address,
          notes:          data.notes,
          delivery_fee:   data.delivery_fee,
          price_mode:     data.price_mode,
          total_usd,
          total_bs,
          rate_used:      rate,
          estimated_time: data.estimated_time,
          items: {
            create: itemsWithPrices.map((item) => ({
              product_id:         item.product_id,
              product_name:       item.product_name,
              variant_label:      item.variant_label,
              quantity:           item.quantity,
              price_per_unit_usd: item.price_per_unit_usd,
              subtotal_usd:       item.subtotal_usd,
              price_source:       item.price_source,
            })),
          },
        },
        include: { items: true },
      })
    })

    // Trigger notification + push for catalog-origin orders
    if (data.origin === 'catalog') {
      const notifTitle = 'Nuevo pedido desde catálogo'
      const notifBody  = `Pedido ${order.order_number}${data.client_name ? ` de ${data.client_name}` : ''} recibido.`
      void createNotification(
        session.businessId, 'order_new', notifTitle, notifBody, 'order', order.id
      ).catch(() => {})
      void sendPushToBusinessSubscribers(session.businessId, {
        title: notifTitle,
        body:  notifBody,
        url:   '/pedidos',
      }).catch(() => {})
    }

    return NextResponse.json({ ok: true, order }, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    }
    if (err instanceof Error && ORDER_400_ERRORS.some((e) => err.message.startsWith(e))) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    logError('orders POST error', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
