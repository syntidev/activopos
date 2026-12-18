import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { SaleStatus } from '@prisma/client'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { checkCedula } from '@/lib/cedula'
import { redactSaleForRole } from '@/lib/redact'
import { marcarReservasPagadas } from '@/lib/reserva-pedido'
import { FinancingError, assertPaymentMatchesFinancing } from '@/lib/ticket-financing'
import { DESCUENTO_DIVISA_MAX_PCT } from '@/lib/descuento-divisa'
import { KredixCobroError, encolarVentaKredixTx, kredixCobroSchema, validarCobroKredix } from '@/lib/kredix/cobro'
import { enviarEnvio } from '@/lib/kredix/outbox'
import type { KredixResultadoCobro } from '@/types/kredix'
import { aplicarDescuentoDivisa, autorizarDescuentoDivisa, pctEfectivo, registrarDescuentoDivisa, type DescuentoDivisaAutorizado } from '@/lib/descuento-divisa-cobro'

class InsufficientStockError extends Error {}
class SaleStateError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

/**
 * Solo se cobra una venta abierta. Una a crédito ya descontó su stock al crearse y se salda con abonos; una devuelta ya movió
 * stock y dinero: cobrarlas aquí descontaba el stock otra vez y borraba la deuda o la devolución.
 */
const ESTADOS_COBRABLES: SaleStatus[] = ['draft', 'quote', 'pending']

function motivoNoCobrable(status: SaleStatus): string | null {
  if (ESTADOS_COBRABLES.includes(status)) return null
  if (status === 'cancelled') return 'La venta está anulada'
  if (status === 'credit') return 'La venta está a crédito: se cobra registrando un abono'
  if (status === 'returned' || status === 'partial_return') return 'La venta tiene una devolución: ya no se puede cobrar'
  return 'La venta ya fue cobrada'
}

const r2 = (x: number): number => Math.round(x * 100) / 100

/**
 * Un pago cuadra si amount_usd y amount_bs son la misma plata a la tasa de la venta. El POS manda uno de los dos redondeado
 * (USD a centavos en pagos en Bs; Bs a centésimas en pagos en USD), así que vale cualquiera de las dos lecturas:
 * |usd x tasa - bs| <= 0.01 Bs  o  |bs / tasa - usd| <= 0.005 USD.
 */
function paymentAmountsMatch(amountUsd: number, amountBs: number, rate: number): boolean {
  return Math.abs(amountUsd * rate - amountBs) <= 0.01 + 1e-9 || Math.abs(amountBs / rate - amountUsd) <= 0.005 + 1e-9
}

const paySchema = z.object({
  payments: z
    .array(
      z.object({
        payment_method_id: z.number().int().positive(),
        amount_bs: z.number().positive().max(9_999_999_999),
        amount_usd: z.number().positive().max(99_999_999),
        reference: z.string().optional(),
      })
    )
    .min(1).max(10),
  client_cedula: z.string().max(20).optional(),
  // Descuento por pago en divisa (Mesas): mismo ajuste, regla, permiso y bitácora que POST /api/sales (lib/descuento-divisa-cobro).
  descuento_divisa: z.strictObject({
    pct:      z.number().min(0.01).max(DESCUENTO_DIVISA_MAX_PCT),
    auth_pin: z.string().min(1).max(20).optional(),
  }).optional(),
  // Puente Kredix (lib/kredix/cobro): mismo bloque que POST /api/sales.
  kredix: kredixCobroSchema,
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const saleId = parseInt(params.id, 10)
  if (isNaN(saleId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  try {
    const { session, db } = await getAuthenticatedTenant()
    const body = paySchema.parse(await req.json())

    // Lectura de validación (fuera del $transaction) → tenant layer
    const sale = await db.sale.findFirst({
      where: { id: saleId }, // business_id inyectado por el tenant layer
      include: {
        items: {
          select: {
            id: true, product_id: true, quantity: true,
            recipe_snapshot: true, variant_id: true,
            product: {
              select: {
                product_type: true,
                components: { select: { component_id: true, quantity: true } },
              },
            },
          },
        },
      },
    })

    if (!sale) {
      return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 })
    }
    const noCobrable = motivoNoCobrable(sale.status)
    if (noCobrable) return NextResponse.json({ error: noCobrable }, { status: 409 })

    // Propiedad: el admin cobra cualquier venta de su negocio (el tenant layer ya excluyó otros negocios: 404). El cajero
    // solo cobra las suyas o las de la caja que él abrió (ventas creadas después de la apertura).
    if (session.role === 'cashier' && sale.cashier_id !== session.userId) {
      const register = await prisma.cashRegister.findFirst({
        where:  { business_id: session.businessId, closed_at: null },
        select: { cashier_id: true, opened_at: true },
      })
      const inMyRegister = register !== null && register.cashier_id === session.userId && sale.created_at >= register.opened_at
      if (!inMyRegister) return NextResponse.json({ error: 'Esta venta no es tuya' }, { status: 403 })
    }

    // SEC: payment_method_id debe pertenecer al mismo tenant — nunca confiar en el id del cliente
    const paymentMethodIds = Array.from(new Set(body.payments.map(p => p.payment_method_id)))
    const validMethods = await prisma.paymentMethod.count({
      where: { id: { in: paymentMethodIds }, business_id: session.businessId, is_active: true },
    })
    if (validMethods !== paymentMethodIds.length) {
      return NextResponse.json({ error: 'Método de pago no válido para este negocio' }, { status: 403 })
    }

    // Cédula: obligatoria (V/E natural) si algún método es financiadora; si no, la
    // que ya traía la venta (cotización/borrador) o la nueva opcional.
    const financing = await prisma.paymentMethod.findFirst({
      where:  { id: { in: paymentMethodIds }, business_id: session.businessId, is_financing: true },
      select: { name: true },
    })
    const cedulaCheck = checkCedula(body.client_cedula ?? sale.client_cedula, financing?.name ?? null)
    if (!cedulaCheck.ok) {
      return NextResponse.json({ error: cedulaCheck.message, field: 'client_cedula' }, { status: 422 })
    }
    const clientCedula = cedulaCheck.value

    // Descuento por pago en divisa: ajuste, método y permiso se validan antes de la transacción (igual que POST /api/sales).
    let descuentoDivisa: DescuentoDivisaAutorizado | null = null
    if (body.descuento_divisa) {
      if (sale.financing_status) {
        return NextResponse.json({ error: 'El descuento por pago en divisa no aplica a una venta financiada.' }, { status: 422 })
      }
      const a = await autorizarDescuentoDivisa(session, body.descuento_divisa, paymentMethodIds)
      if (!a.ok) return NextResponse.json({ error: a.error, ...(a.code ? { code: a.code } : {}) }, { status: a.status })
      descuentoDivisa = a.dd
    }

    // Puente Kredix: Crédito Kredix y/o productos con serial. Se valida aquí; se encola dentro de la transacción.
    const kredixPlan = await validarCobroKredix(
      session, paymentMethodIds,
      [...sale.items].sort((a, b) => a.id - b.id).map(i => ({ product_id: i.product_id, quantity: Number(i.quantity) })),
      body.kredix, sale.client_id ?? null,
    )

    const { rate: rawRate } = await getActiveRate(session.businessId)
    const rate = Math.round(rawRate * 10000) / 10000 // la columna es Decimal(10,4): total_bs, pagos y rate_used usan la misma tasa
    const payTotalBs   = body.payments.reduce((acc, p) => acc + p.amount_bs,  0)
    const payTotalUsd  = body.payments.reduce((acc, p) => acc + p.amount_usd, 0)

    // $transaction en prisma base: business_id manual adentro (la extension no se propaga al tx)
    const { paidSale: updated, kredixEnvioId } = await prisma.$transaction(async (tx) => {
      // Cerrojo de la fila de la venta (con business_id): serializa el cobro contra un cambio de modo de precio
      // (PATCH /price-mode). Estado y total se REVALIDAN adentro: lo leído arriba puede estar viejo.
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${saleId} AND business_id = ${session.businessId} FOR UPDATE`
      const current = await tx.sale.findFirst({
        where: { id: saleId, business_id: session.businessId },
        include: {
          items: {
            select: {
              id: true, product_id: true, quantity: true, subtotal_usd: true, discount_usd: true,
              recipe_snapshot: true, variant_id: true,
              product: {
                select: {
                  product_type: true,
                  sale_mode: true,
                  components: { select: { component_id: true, quantity: true } },
                },
              },
            },
          },
        },
      })
      if (!current) throw new SaleStateError(404, 'Venta no encontrada')
      const motivo = motivoNoCobrable(current.status)
      if (motivo) throw new SaleStateError(409, motivo)

      // Financiamiento (Cashea): con el estado ya bloqueado, solo 'aprobado' se cobra con el método financiador (todo o nada).
      await assertPaymentMatchesFinancing(tx, session.businessId, current.financing_status, body.payments.map(p => p.payment_method_id),
        { priceMode: current.price_mode, productIds: current.items.map(i => i.product_id) })

      // Total autoritativo: SOLO lo guardado en la venta (líneas, descuento autorizado y cargo fijados por el flujo autenticado).
      // El body no puede cambiarlo: cargo_pct / discount_pct enviados aquí se descartan en el esquema.
      let totalUsd = Number(current.total_usd)

      // Tasa única: total_bs y rate_used salen de la MISMA tasa. Si la tasa del día difiere de la guardada en la venta,
      // se recalcula total_bs (y el Bs de las líneas) con la tasa del día y se guarda esa tasa; si no, queda lo guardado.
      const storedRate = Number(current.rate_used)
      const rateChanged = Math.abs(storedRate - rate) > 0.00005
      const saleRate = rateChanged ? rate : storedRate
      let totalBs  = rateChanged ? r2(totalUsd * saleRate) : Number(current.total_bs)

      // Descuento por pago en divisa: se reparte en discount_usd de las líneas (orden por id, igual que la bitácora).
      if (current.financing_status && descuentoDivisa) throw new SaleStateError(422, 'El descuento por pago en divisa no aplica a una venta financiada.')
      const lineasOrden = [...current.items].sort((a, b) => a.id - b.id)
      const dd = descuentoDivisa
        ? aplicarDescuentoDivisa(
            lineasOrden.map(i => ({ id: i.id, subtotal_usd: Number(i.subtotal_usd), discount_usd: Number(i.discount_usd), subtotal_bs: 0 })),
            totalUsd, Number(current.cargo_pct ?? 0), body.payments, descuentoDivisa, saleRate)
        : null
      const ddRegistro = dd?.registro ?? null
      if (dd && ddRegistro && dd.totalBs !== null) { totalUsd = dd.totalUsd; totalBs = dd.totalBs }

      // Cada pago debe cuadrar amount_usd con amount_bs a la tasa de la venta (el cliente no fija su propia tasa).
      if (body.payments.some(p => !paymentAmountsMatch(p.amount_usd, p.amount_bs, saleRate))) {
        throw new SaleStateError(400, `Los montos del pago no cuadran con la tasa ${saleRate.toFixed(4)}: amount_usd x tasa debe ser amount_bs`)
      }
      if (payTotalBs < totalBs - 0.01) {
        throw new SaleStateError(400, `Pago insuficiente. Total: ${totalBs.toFixed(2)} Bs. Recibido: ${payTotalBs.toFixed(2)} Bs`)
      }
      // También en USD: sin esto, muchos pagos chicos con amount_bs inflado cumplirían el total en Bs con poco dólar real.
      if (payTotalUsd < totalUsd - (0.005 * body.payments.length + 0.01)) {
        throw new SaleStateError(400, `Pago insuficiente. Total: ${totalUsd.toFixed(2)} USD. Recibido: ${payTotalUsd.toFixed(2)} USD`)
      }
      const montoRecibidoUsd = Math.round(payTotalUsd * 100) / 100
      const vueltoUsd        = Math.max(0, Math.round((payTotalUsd - totalUsd) * 100) / 100)

      // Guarda de estado al marcar pagada: solo pasa si sigue abierta (nunca doble cobro).
      const claimed = await tx.sale.updateMany({
        where: { id: saleId, business_id: session.businessId, status: { in: ESTADOS_COBRABLES } },
        data: {
          status:             'paid',
          sold_at:            new Date(),
          rate_used:          saleRate,
          total_bs:           totalBs,
          monto_recibido_usd: montoRecibidoUsd,
          vuelto_usd:         vueltoUsd,
          client_cedula:      clientCedula,
          ...(ddRegistro && descuentoDivisa ? { total_usd: totalUsd, discount_pct: pctEfectivo(ddRegistro), discount_auth_by: descuentoDivisa.authBy } : {}),
        },
      })
      if (claimed.count !== 1) throw new SaleStateError(409, 'La venta ya fue cobrada')
      if (dd && ddRegistro && descuentoDivisa) {
        for (const l of dd.lineas) {
          await tx.saleItem.update({ where: { id: l.id }, data: { discount_usd: l.discount_usd, subtotal_usd: l.subtotal_usd, subtotal_bs: l.subtotal_bs, rate_used: saleRate } })
        }
        await registrarDescuentoDivisa(tx, {
          businessId: session.businessId, userId: session.userId, saleId, totalUsd,
          itemIdsEnOrden: lineasOrden.map(i => i.id), registro: ddRegistro, dd: descuentoDivisa,
        })
      } else if (rateChanged) {
        for (const it of current.items) {
          await tx.saleItem.update({ where: { id: it.id }, data: { subtotal_bs: r2(Number(it.subtotal_usd) * saleRate), rate_used: saleRate } })
        }
      }
      await tx.salePayment.createMany({
        data: body.payments.map(p => ({
          sale_id:           saleId,
          payment_method_id: p.payment_method_id,
          amount_bs:         p.amount_bs,
          amount_usd:        p.amount_usd,
          reference:         p.reference,
          rate_used:         saleRate,
        })),
      })
      const paidSale = await tx.sale.findFirstOrThrow({
        where: { id: saleId, business_id: session.businessId },
        include: {
          items: true,
          payments: {
            include: {
              payment_method: { select: { id: true, name: true, type: true } },
            },
          },
        },
      })

      // Client.cedula solo si estaba nula; nunca se pisa una existente.
      if (clientCedula && current.client_id !== null) {
        await tx.client.updateMany({
          where: { id: current.client_id, business_id: session.businessId, cedula: null },
          data:  { cedula: clientCedula },
        })
      }

      const inventoryDeductions: {
        business_id: number
        product_id:  number
        quantity:    number
        waste:       number
        entry_type:  string
        notes:       string
        created_by:  number
      }[] = []

      for (const item of current.items) {
        const productType = item.product.product_type
        if (productType === 'simple') {
          if (item.variant_id != null) {
            // Variant stock tracked on ProductVariant row
            const variant = await tx.productVariant.findUnique({
              where: { id: item.variant_id },
            })
            // Un servicio con tamaños no lleva inventario: su variante tiene stock 0 y igual se cobra.
            if (!variant || (item.product.sale_mode !== 'service' && variant.stock < Number(item.quantity))) {
              throw new InsufficientStockError(
                `Stock insuficiente para variante ${item.variant_id}`
              )
            }
            await tx.productVariant.update({
              where: { id: item.variant_id },
              data:  { stock: { decrement: Number(item.quantity) } },
            })
            // Dual-mechanism: mantiene net_inventory (agregado de InventoryEntry,
            // que lee el dashboard) sincronizado con variant.stock. net = quantity - waste,
            // así waste=qty descuenta la venta de la variante del inventario neto.
            inventoryDeductions.push({
              business_id: session.businessId,
              product_id:  item.product_id,
              quantity:    0,
              waste:       Number(item.quantity),
              entry_type:  'sale',
              notes:       `Venta variante ${item.variant_id}`,
              created_by:  session.userId,
            })
          } else {
            inventoryDeductions.push({
              business_id: session.businessId,
              product_id:  item.product_id,
              quantity:    -Number(item.quantity),
              waste:       0,
              entry_type:  'sale',
              notes:       `VENTA #${current.ticket_number}`,
              created_by:  session.userId,
            })
          }
        } else {
          // SEC-02: use snapshot captured at sale creation — immune to recipe changes
          const components: { component_id: number; quantity: number }[] =
            item.recipe_snapshot
              ? (JSON.parse(item.recipe_snapshot) as { component_id: number; quantity: number }[])
              : item.product.components

          for (const comp of components) {
            inventoryDeductions.push({
              business_id: session.businessId,
              product_id:  comp.component_id,
              quantity:    -(Number(item.quantity) * comp.quantity),
              waste:       0,
              entry_type:  'sale',
              notes:       `VENTA #${current.ticket_number} (componente)`,
              created_by:  session.userId,
            })
          }
        }
      }

      if (inventoryDeductions.length > 0) {
        await tx.inventoryEntry.createMany({ data: inventoryDeductions })
      }

      // Cotización cobrada. Va adentro del $transaction: si el cobro se cae, la
      // cotización no puede quedar marcada como Cobrada sin venta detrás. Se
      // escribe acá y no vía PATCH /api/quotations/[id] porque ese endpoint no
      // acepta 'converted' y un fetch a otra ruta quedaría fuera de la
      // transacción. updateMany filtra por business_id y no explota si la
      // cotización ya no existe.
      if (current.quotation_id) {
        await tx.quotation.updateMany({
          where: { id: current.quotation_id, business_id: session.businessId },
          data:  { status: 'converted' },
        })
      }

      // Outbox Kredix en la MISMA transacción del cobro (lib/kredix/cobro).
      const kredixEnvioId = kredixPlan
        ? await encolarVentaKredixTx(tx, session.businessId, kredixPlan, {
            saleId, ticket: current.ticket_number, cajero: session.name, rate: saleRate, totalUsd,
            items: [...paidSale.items].sort((a, b) => a.id - b.id).map(i => ({
              id: i.id, product_id: i.product_id, product_name: i.product_name, quantity: Number(i.quantity), subtotal_usd: Number(i.subtotal_usd),
            })),
            payments: body.payments.map(p => ({ payment_method_id: p.payment_method_id, amount_usd: p.amount_usd })),
          })
        : null

      // Reservas cobradas desde "Cobrar en POS" (reservas.sale_id = esta venta): pasan a pagado en la misma transacción.
      await marcarReservasPagadas(tx, session.businessId, saleId, paidSale)

      await tx.activityLog.create({
        data: {
          business_id: session.businessId,
          user_id: session.userId,
          action: 'sale_paid',
          model_type: 'Sale',
          model_id: saleId,
          new_values: {
            ticket_number: current.ticket_number,
            total_bs: totalBs,
            rate: saleRate,
          },
        },
      })

      return { paidSale, kredixEnvioId }
    })

    // El cajero cobra desde el POS: la respuesta no le trae el costo (mismo helper que POST /api/sales y los borradores).
    // Envío inmediato a Kredix fuera de la transacción (timeout 8 s); si falla, el cron reintenta. La venta ya está cobrada.
    const kredix: KredixResultadoCobro | null = kredixEnvioId !== null ? await enviarEnvio(kredixEnvioId) : null
    return NextResponse.json({ ok: true, sale: redactSaleForRole(updated, session.role), ...(kredix ? { kredix } : {}) })
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: err.issues },
        { status: 400 }
      )
    }
    if (err instanceof FinancingError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof KredixCobroError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    }
    if (err instanceof SaleStateError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    console.error(`sales/${saleId}/pay error:`, err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
