import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { overridesYaAutorizados } from '@/lib/precio-manual'
import { getSession } from '@/lib/auth'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { generateTicketNumber } from '@/lib/ticket'
import { createNotification } from '@/lib/notifications'
import { computeReturnableLines, type ReturnableLine } from '@/lib/returns'
import { salesBySearch, saleItemBySearch, salesSearchTokens } from '@/lib/sales-search'
import type { SaleStatus } from '@prisma/client'
import { checkAndIncrementPinAttempts, clearPinAttempts, verifyPin } from '@/lib/pin-rate-limit'
import { redactSaleForRole } from '@/lib/redact'
import { resolveEffectiveMode, resolveLinePrice, VARIANT_PRICING_SELECT } from '@/lib/pricing'
import { priceModeSchema } from '@/lib/price-mode'
import { FinancingError, DIVISA_BLOCKS_FINANCING_MESSAGE, assertFinancingEligible, assertPaymentMatchesFinancing } from '@/lib/ticket-financing'
import { fromBound, toBoundExclusive } from '@/lib/business-day'
import { checkCedula } from '@/lib/cedula'
import { DESCUENTO_DIVISA_MAX_PCT } from '@/lib/descuento-divisa'
import {
  aplicarDescuentoDivisa, autorizarDescuentoDivisa, pctEfectivo, registrarDescuentoDivisa,
  type DescuentoDivisaAutorizado, type RegistroDescuentoDivisa,
} from '@/lib/descuento-divisa-cobro'
import { KredixCobroError, bloquearCreditoLocalConSerial, encolarVentaKredixTx, kredixCobroSchema, validarCobroKredix, type KredixPlan } from '@/lib/kredix/cobro'
import { enviarEnvio } from '@/lib/kredix/outbox'
import type { KredixResultadoCobro } from '@/types/kredix'

const saleItemSchema = z.object({
  product_id:          z.number().int().positive(),
  quantity:            z.number().positive(),
  sale_mode:           z.enum(['unit', 'weight', 'service', 'length', 'volume', 'package']),
  discount_usd:        z.number().min(0).default(0),
  variant_id:          z.number().int().positive().optional(),
  // price_per_unit_usd NOT accepted from client — SEC-01: always fetched from DB
  // unit_price_override accepted only after admin PIN validation (see POST handler)
  unit_price_override: z.number().positive().optional(),
  override_reason:     z.string().max(255).optional(),
})

const paymentSchema = z.object({
  payment_method_id: z.number().int().positive(),
  amount_bs: z.number().positive(),
  amount_usd: z.number().positive(),
  reference: z.string().optional(),
})

const saleSchema = z.object({
  items:             z.array(saleItemSchema).min(1),
  client_id:         z.number().int().positive().optional(),
  client_name:       z.string().max(120).optional(),
  // Cédula declarada en esta venta; se valida abajo contra is_financing del método elegido.
  client_cedula:     z.string().max(20).optional(),
  status:            z.enum(['quote', 'pending', 'paid', 'credit']),
  origin:            z.enum(['pos', 'quote', 'credit']),
  notes:             z.string().optional(),
  payments:          z.array(paymentSchema).optional(),
  due_date:          z.string().datetime().optional(),
  credit_days:       z.number().int().positive().optional(),
  credit_notes:      z.string().max(500).optional(),
  override_auth_pin: z.string().min(1).max(20).optional(),
  // Borrador del POS que se está cobrando: sus precios manuales ya autorizados no vuelven a pedir PIN (lib/precio-manual.ts).
  draft_id:          z.number().int().positive().optional(),
  // Modo de precio del ticket. Si falta (clientes viejos) se deriva del tier del cliente; el explícito siempre gana.
  price_mode:        priceModeSchema.optional(),
  // Cargo global del ticket en % (0-100); se suma al total tras los descuentos.
  cargo_pct:         z.number().min(0).max(100).optional(),
  // Declara financiamiento (Cashea) al crear la venta: solo con status 'pending'; luego se aprueba y se cobra con PATCH /pay.
  financing:         z.literal('cashea').optional(),
  // Descuento por pago en divisa real (lib/descuento-divisa). El servidor recalcula el monto: del cliente solo llega el %.
  // Hasta el % sugerido del negocio no pide PIN; por encima, el cajero manda auth_pin (como authorize-discount).
  descuento_divisa:  z.strictObject({
    pct:      z.number().min(0.01).max(DESCUENTO_DIVISA_MAX_PCT),
    auth_pin: z.string().min(1).max(20).optional(),
  }).optional(),
  // Puente Kredix (lib/kredix/cobro): cliente de Kredix, términos del Crédito Kredix y seriales. Solo se usa al cobrar (status paid).
  kredix:            kredixCobroSchema,
})

/** Descuento de línea del cajero por encima de max_discount_pct sin PIN de admin (403). */
class DescuentoLineaError extends Error {
  constructor(pct: number, max: number) {
    super(`Descuento ${pct.toFixed(2)}% supera el máximo permitido (${max}%). Se requiere PIN de administrador.`)
  }
}

export async function GET(req: NextRequest) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    const params       = req.nextUrl.searchParams
  const status       = params.get('status')
  const from         = params.get('from')
  const to           = params.get('to')
  const cashierId    = params.get('cashier_id')
  const clientId     = params.get('client_id')
  const ticket       = params.get('ticket')
  const searchTokens = salesSearchTokens(params.get('search'))
  const useCreatedAt = params.get('use_created_at') === '1'
  const priceMode    = priceModeSchema.safeParse(params.get('price_mode')).data
  // ?financing=cashea → solo ventas con financiamiento; ?financing=none → solo las que no lo usan.
  const financing    = params.get('financing')
  const page         = Math.max(1, parseInt(params.get('page')  ?? '1',  10))
  const limit        = Math.min(100, Math.max(1, parseInt(params.get('limit') ?? '20', 10)))

  const dateFilter = (from || to)
    ? {
        [useCreatedAt ? 'created_at' : 'sold_at']: {
          // Días completos en hora del negocio (America/Caracas).
          ...(from ? { gte: fromBound(from) } : {}),
          ...(to   ? { lt: toBoundExclusive(to) } : {}),
        },
      }
    : {}

  const where = {
    // business_id inyectado por el tenant layer
    ...(ticket
      ? { ticket_number: { contains: ticket } }
      : searchTokens
      ? salesBySearch(searchTokens)
      : {}),
    // status admite lista: ?status=paid,partial_return -- la pantalla de
    // devoluciones necesita ambos (una venta ya parcialmente devuelta sigue
    // aceptando devoluciones). Un solo valor sigue funcionando igual que antes.
    ...(status
      ? status.includes(',')
        ? { status: { in: status.split(',').map(x => x.trim()).filter(Boolean) as SaleStatus[] } }
        : { status: status as SaleStatus }
      : {}),
    ...dateFilter,
    // Restaurante (R4): el cobro de una mesa aún sin pagar vive en la cuenta, no en las listas del POS (editarlo aquí lo desacoplaría de la cuenta).
    NOT: { status: 'pending' as const, table_order_id: { not: null } },
    ...(priceMode ? { price_mode: priceMode } : {}),
    ...(financing === 'cashea' ? { financing_status: { not: null } } : financing === 'none' ? { financing_status: null } : {}),
    ...(cashierId ? { cashier_id: parseInt(cashierId, 10) } : {}),
    ...(clientId  ? { client_id:  parseInt(clientId,  10) } : {}),
  }

  const [sales, total] = await Promise.all([
    db.sale.findMany({
      where,
      include: {
        items: true,
        payments: {
          include: { payment_method: { select: { id: true, name: true, type: true } } },
        },
        client:  { select: { id: true, name: true, phone: true } },
        cashier: { select: { id: true, name: true } },
      },
      orderBy: { created_at: 'desc' },
      skip:    (page - 1) * limit,
      take:    limit,
    }),
    db.sale.count({ where }),
  ])

  // Con búsqueda: cuántas unidades del producto buscado salieron en el período (ventas vivas; lo devuelto se resta
  // en la pantalla de devoluciones, aquí es el conteo bruto de lo vendido). Responde "¿cuántos se han vendido?".
  const coincidencias = searchTokens
    ? await prisma.saleItem.aggregate({
        where: {
          ...saleItemBySearch(searchTokens),
          sale: { ...where, business_id: session.businessId, ...(status ? {} : { status: { in: ['paid', 'credit', 'partial_return'] as SaleStatus[] } }) },
        },
        _sum: { quantity: true },
        _count: { _all: true },
      })
    : null

  // Devuelto por línea de estas ventas (una sola query, sin N+1). Alimenta
  // qty_returned/qty_returnable de cada ítem: es lo que la pantalla de
  // devoluciones necesita para saber qué puede ofrecer, calculado con la MISMA
  // función que valida POST /api/returns (src/lib/returns.ts).
  // ReturnItem no tiene business_id — se aísla por la relación return.
  const returnedRows = sales.length > 0
    ? await db.returnItem.findMany({
        where: {
          return: { sale_id: { in: sales.map(s => s.id) }, status: 'approved' },
        },
        select: { product_id: true, qty: true, sale_item_id: true, return: { select: { sale_id: true } } },
      })
    : []

  const returnedBySale = new Map<number, { sale_item_id: number | null; product_id: number; qty: number }[]>()
  for (const row of returnedRows) {
    const list = returnedBySale.get(row.return.sale_id) ?? []
    list.push({ sale_item_id: row.sale_item_id, product_id: row.product_id, qty: Number(row.qty) })
    returnedBySale.set(row.return.sale_id, list)
  }

  const returnableBySale = new Map<number, Map<number, ReturnableLine>>()
  for (const sale of sales) {
    const lines = computeReturnableLines(
      sale.items.map(i => ({ id: i.id, product_id: i.product_id, quantity: Number(i.quantity) })),
      returnedBySale.get(sale.id) ?? [],
    )
    returnableBySale.set(sale.id, new Map(lines.map(l => [l.sale_item_id, l])))
  }

  /** Agrega los campos de devolución a cada ítem. Solo agrega: no quita ni renombra. */
  const withReturnable = <T extends { id: number }>(saleId: number, item: T) => {
    const l = returnableBySale.get(saleId)?.get(item.id)
    return {
      ...item,
      sale_item_id:            item.id,
      qty_sold:                l?.qty_sold       ?? 0,
      qty_returned:            l?.qty_returned   ?? 0,
      qty_returnable:          l?.qty_returnable ?? 0,
      ambiguous_legacy_return: l?.ambiguous_legacy_return ?? false,
    }
  }

  // Costo y utilidad son datos financieros — cashier no tiene acceso (mismo
  // criterio que /api/finanzas/*), se despojan en vez de bloquear el endpoint
  // completo (cashier sí necesita el historial de ventas para POS/Caja).
  const isCashier = session.role === 'cashier'

  const salesWithUtilidad = sales.map(sale => {
    if (isCashier) {
      const { items, ...rest } = sale
      return { ...rest, items: items.map(({ cost_per_unit_usd, ...item }) => withReturnable(sale.id, item)) }
    }

    const hasCostGap = sale.items.some(i => i.cost_per_unit_usd === null)
    const utilidad_usd = hasCostGap
      ? null
      : Math.round(
          sale.items.reduce(
            (acc, i) => acc + (Number(i.subtotal_usd) - Number(i.cost_per_unit_usd) * Number(i.quantity)),
            0
          ) * 100
        ) / 100
    return { ...sale, items: sale.items.map(item => withReturnable(sale.id, item)), utilidad_usd }
  })

  return NextResponse.json({
    ok: true, sales: salesWithUtilidad, total, page, pages: Math.ceil(total / limit),
    ...(coincidencias ? { productos_coincidentes: { unidades: Number(coincidencias._sum.quantity ?? 0), lineas: coincidencias._count._all } } : {}),
  })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}

async function checkStockAlerts(businessId: number, productIds: number[], ticketNumber: string) {
  // FIX 5: scope to business_id for tenant isolation
  const products = await prisma.product.findMany({
    where:  { id: { in: productIds }, business_id: businessId },
    select: { id: true, name: true, stock_alert_threshold: true },
  })
  const aggs = await Promise.all(
    products.map(p =>
      prisma.inventoryEntry
        .aggregate({ where: { product_id: p.id, business_id: businessId }, _sum: { quantity: true, waste: true } })
        .then(a => ({ id: p.id, net: Number(a._sum.quantity ?? 0) - Number(a._sum.waste ?? 0) }))
    )
  )
  const stockMap = new Map(aggs.map(a => [a.id, a.net]))
  for (const p of products) {
    const net = stockMap.get(p.id) ?? 0
    // FIX 6: threshold=0 means "disabled" — only alert when threshold is explicitly set above zero
    if (p.stock_alert_threshold > 0 && net <= p.stock_alert_threshold) {
      await createNotification(
        businessId,
        'stock_low',
        'Stock bajo',
        `${p.name}: ${net} unidades disponibles (umbral: ${p.stock_alert_threshold}). Venta: ${ticketNumber}.`,
        'product',
        p.id
      )
    }
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

  try {
    const body = saleSchema.parse(await req.json())
    if (body.financing && body.status !== 'pending') {
      return NextResponse.json({ error: 'El financiamiento solo se declara en una venta pendiente.' }, { status: 400 })
    }

    if (body.status === 'paid' && (!body.payments || body.payments.length === 0)) {
      return NextResponse.json(
        { error: 'Se requieren métodos de pago para cobrar' },
        { status: 400 }
      )
    }

    // Cédula: obligatoria (V/E natural) si algún método de pago es financiadora.
    const payMethodIds = (body.payments ?? []).map(p => p.payment_method_id)
    const financing = payMethodIds.length > 0
      ? await prisma.paymentMethod.findFirst({
          where:  { id: { in: payMethodIds }, business_id: session.businessId, is_financing: true },
          select: { name: true },
        })
      : null
    const cedulaCheck = checkCedula(body.client_cedula, financing?.name ?? null)
    if (!cedulaCheck.ok) {
      return NextResponse.json({ error: cedulaCheck.message, field: 'client_cedula' }, { status: 422 })
    }
    const clientCedula = cedulaCheck.value

    if (body.origin === 'credit' && !body.client_id && !body.client_name?.trim()) {
      return NextResponse.json(
        { error: 'Se requiere nombre o cliente para registrar una venta a crédito' },
        { status: 400 }
      )
    }

    // client_id llega del body: solo vale si el cliente pertenece al negocio de la sesión (IDOR: sin esto la venta —y su deuda
    // a crédito— quedaba colgada de un cliente de OTRO negocio).
    if (body.client_id !== undefined) {
      const ownClient = await prisma.client.findFirst({ where: { id: body.client_id, business_id: session.businessId }, select: { id: true } })
      if (!ownClient) return NextResponse.json({ error: 'Cliente no encontrado', field: 'client_id' }, { status: 422 })
    }

    // Validate price override authorization before the transaction
    let overridePinEsAdmin = false
    const hasOverride = body.items.some(i => i.unit_price_override != null)
    if (hasOverride) {
      if (session.role === 'cashier') {
        const bizConfig = await prisma.business.findUnique({
          where:  { id: session.businessId },
          select: { allow_cashier_price_override: true },
        })
        const cashierCanOverride = bizConfig?.allow_cashier_price_override ?? false

        const yaAutorizado = body.draft_id != null
          && await overridesYaAutorizados(prisma, { businessId: session.businessId, cashierId: session.userId }, body.draft_id, body.items)
        if (!cashierCanOverride && !yaAutorizado) {
          if (!body.override_auth_pin) {
            return NextResponse.json(
              { error: 'Se requiere PIN de administrador para modificar precios' },
              { status: 403 }
            )
          }
          // Rate limit keyed on (businessId, userId) — no saleId on creation flow
          const limited = await checkAndIncrementPinAttempts(session.businessId, session.userId)
          if (limited) {
            return NextResponse.json(
              { error: 'Demasiados intentos. Espere 5 minutos.' },
              { status: 429 }
            )
          }
          const authorizer = await verifyPin(session.businessId, body.override_auth_pin)
          if (!authorizer) {
            return NextResponse.json({ error: 'PIN incorrecto' }, { status: 401 })
          }
          if (authorizer.role === 'cashier') {
            return NextResponse.json(
              { error: 'El PIN ingresado no corresponde a un administrador' },
              { status: 403 }
            )
          }
          await clearPinAttempts(session.businessId, session.userId)
          overridePinEsAdmin = true
        }
      }
      // admin / super_admin: no PIN required
    }

    // Descuento por línea (discount_usd del body). Mismo criterio que authorize-discount: el cajero descuenta hasta
    // max_discount_pct sin PIN; por encima necesita el PIN de un admin (override_auth_pin). El tope por línea se valida en la
    // transacción, con los precios de la DB. Sin esto el cajero mandaba cualquier monto: producto gratis o total negativo.
    let maxDescuentoCajeroPct: number | null = null
    if (session.role === 'cashier' && body.items.some(i => i.discount_usd > 0)) {
      if (body.override_auth_pin && !overridePinEsAdmin) {
        if (await checkAndIncrementPinAttempts(session.businessId, session.userId)) {
          return NextResponse.json({ error: 'Demasiados intentos. Espere 5 minutos.' }, { status: 429 })
        }
        const authorizer = await verifyPin(session.businessId, body.override_auth_pin)
        if (!authorizer) return NextResponse.json({ error: 'PIN incorrecto' }, { status: 401 })
        await clearPinAttempts(session.businessId, session.userId)
        overridePinEsAdmin = authorizer.role !== 'cashier'
      }
      if (!overridePinEsAdmin) {
        const biz = await prisma.business.findUnique({ where: { id: session.businessId }, select: { max_discount_pct: true } })
        maxDescuentoCajeroPct = biz?.max_discount_pct ?? 0
      }
    }

    // SEC: payment_method_id debe pertenecer al mismo tenant — nunca confiar en el id del cliente
    if (body.payments && body.payments.length > 0) {
      const paymentMethodIds = Array.from(new Set(body.payments.map(p => p.payment_method_id)))
      const validMethods = await prisma.paymentMethod.count({
        where: { id: { in: paymentMethodIds }, business_id: session.businessId, is_active: true },
      })
      if (validMethods !== paymentMethodIds.length) {
        return NextResponse.json({ error: 'Método de pago no válido para este negocio' }, { status: 403 })
      }
    }

    // ── Descuento por pago en divisa: se valida TODO antes de la transacción (ajuste, método, permiso). lib/descuento-divisa-cobro ──
    let descuentoDivisa: DescuentoDivisaAutorizado | null = null
    if (body.descuento_divisa) {
      if (body.status !== 'paid' || !body.payments?.length || body.financing) {
        return NextResponse.json({ error: 'El descuento por pago en divisa solo se aplica al cobrar.' }, { status: 422 })
      }
      const a = await autorizarDescuentoDivisa(session, body.descuento_divisa, body.payments.map(p => p.payment_method_id))
      if (!a.ok) return NextResponse.json({ error: a.error, ...(a.code ? { code: a.code } : {}) }, { status: a.status })
      descuentoDivisa = a.dd
    }

    // Puente Kredix: Crédito Kredix y/o productos con serial. Se valida antes de la transacción; se encola dentro.
    let kredixPlan: KredixPlan | null = null
    if (body.status === 'paid') {
      kredixPlan = await validarCobroKredix(session, payMethodIds, body.items.map(i => ({ product_id: i.product_id, quantity: i.quantity })), body.kredix, body.client_id ?? null)
    } else if (body.status === 'credit') {
      // Crédito local (CxC de ActivoPOS) con el puente encendido: un producto con serial se financia con Crédito Kredix.
      await bloquearCreditoLocalConSerial(session.businessId, body.items.map(i => i.product_id))
    }

    const { rate } = await getActiveRate(session.businessId)

    // Opinión del cliente (servicio F3): la cuenta del Modo Caja/mesero que se cobra deja en la venta su etiqueta y quién la
    // abrió (interno, para el panel del dueño), y su id para que la tableta encuentre la venta. Siempre del propio negocio.
    const atencion = body.draft_id != null
      ? await prisma.sale.findFirst({
          where:  { id: body.draft_id, business_id: session.businessId, status: 'draft' },
          select: { id: true, draft_label: true, cashier_id: true },
        })
      : null

    const { sale, componentAlertIds, kredixEnvioId } = await prisma.$transaction(async (tx) => {
      const productIds = body.items.map(i => i.product_id)
      const products = await tx.product.findMany({
        where: {
          id: { in: productIds },
          business_id: session.businessId,
          active: true,
        },
        select: {
          id: true, name: true, base_unit_label: true, sale_mode: true,
          product_type: true, unit_type: true, unit_step: true,
          price_per_unit_usd: true, price_per_kg_usd: true, cost_per_unit_usd: true,
          wholesale_price_usd: true, wholesale_price_per_kg_usd: true,
          components: {
            select: {
              id: true, component_id: true, quantity: true, unit_label: true,
              component: { select: { id: true, name: true } },
            },
          },
        },
      })

      if (products.length !== new Set(productIds).size) {
        throw new Error('Uno o más productos no encontrados o inactivos')
      }

      const productMap = new Map(products.map(p => [p.id, p]))

      // R4: if credit sale has client_name but no client_id → create client atomically
      let clientId: number | null = body.client_id ?? null
      if (body.origin === 'credit' && clientId === null && body.client_name?.trim()) {
        const created = await tx.client.create({
          data: { name: body.client_name.trim(), business_id: session.businessId },
          select: { id: true },
        })
        clientId = created.id
      }

      // Tier de precio del cliente asociado — decide detal vs mayorista.
      // business_id explícito: dentro del $transaction (prisma base) la capa de
      // tenant NO se propaga, hay que filtrar a mano. Cliente inexistente o
      // recién creado (crédito) → 'detal' por default, sin precio mayorista.
      const clientTier = clientId
        ? (await tx.client.findFirst({
            where:  { id: clientId, business_id: session.businessId },
            select: { price_tier: true },
          }))?.price_tier ?? 'detal'
        : 'detal'

      // Fetch variants for items that specify one
      const variantIds = body.items
        .map(i => i.variant_id)
        .filter((v): v is number => v !== undefined)
      const variants = variantIds.length > 0
        ? await tx.productVariant.findMany({
            // ProductVariant no tiene business_id: el dueño sale del producto (sin esto, un variant_id ajeno descontaba stock de otro negocio).
            where: { id: { in: variantIds }, is_active: true, product: { business_id: session.businessId } },
            select: { id: true, product_id: true, stock: true, ...VARIANT_PRICING_SELECT },
          })
        : []
      const variantMap = new Map(variants.map(v => [v.id, v]))
      // Modo del ticket: el explícito del POS gana sobre el tier del cliente (que solo aplica si no se envía).
      // Con financiamiento el ticket es SIEMPRE bcv (Cashea se cobra a precio BCV completo): pedir Divisa se rechaza.
      if (body.financing && body.price_mode === 'divisa') throw new FinancingError(409, DIVISA_BLOCKS_FINANCING_MESSAGE)
      const priceMode = body.financing ? 'bcv' : resolveEffectiveMode(body.price_mode, clientTier)
      const financingSnapshot = body.financing
        ? await assertFinancingEligible(tx, session.businessId, productIds)
        : null
      // Cobro directo: sin declarar y aprobar el financiamiento no se puede cobrar con el método financiador.
      if (body.status === 'paid' && body.payments) {
        await assertPaymentMatchesFinancing(tx, session.businessId, null, body.payments.map(p => p.payment_method_id))
      }

      // Validate quantities
      for (const item of body.items) {
        const product = productMap.get(item.product_id)!
        if (product.unit_type === 'unit') {
          if (!Number.isInteger(item.quantity) || item.quantity < 1) {
            throw new Error(`Cantidad inválida para "${product.name}": debe ser entero positivo`)
          }
        } else {
          const step = product.unit_step ?? 0.001
          if (item.quantity < step) {
            throw new Error(`Cantidad inválida para "${product.name}": mínimo ${step}`)
          }
        }
      }

      let saleItems = body.items.map(item => {
        const product = productMap.get(item.product_id)!
        const variant = item.variant_id != null ? variantMap.get(item.variant_id) : undefined

        // variant_id enviado pero no encontrado (inactiva, inexistente o de otro negocio): se rechaza, nunca se cobra al precio del producto.
        if (item.variant_id != null && !variant) throw new Error(`Variante no encontrada para "${product.name}"`)
        // Validate variant belongs to this product
        if (variant && variant.product_id !== product.id) {
          throw new Error(`Variante no corresponde al producto "${product.name}"`)
        }

        // SEC-01: price always from DB — variant price_usd takes priority over product price
        // unit_price_override accepted only after admin authorization validated above.
        // Tier mayorista: si el cliente es mayorista y el producto tiene precio
        // mayorista > 0 para su modo de venta, se usa ese en lugar del de detal.
        // Las variantes conservan su propio price_usd (no hay wholesale por variante).
        // Regla única en lib/pricing.ts (override de variante, precio_extra, mayorista).
        const { price: priceUsd, source: priceSource } = resolveLinePrice(product, variant, {
          mode:        priceMode,
          saleMode:    product.sale_mode, // del producto en la DB, nunca del body (igual que price-mode.ts)
          manualPrice: item.unit_price_override,
        })
        if (priceUsd <= 0) throw new Error(`Precio no configurado para "${product.name}"`)
        if (item.discount_usd > item.quantity * priceUsd + 0.005) {
          throw new Error(`Descuento mayor que la línea en "${product.name}"`)
        }

        const subtotal_usd =
          item.quantity * priceUsd - item.discount_usd
        const subtotal_bs = subtotal_usd * rate

        const recipe_snapshot =
          product.product_type !== 'simple' && product.components.length > 0
            ? JSON.stringify(
                product.components.map(c => ({
                  component_id:   c.component_id,
                  component_name: c.component.name,
                  quantity:       c.quantity,
                  unit_label:     c.unit_label,
                }))
              )
            : null

        return {
          product_id:          item.product_id,
          product_name:        product.name,
          sale_mode:           product.sale_mode,
          unit_label:          product.base_unit_label,
          quantity:            item.quantity,
          price_per_unit_usd:  priceUsd,
          cost_per_unit_usd:   product.cost_per_unit_usd != null ? Number(product.cost_per_unit_usd) : null,
          subtotal_usd:        Math.round(subtotal_usd * 10000) / 10000,
          subtotal_bs:         Math.round(subtotal_bs * 100) / 100,
          rate_used:           rate,
          discount_usd:        item.discount_usd,
          recipe_snapshot,
          variant_id:          item.variant_id ?? null,
          unit_price_override: item.unit_price_override ?? null,
          override_reason:     item.override_reason ?? null,
          price_source:        priceSource,
        }
      })

      if (maxDescuentoCajeroPct !== null) {
        const bruto = saleItems.reduce((acc, i) => acc + i.quantity * i.price_per_unit_usd, 0)
        const pct = bruto > 0 ? saleItems.reduce((acc, i) => acc + i.discount_usd, 0) / bruto * 100 : 0
        if (pct > maxDescuentoCajeroPct + 0.01) throw new DescuentoLineaError(pct, maxDescuentoCajeroPct)
      }

      const itemsUsd = Math.round(saleItems.reduce((acc, i) => acc + i.subtotal_usd, 0) * 100) / 100
      const itemsBs  = Math.round(saleItems.reduce((acc, i) => acc + i.subtotal_bs, 0) * 100) / 100
      // Cargo global del ticket (POS): mismo cálculo que calcularTotales() en lib/pos.ts, sobre el neto ya descontado.
      // Sin esto el cajero cobraba el total con cargo y la venta guardaba el total sin cargo.
      const cargoPct = body.cargo_pct ?? 0
      const cargoUsd = cargoPct > 0 ? Math.round(itemsUsd * cargoPct) / 100 : 0
      let total_usd = Math.round((itemsUsd + cargoUsd) * 100) / 100
      let total_bs  = cargoPct > 0 ? Math.round(total_usd * rate * 100) / 100 : itemsBs

      // Descuento por pago en divisa: base = total − lo pagado con métodos que NO son divisa. Se reparte en discount_usd de
      // las líneas (COGS intacto, ventas netas vía lib/sales-returns). Con cargo, las líneas bajan descuento/(1+cargo%).
      let ddRegistro: RegistroDescuentoDivisa | null = null
      if (descuentoDivisa && body.payments) {
        const ap = aplicarDescuentoDivisa(saleItems, total_usd, cargoPct, body.payments, descuentoDivisa, rate)
        if (ap.registro && ap.totalBs !== null) {
          saleItems = ap.lineas
          ddRegistro = ap.registro
          total_usd = ap.totalUsd
          total_bs  = ap.totalBs
        }
      }

      let montoRecibidoUsd: number | null = null
      let vueltoUsd: number | null = null

      if (body.status === 'paid' && body.payments) {
        const payTotalBs  = body.payments.reduce((acc, p) => acc + p.amount_bs,  0)
        const payTotalUsd = body.payments.reduce((acc, p) => acc + p.amount_usd, 0)
        if (payTotalBs < total_bs - 0.01) {
          throw new Error(
            `Pago insuficiente. Total: ${total_bs.toFixed(2)} Bs. Recibido: ${payTotalBs.toFixed(2)} Bs`
          )
        }
        montoRecibidoUsd = Math.round(payTotalUsd * 100) / 100
        vueltoUsd        = Math.max(0, Math.round((payTotalUsd - total_usd) * 100) / 100)
      }

      const ticket_number = await generateTicketNumber(session.businessId, tx)

      const newSale = await tx.sale.create({
        data: {
          business_id:        session.businessId,
          cashier_id:         session.userId,
          ticket_number,
          status:             body.status,
          origin:             body.origin,
          price_mode:         priceMode,
          ...(financingSnapshot
            ? { financing_status: 'requested', financing_provider: financingSnapshot.provider, financing_phrase: financingSnapshot.phrase }
            : {}),
          total_usd,
          total_bs,
          cargo_pct:          cargoPct,
          ...(ddRegistro && descuentoDivisa
            ? { discount_pct: pctEfectivo(ddRegistro), discount_auth_by: descuentoDivisa.authBy }
            : {}),
          rate_used:          rate,
          client_id:          clientId,
          client_name:        body.client_name,
          client_cedula:      clientCedula,
          notes:              body.notes,
          monto_recibido_usd: montoRecibidoUsd,
          vuelto_usd:         vueltoUsd,
          due_date:           body.due_date ? new Date(body.due_date) : null,
          credit_days:        body.credit_days ?? null,
          credit_notes:       body.credit_notes ?? null,
          sold_at: body.status === 'paid' ? new Date() : null,
          atencion_draft_id:  atencion?.id ?? null,
          atencion_label:     atencion?.draft_label?.slice(0, 40) ?? null,
          atendio_id:         atencion?.cashier_id ?? session.userId,
          items: { create: saleItems },
          ...(body.status === 'paid' && body.payments
            ? {
                payments: {
                  create: body.payments.map(p => ({
                    payment_method_id: p.payment_method_id,
                    amount_bs: p.amount_bs,
                    amount_usd: p.amount_usd,
                    reference: p.reference,
                    rate_used: rate,
                  })),
                },
              }
            : {}),
        },
        include: {
          items: true,
          payments: {
            include: {
              payment_method: { select: { id: true, name: true, type: true } },
            },
          },
          client: { select: { id: true, name: true } },
        },
      })

      // Bitácora del descuento en divisa: quién, %, método, monto y cuánto tocó a cada línea (el ticket lo muestra aparte).
      if (ddRegistro && descuentoDivisa) {
        await registrarDescuentoDivisa(tx, {
          businessId: session.businessId, userId: session.userId, saleId: newSale.id, totalUsd: total_usd,
          itemIdsEnOrden: [...newSale.items].sort((a, b) => a.id - b.id).map(l => l.id), registro: ddRegistro, dd: descuentoDivisa,
        })
      }

      if (financingSnapshot) {
        await tx.activityLog.create({
          data: {
            business_id: session.businessId, user_id: session.userId, action: 'financing_requested',
            model_type: 'Sale', model_id: newSale.id, old_values: { financing_status: null }, new_values: { financing_status: 'requested' },
          },
        })
      }

      // Client.cedula solo se llena si estaba nula: nunca se pisa una existente
      // (dos personas pueden compartir teléfono; la cédula propia vive en la venta).
      if (clientCedula && clientId !== null) {
        await tx.client.updateMany({
          where: { id: clientId, business_id: session.businessId, cedula: null },
          data:  { cedula: clientCedula },
        })
      }

      // Outbox Kredix en la MISMA transacción: si la venta se cae, no queda envío; si se cierra, el envío existe sí o sí.
      const kredixEnvioId = kredixPlan
        ? await encolarVentaKredixTx(tx, session.businessId, kredixPlan, {
            saleId: newSale.id, ticket: ticket_number, cajero: session.name, rate, totalUsd: total_usd,
            items: [...newSale.items].sort((a, b) => a.id - b.id).map(i => ({
              id: i.id, product_id: i.product_id, product_name: i.product_name, quantity: Number(i.quantity), subtotal_usd: Number(i.subtotal_usd),
            })),
            payments: (body.payments ?? []).map(p => ({ payment_method_id: p.payment_method_id, amount_usd: p.amount_usd })),
          })
        : null

      // FIX 7: collect all deducted product IDs (simple + combo components) for stock alerts
      const componentAlertIds: number[] = []

      if (body.status === 'paid' || body.status === 'credit') {
        const inventoryDeductions: {
          business_id: number
          product_id:  number
          quantity:    number
          waste:       number
          entry_type:  string
          notes:       string
          created_by:  number
        }[] = []

        for (const item of body.items) {
          const product = productMap.get(item.product_id)!
          if (product.product_type === 'simple') {
            if (item.variant_id != null) {
              // Variant stock tracked on ProductVariant row
              await tx.productVariant.update({
                where: { id: item.variant_id },
                data:  { stock: { decrement: item.quantity } },
              })
              // DT-09: dual-mechanism — net_inventory (agregado de InventoryEntry
              // que lee GET /api/products) debe seguir a variant.stock. Sin esto la
              // venta directa de variante congela net_inventory. waste=qty descuenta
              // del inventario neto. Mismo registro que pay/route.ts; el reverso lo
              // hace void/route.ts (ambos ya correctos).
              inventoryDeductions.push({
                business_id: session.businessId,
                product_id:  item.product_id,
                quantity:    0,
                waste:       item.quantity,
                entry_type:  'sale',
                notes:       `VENTA #${ticket_number} (variante ${item.variant_id})`,
                created_by:  session.userId,
              })
            } else {
              inventoryDeductions.push({
                business_id: session.businessId,
                product_id:  item.product_id,
                quantity:    -item.quantity,
                waste:       0,
                entry_type:  'sale',
                notes:       `VENTA #${ticket_number}`,
                created_by:  session.userId,
              })
            }
          } else {
            // combo or fabricable: deduct each component's stock
            for (const comp of product.components) {
              inventoryDeductions.push({
                business_id: session.businessId,
                product_id:  comp.component_id,
                quantity:    -(item.quantity * comp.quantity),
                waste:       0,
                entry_type:  'sale',
                notes:       `VENTA #${ticket_number} (componente de ${product.name})`,
                created_by:  session.userId,
              })
              componentAlertIds.push(comp.component_id)
            }
          }
        }

        if (inventoryDeductions.length > 0) {
          await tx.inventoryEntry.createMany({ data: inventoryDeductions })
        }

        await tx.activityLog.create({
          data: {
            business_id: session.businessId,
            user_id: session.userId,
            action: 'sale_paid',
            model_type: 'Sale',
            model_id: newSale.id,
            new_values: { ticket_number, total_usd, total_bs, rate },
          },
        })
      }

      return { sale: newSale, componentAlertIds, kredixEnvioId }
    })

    // Fire-and-forget: check stock_alert_threshold for all deducted products
    if (body.status === 'paid' || body.status === 'credit') {
      const simpleProductIds = sale.items
        .filter(i => i.variant_id == null)
        .map(i => i.product_id)
      const allAlertIds = Array.from(new Set([...simpleProductIds, ...componentAlertIds]))
      if (allAlertIds.length > 0) {
        void checkStockAlerts(session.businessId, allAlertIds, sale.ticket_number).catch(() => {})
      }
    }

    // Envío inmediato a Kredix FUERA de la transacción (timeout 8 s). Si falla, la venta ya está cerrada y el cron reintenta.
    const kredix: KredixResultadoCobro | null = kredixEnvioId !== null ? await enviarEnvio(kredixEnvioId) : null

    // El cajero cierra ventas desde el POS: la respuesta no debe traerle el costo.
    return NextResponse.json({ ok: true, sale: redactSaleForRole(sale, session.role), ...(kredix ? { kredix } : {}) }, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: err.issues },
        { status: 400 }
      )
    }
    if (err instanceof FinancingError) {
      return NextResponse.json({ error: err.message, blocked_products: err.blockedProducts }, { status: err.status })
    }
    if (err instanceof Error) {
      const knownErrors = ['Pago insuficiente', 'productos no encontrados', 'Cantidad inválida', 'Precio no configurado', 'Variante no corresponde']
      if (knownErrors.some(e => err.message.includes(e))) {
        return NextResponse.json({ error: err.message }, { status: 400 })
      }
      if (err.message.startsWith('Variante no encontrada')) return NextResponse.json({ error: err.message, field: 'variant_id' }, { status: 422 })
      if (err.message.startsWith('Descuento mayor que la línea')) return NextResponse.json({ error: err.message, field: 'discount_usd' }, { status: 422 })
    }
    if (err instanceof KredixCobroError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    if (err instanceof DescuentoLineaError) {
      return NextResponse.json({ error: err.message, code: 'pin_requerido' }, { status: 403 })
    }
    console.error('sales POST error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
