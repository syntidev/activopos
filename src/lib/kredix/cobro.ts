import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SessionPayload } from '@/lib/auth'
import { businessDateKey } from '@/lib/business-day'
import { kredixActivo } from './acceso'
import { metodoKredix, puedeVenderCredito, referenciaVenta } from './config'
import { reglasCredito, tramoPara } from './clientes'
import { KREDIX_CUOTAS_MAX, KREDIX_FRECUENCIAS, KREDIX_MODALIDADES, type KredixFrecuencia, type KredixModalidad, type KredixPlanCobro, type KredixReglas, type KredixSettings } from '@/types/kredix'

/**
 * Cobro con el puente Kredix (POST /api/sales status=paid, PATCH /api/sales/[id]/pay, POST /api/orders/[id]/cobrar).
 *  - «Crédito Kredix»: método de sistema (PaymentMethod.is_kredix, type=other). La venta queda PAGADA (stock descuenta, ingreso a la
 *    fecha); la parte Kredix no es efectivo (no mueve el efectivo esperado) ni crédito pendiente de ActivoPOS. Patrón de la
 *    financiadora (Cashea) sin su flujo de rechazo: la cobranza vive solo en Kredix.
 *  - Seriales (contrato v1.1): la casilla «Lleva serial (garantía)» es POR LÍNEA. Nace tildada si el producto la lleva por defecto
 *    (Product.lleva_serial), se puede destildar (Garmin usado) o tildar en cualquier línea. Tildada → cantidad entera y un serial por
 *    unidad (vacío = pendiente en Kredix). Tildar enseña al producto (lleva_serial=true); destildar NO lo desmarca.
 *  - Se envía a Kredix: Crédito Kredix, o alguna línea tildada, o alguna línea de un producto con default (aunque se destilde).
 *    Cliente obligatorio solo con Crédito Kredix o alguna línea tildada. Si solo hay líneas con default destildadas y el cobro no
 *    trae cliente, no se envía (Kredix exige cliente_id): queda declarado en el reporte del fix.
 *  - «Financiar con plan» (adenda v1.2): `credito.plan = { numero_cuotas, porcentaje_mora }` → Kredix crea la compra FINANCIADA
 *    (cuotas con fecha y mora). Apagado por defecto: sin plan = crédito simple, igual que v1.1. Solo existe dentro de `credito`
 *    y solo con el método Crédito Kredix (con contado → 422 kredix_plan).
 *  - Nunca bloquea por Kredix caído: aquí solo se valida y se encola (outbox, misma transacción). El envío va fuera.
 */

export const kredixCobroSchema = z.strictObject({
  client_id: z.number().int().positive().optional(),
  credito: z.strictObject({
    plazo_meses: z.number().int().min(1).max(60),
    frecuencia_pago: z.enum(KREDIX_FRECUENCIAS),
    modalidad: z.enum(KREDIX_MODALIDADES).optional(),
    // Mismas reglas que el formulario web de Kredix (numero_cuotas_financiamiento 1–36, porcentaje_mora 0–100).
    plan: z.strictObject({
      numero_cuotas: z.number().int().min(1).max(KREDIX_CUOTAS_MAX),
      porcentaje_mora: z.number().min(0).max(100),
    }).optional(),
  }).optional(),
  lineas: z.array(z.strictObject({
    indice: z.number().int().min(0).max(499),
    product_id: z.number().int().positive(),
    lleva_serial: z.boolean(),
    seriales: z.array(z.string().trim().max(60)).max(500),
  })).max(500).optional(),
}).optional()

export type KredixCobroBody = z.infer<typeof kredixCobroSchema>

export class KredixCobroError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) { super(message) }
}

/** Línea del cobro en el orden de la venta (sale_items por id; en POST /api/sales, el orden de body.items). */
export interface LineaCobro { product_id: number; quantity: number }

/** Lo que el cobro ya validó (antes de la transacción) y el encolado necesita. */
export interface KredixPlan {
  settings: KredixSettings
  usaCredito: boolean
  kredixMethodIds: Set<number>
  client: { id: number; name: string; phone: string | null; cedula: string | null; kredix_cliente_id: number | null }
  credito: { plazo_meses: number; frecuencia_pago: KredixFrecuencia; modalidad: KredixModalidad; plan?: KredixPlanCobro } | null
  /** Por línea (mismo orden que LineaCobro): casilla y seriales tal como los dejó el cajero (en mayúsculas). */
  lineas: { lleva: boolean; seriales: string[] }[]
  /** Productos que se tildaron sin tener el default: aprenden «lleva serial» en la transacción del cobro. */
  aprender: number[]
  /** Reglas de crédito de Kredix (caché 10 min). null si Kredix no respondió nunca: se valida allá al enviar. */
  reglas: KredixReglas | null
}

export const MSG_CANTIDAD_ENTERA = 'Indica la cantidad (unidades enteras) para ingresar los seriales.'

/**
 * Valida el cobro contra el puente. Devuelve null si la venta no va a Kredix.
 * `clienteDefault`: cliente del documento que se cobra (pedido, venta) si el cobro no elige otro.
 * Lanza KredixCobroError con el mensaje para el cajero.
 */
export async function validarCobroKredix(
  session: SessionPayload, paymentMethodIds: number[], lineas: LineaCobro[], input: KredixCobroBody, clienteDefault: number | null = null,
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
  const productIds = Array.from(new Set(lineas.map(l => l.product_id)))
  const conDefault = new Set((productIds.length > 0
    ? await prisma.product.findMany({ where: { id: { in: productIds }, business_id: session.businessId, lleva_serial: true }, select: { id: true } })
    : []).map(p => p.id))

  // Casilla por línea: la que mandó el cajero o, si no vino, el default del producto.
  const porIndice = new Map((input?.lineas ?? []).map(l => [l.indice, l]))
  for (const l of Array.from(porIndice.values())) {
    if (l.indice >= lineas.length || lineas[l.indice].product_id !== l.product_id) {
      throw new KredixCobroError(422, 'El ticket cambió mientras cobrabas: cierra el cobro y vuelve a abrirlo.', 'kredix_lineas')
    }
  }
  const vistos = new Set<string>()
  const planLineas = lineas.map((l, i) => {
    const enviada = porIndice.get(i)
    const lleva = enviada ? enviada.lleva_serial : conDefault.has(l.product_id)
    if (!lleva) return { lleva: false, seriales: [] as string[] }
    if (!Number.isInteger(l.quantity) || l.quantity < 1) throw new KredixCobroError(422, `Una línea con serial se vende por unidades enteras. ${MSG_CANTIDAD_ENTERA}`, 'kredix_seriales')
    const seriales = (enviada?.seriales ?? []).map(s => s.trim().toUpperCase())
    if (seriales.length > l.quantity) throw new KredixCobroError(422, 'Hay más seriales que unidades en una línea.', 'kredix_seriales')
    for (const s of seriales) {
      if (!s) continue
      if (vistos.has(s)) throw new KredixCobroError(422, `El serial ${s} está repetido en este cobro.`, 'kredix_seriales')
      vistos.add(s)
    }
    return { lleva: true, seriales }
  })

  const usaCredito = metodosKredix.length > 0
  // El plan de cuotas es del Crédito Kredix: con una venta de contado no existe (Kredix respondería 422 plan_invalido).
  if (input?.credito?.plan && !usaCredito) {
    throw new KredixCobroError(422, 'El plan de cuotas solo aplica a Crédito Kredix.', 'kredix_plan')
  }
  const hayTildada = planLineas.some(l => l.lleva)
  const hayDefault = lineas.some(l => conDefault.has(l.product_id))
  if (!usaCredito && !hayTildada && !hayDefault) return null

  if (usaCredito && !puedeVenderCredito(session.role, settings)) {
    throw new KredixCobroError(403, 'No tienes permiso para vender a Crédito Kredix. Pídeselo al administrador.', 'kredix_sin_permiso')
  }
  const clientId = input?.client_id ?? clienteDefault
  const requiereCliente = usaCredito || hayTildada
  if (!clientId) {
    if (!requiereCliente) return null // solo líneas con default destildadas y sin cliente: Kredix exige cliente_id, no se envía
    throw new KredixCobroError(422, usaCredito
      ? 'Crédito Kredix: elige el cliente de Kredix, la frecuencia y el plazo.'
      : 'Este ticket lleva una línea con serial: elige el cliente de Kredix (la garantía va a su nombre).', 'kredix_cliente')
  }
  if (usaCredito && !input?.credito) throw new KredixCobroError(422, 'Crédito Kredix: indica la frecuencia y el plazo.', 'kredix_terminos')

  const client = await prisma.client.findFirst({
    where: { id: clientId, business_id: session.businessId },
    select: { id: true, name: true, phone: true, cedula: true, kredix_cliente_id: true },
  })
  if (!client) {
    if (!requiereCliente) return null
    throw new KredixCobroError(422, 'Cliente no encontrado.', 'kredix_cliente')
  }
  // Sin vínculo solo se acepta un cliente con cédula o teléfono: el envío lo resuelve/crea en Kredix al reintentar.
  if (client.kredix_cliente_id === null && !client.cedula?.trim() && !client.phone?.trim()) {
    if (!requiereCliente) return null
    throw new KredixCobroError(422, 'El cliente necesita cédula o teléfono para registrarlo en Kredix.', 'kredix_cliente')
  }

  const reglas = usaCredito ? await reglasCredito(session.businessId).then(r => r.conectado || r.reglas.plazos_por_monto.length > 0 ? r.reglas : null) : null
  const plan = usaCredito ? input?.credito?.plan : undefined
  const tope = reglas?.plan.cuotas_max ?? KREDIX_CUOTAS_MAX
  if (plan && plan.numero_cuotas > tope) {
    throw new KredixCobroError(422, `Kredix permite hasta ${tope} cuotas.`, 'kredix_plan')
  }

  return {
    settings, usaCredito,
    kredixMethodIds: new Set(metodosKredix.map(m => m.id)),
    client,
    credito: usaCredito && input?.credito ? { ...input.credito, modalidad: input.credito.modalidad ?? settings.modalidad, ...(plan ? { plan } : {}) } : null,
    lineas: planLineas,
    aprender: Array.from(new Set(lineas.filter((l, i) => planLineas[i].lleva && !conDefault.has(l.product_id)).map(l => l.product_id))),
    reglas,
  }
}

const r2 = (x: number): number => Math.round(x * 100) / 100
const r4 = (x: number): number => Math.round(x * 10000) / 10000

/**
 * Reparte el total cobrado entre las líneas (descuento global, descuento por pago en divisa, cargo %) para que
 * Σ cantidad × precio_unitario = totalUsd EXACTO (así la deuda que calcula Kredix = total − inicial = lo financiado).
 * Cada línea en centavos proporcional a su subtotal; el residuo va a la última. Precio unitario con 4 decimales.
 */
export function prorratearLineas(items: { quantity: number; subtotal_usd: number }[], totalUsd: number): { total: number; precio: number }[] {
  const base = items.reduce((a, i) => a + i.subtotal_usd, 0)
  const totalCents = Math.round(totalUsd * 100)
  let acumulado = 0
  return items.map((i, k) => {
    const cents = k === items.length - 1
      ? totalCents - acumulado
      : Math.round(base > 0 ? totalCents * i.subtotal_usd / base : totalCents / items.length)
    acumulado += cents
    const total = cents / 100
    return { total, precio: i.quantity > 0 ? r4(total / i.quantity) : 0 }
  })
}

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
 * Dentro de la transacción que cierra la venta: deja la venta a nombre del cliente de Kredix, enseña «lleva serial» a los productos
 * tildados y crea la fila del outbox. El payload sigue el contrato (POST /ventas) salvo cliente_id, que se resuelve al enviar.
 * `v.items` en el MISMO orden que las LineaCobro validadas (sale_items por id).
 */
export async function encolarVentaKredixTx(tx: Prisma.TransactionClient, businessId: number, plan: KredixPlan, v: VentaParaKredix): Promise<number> {
  const kredixUsd = r2(v.payments.filter(p => plan.kredixMethodIds.has(p.payment_method_id)).reduce((a, p) => a + p.amount_usd, 0))
  if (plan.usaCredito && (kredixUsd <= 0 || kredixUsd > v.totalUsd + 0.01)) {
    throw new KredixCobroError(422, 'El monto a Crédito Kredix no puede superar el total de la venta.', 'kredix_monto')
  }
  if (v.items.length !== plan.lineas.length) {
    throw new KredixCobroError(422, 'El ticket cambió mientras cobrabas: cierra el cobro y vuelve a abrirlo.', 'kredix_lineas')
  }

  const inicialUsd = plan.usaCredito ? r2(Math.max(0, v.totalUsd - kredixUsd)) : 0
  // Reglas de Kredix (plazos_por_monto): el plazo dentro del tramo del monto financiado; con requiere_abono, la inicial es obligatoria.
  if (plan.usaCredito && plan.credito && plan.reglas) {
    const tramo = tramoPara(plan.reglas, kredixUsd)
    if (tramo && (plan.credito.plazo_meses < tramo.plazo_min_meses || plan.credito.plazo_meses > tramo.plazo_max_meses)) {
      throw new KredixCobroError(422, `Para ${kredixUsd.toFixed(2)} USD Kredix permite de ${tramo.plazo_min_meses} a ${tramo.plazo_max_meses} meses.`, 'kredix_plazo')
    }
    if (tramo?.requiere_abono && inicialUsd <= 0) {
      throw new KredixCobroError(422, 'Para este monto Kredix exige una inicial: cobra una parte aquí con otro método (pago mixto).', 'kredix_inicial')
    }
  }

  const precios = prorratearLineas(v.items, v.totalUsd)
  const productos = v.items.map((i, k) => {
    const l = plan.lineas[k]
    return {
      linea_ap: i.id, descripcion: i.product_name, cantidad: i.quantity,
      precio_unitario_usd: precios[k].precio,
      lleva_serial: l.lleva, seriales: l.lleva ? l.seriales : [],
    }
  })

  // Inicial: lo cobrado en esta caja con los métodos normales (sin el vuelto). El contrato admite UN método: el de mayor monto.
  const otros = v.payments.filter(p => !plan.kredixMethodIds.has(p.payment_method_id))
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
      ? {
          ...(inicial ? { inicial } : {}), plazo_meses: plan.credito.plazo_meses, frecuencia_pago: plan.credito.frecuencia_pago,
          // Adenda v1.2: venta financiada. Kredix arma las cuotas desde `fecha` con frecuencia_pago; la inicial puede ser 0.
          ...(plan.credito.plan ? { plan: { numero_cuotas: plan.credito.plan.numero_cuotas, porcentaje_mora: plan.credito.plan.porcentaje_mora } } : {}),
        }
      : {}),
  }

  // Aprendizaje solo al marcar (contrato v1.1): tildar enseña al producto; destildar no lo desmarca.
  if (plan.aprender.length > 0) {
    await tx.product.updateMany({ where: { id: { in: plan.aprender }, business_id: businessId, lleva_serial: false }, data: { lleva_serial: true } })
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
 * Crédito local de ActivoPOS (status credit, CxC propia) con el puente encendido: un producto que lleva serial se financia con
 * Crédito Kredix (si no, el serial quedaría fuera de Kredix). Lanza KredixCobroError 422.
 */
export async function bloquearCreditoLocalConSerial(businessId: number, productIds: number[]): Promise<void> {
  if (productIds.length === 0) return
  const { activo } = await kredixActivo(businessId)
  if (!activo) return
  const n = await prisma.product.count({ where: { id: { in: productIds }, business_id: businessId, lleva_serial: true } })
  if (n > 0) throw new KredixCobroError(422, 'Este producto se financia con Crédito Kredix.', 'kredix_credito_local')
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
