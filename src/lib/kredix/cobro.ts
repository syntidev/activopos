import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SessionPayload } from '@/lib/auth'
import { businessDateKey } from '@/lib/business-day'
import { kredixActivo } from './acceso'
import { metodoKredix, puedeVenderCredito, referenciaVenta } from './config'
import { KREDIX_FRECUENCIAS, KREDIX_MODALIDADES, type KredixFrecuencia, type KredixModalidad, type KredixSettings } from '@/types/kredix'

/**
 * Cobro con el puente Kredix (POST /api/sales con status=paid y PATCH /api/sales/[id]/pay).
 *  - «Crédito Kredix»: método de sistema (PaymentMethod.is_kredix, type=other). La venta queda PAGADA (stock descuenta, ingreso a la
 *    fecha); la parte Kredix no es efectivo (no mueve el efectivo esperado) ni crédito pendiente de ActivoPOS. Patrón de la
 *    financiadora (Cashea) sin su flujo de rechazo: la cobranza vive solo en Kredix.
 *  - Productos con serial (Product.lleva_serial): cualquier cobro, contado o crédito, exige cliente y se envía a Kredix.
 *  - Nunca bloquea por Kredix caído: aquí solo se valida y se encola (outbox, misma transacción). El envío va fuera.
 */

export const kredixCobroSchema = z.strictObject({
  client_id: z.number().int().positive(),
  credito: z.strictObject({
    plazo_meses: z.number().int().min(1).max(60),
    frecuencia_pago: z.enum(KREDIX_FRECUENCIAS),
    modalidad: z.enum(KREDIX_MODALIDADES).optional(),
  }).optional(),
  seriales: z.array(z.strictObject({
    product_id: z.number().int().positive(),
    seriales: z.array(z.string().trim().min(1).max(60)).max(200),
  })).max(100).optional(),
}).optional()

export type KredixCobroBody = z.infer<typeof kredixCobroSchema>

export class KredixCobroError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message) }
}

/** Lo que el cobro ya validó (antes de la transacción) y el encolado necesita. */
export interface KredixPlan {
  settings: KredixSettings
  usaCredito: boolean
  kredixMethodIds: Set<number>
  serialProductIds: Set<number>
  client: { id: number; name: string; phone: string | null; cedula: string | null; kredix_cliente_id: number | null }
  credito: { plazo_meses: number; frecuencia_pago: KredixFrecuencia; modalidad: KredixModalidad } | null
  seriales: Map<number, string[]>
}

/**
 * Valida el cobro contra el puente. Devuelve null si la venta no toca Kredix (sin flag, sin el método y sin productos con serial).
 * Lanza KredixCobroError con el mensaje para el cajero.
 */
export async function validarCobroKredix(
  session: SessionPayload, paymentMethodIds: number[], productIds: number[], input: KredixCobroBody,
): Promise<KredixPlan | null> {
  const [{ activo, settings }, metodosKredix] = await Promise.all([
    kredixActivo(session.businessId),
    paymentMethodIds.length > 0
      ? prisma.paymentMethod.findMany({ where: { id: { in: paymentMethodIds }, business_id: session.businessId, is_kredix: true }, select: { id: true } })
      : Promise.resolve([]),
  ])
  if (!activo) {
    if (metodosKredix.length > 0) throw new KredixCobroError(422, 'Crédito Kredix no está disponible en este negocio.', 'kredix_inactivo')
    return null
  }
  const serial = productIds.length > 0
    ? await prisma.product.findMany({ where: { id: { in: productIds }, business_id: session.businessId, lleva_serial: true }, select: { id: true } })
    : []
  const usaCredito = metodosKredix.length > 0
  if (!usaCredito && serial.length === 0) return null

  if (usaCredito && !puedeVenderCredito(session.role, settings)) {
    throw new KredixCobroError(403, 'No tienes permiso para vender a Crédito Kredix. Pídeselo al administrador.', 'kredix_sin_permiso')
  }
  if (!input) {
    throw new KredixCobroError(422, usaCredito
      ? 'Crédito Kredix: elige el cliente de Kredix, la frecuencia y el plazo.'
      : 'Este ticket lleva productos con serial: elige el cliente de Kredix (la garantía va a su nombre).', 'kredix_cliente')
  }
  if (usaCredito && !input.credito) throw new KredixCobroError(422, 'Crédito Kredix: indica la frecuencia y el plazo.', 'kredix_terminos')

  const client = await prisma.client.findFirst({
    where: { id: input.client_id, business_id: session.businessId },
    select: { id: true, name: true, phone: true, cedula: true, kredix_cliente_id: true },
  })
  if (!client) throw new KredixCobroError(422, 'Cliente no encontrado.', 'kredix_cliente')
  // Sin vínculo solo se acepta un cliente con cédula o teléfono: el envío lo resuelve/crea en Kredix al reintentar.
  if (client.kredix_cliente_id === null && !client.cedula?.trim() && !client.phone?.trim()) {
    throw new KredixCobroError(422, 'El cliente necesita cédula o teléfono para registrarlo en Kredix.', 'kredix_cliente')
  }

  const seriales = new Map<number, string[]>()
  for (const s of input.seriales ?? []) {
    if (!serial.some(p => p.id === s.product_id)) continue // seriales de productos que no lo llevan: se ignoran
    seriales.set(s.product_id, [...(seriales.get(s.product_id) ?? []), ...s.seriales])
  }

  return {
    settings, usaCredito,
    kredixMethodIds: new Set(metodosKredix.map(m => m.id)),
    serialProductIds: new Set(serial.map(p => p.id)),
    client,
    credito: input.credito ? { ...input.credito, modalidad: input.credito.modalidad ?? settings.modalidad } : null,
    seriales,
  }
}

const r2 = (x: number): number => Math.round(x * 100) / 100

export interface VentaParaKredix {
  saleId: number
  ticket: string
  cajero: string
  rate: number
  totalUsd: number
  items: { id: number; product_id: number; product_name: string; quantity: number; subtotal_usd: number }[]
  payments: { payment_method_id: number; amount_usd: number }[]
  /** Día de la venta (YYYY-MM-DD, hora del negocio). Por defecto hoy; el backfill pasa el de la venta. */
  fecha?: string
}

/**
 * Dentro de la transacción que cierra la venta: deja la venta a nombre del cliente de Kredix y crea la fila del outbox.
 * El payload sigue el contrato (POST /ventas) salvo cliente_id, que se resuelve al enviar (el vínculo puede llegar después).
 */
export async function encolarVentaKredixTx(tx: Prisma.TransactionClient, businessId: number, plan: KredixPlan, v: VentaParaKredix): Promise<number> {
  const kredixUsd = r2(v.payments.filter(p => plan.kredixMethodIds.has(p.payment_method_id)).reduce((a, p) => a + p.amount_usd, 0))
  if (plan.usaCredito && (kredixUsd <= 0 || kredixUsd > v.totalUsd + 0.01)) {
    throw new KredixCobroError(422, 'El monto a Crédito Kredix no puede superar el total de la venta.', 'kredix_monto')
  }
  for (const [productId, lista] of Array.from(plan.seriales)) {
    const qty = v.items.filter(i => i.product_id === productId).reduce((a, i) => a + i.quantity, 0)
    if (lista.length > qty) throw new KredixCobroError(422, 'Hay más seriales que unidades en el ticket.', 'kredix_seriales')
  }

  const restantes = new Map(Array.from(plan.seriales, ([k, l]) => [k, [...l]]))
  const productos = v.items.map(i => {
    const lleva = plan.serialProductIds.has(i.product_id)
    const n = lleva ? Math.max(0, Math.floor(i.quantity)) : 0
    const disponibles = restantes.get(i.product_id) ?? []
    const seriales = lleva ? disponibles.splice(0, n) : []
    return {
      linea_ap: i.id, descripcion: i.product_name, cantidad: i.quantity,
      precio_unitario_usd: i.quantity > 0 ? r2(i.subtotal_usd / i.quantity) : 0,
      lleva_serial: lleva, seriales,
    }
  })

  // Inicial: lo cobrado en esta caja con los métodos normales (sin el vuelto). El contrato admite UN método: el de mayor monto.
  const otros = v.payments.filter(p => !plan.kredixMethodIds.has(p.payment_method_id))
  const inicialUsd = plan.usaCredito ? r2(Math.max(0, v.totalUsd - kredixUsd)) : 0
  let inicial: { monto_usd: number; metodo: string } | undefined
  if (inicialUsd > 0 && otros.length > 0) {
    const mayor = [...otros].sort((a, b) => b.amount_usd - a.amount_usd)[0]
    const pm = await tx.paymentMethod.findFirst({ where: { id: mayor.payment_method_id, business_id: businessId }, select: { id: true, type: true } })
    if (pm) inicial = { monto_usd: inicialUsd, metodo: metodoKredix(plan.settings, pm) }
  }

  const payload = {
    referencia_externa: referenciaVenta(businessId, v.saleId),
    tipo: plan.usaCredito ? 'credito' : 'contado',
    fecha: v.fecha ?? businessDateKey(),
    ticket: v.ticket,
    cajero: v.cajero,
    modalidad_precio: plan.credito?.modalidad ?? plan.settings.modalidad,
    tasa_cambio: v.rate,
    productos,
    ...(plan.usaCredito && plan.credito
      ? { ...(inicial ? { inicial } : {}), plazo_meses: plan.credito.plazo_meses, frecuencia_pago: plan.credito.frecuencia_pago }
      : {}),
  }

  await tx.sale.updateMany({
    where: { id: v.saleId, business_id: businessId },
    data: { client_id: plan.client.id, client_name: plan.client.name, ...(plan.client.cedula ? { client_cedula: plan.client.cedula } : {}) },
  })
  const envio = await tx.kredixEnvio.create({
    data: {
      business_id: businessId, sale_id: v.saleId, tipo: 'venta', referencia_externa: payload.referencia_externa,
      client_id: plan.client.id, payload, estado: 'pendiente', proximo_intento: new Date(),
    },
    select: { id: true },
  })
  return envio.id
}

/**
 * Evento de devolución/anulación (dentro de su transacción). Solo si la venta tiene envío a Kredix; si no, null.
 * Kredix no mueve dinero solo: lo deja en «Pendientes de ActivoPOS» para que un admin lo aplique.
 */
export async function encolarEventoKredixTx(
  tx: Prisma.TransactionClient, businessId: number,
  e: { saleId: number; eventoId: string; tipo: 'devolucion' | 'anulacion'; lineas: { linea_ap: number; cantidad: number }[]; motivo: string; cajero: string },
): Promise<number | null> {
  const venta = await tx.kredixEnvio.findFirst({ where: { business_id: businessId, sale_id: e.saleId, tipo: 'venta' }, select: { referencia_externa: true, client_id: true } })
  if (!venta) return null
  const envio = await tx.kredixEnvio.create({
    data: {
      business_id: businessId, sale_id: e.saleId, tipo: 'evento', referencia_externa: e.eventoId, venta_referencia: venta.referencia_externa,
      client_id: venta.client_id, estado: 'pendiente', proximo_intento: new Date(),
      payload: { evento_id: e.eventoId, tipo: e.tipo, lineas: e.lineas, motivo: e.motivo.slice(0, 500), cajero: e.cajero },
    },
    select: { id: true },
  })
  return envio.id
}

/** Mensaje al cajero tras una devolución/anulación de una venta enviada a Kredix. */
export const KREDIX_AVISO_EVENTO = 'Kredix lo recibirá como pendiente: un admin lo aplica allá.'
