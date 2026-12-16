import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { readDivisaMethodIds } from './catalog-divisa'
import { checkAndIncrementPinAttempts, clearPinAttempts, verifyPin } from './pin-rate-limit'
import { DESCUENTO_DIVISA_MOTIVO, calcDescuentoDivisa, esMetodoDivisa, readDescuentoDivisa, repartirDescuento } from './descuento-divisa'

/**
 * Descuento por pago en divisa del lado servidor: UNA sola implementación para los dos caminos de cobro.
 *   - POST /api/sales            (POS clásico y Modo Caja: la venta nace pagada)
 *   - PATCH /api/sales/[id]/pay  (Mesas: la venta pendiente que creó la cuenta se paga después)
 * Regla, permisos y bitácora: ver lib/descuento-divisa. Del cliente solo llega el % (y el PIN si supera el sugerido).
 */

export interface DescuentoDivisaPedido { pct: number; auth_pin?: string }

export interface DescuentoDivisaAutorizado {
  pct:             number
  divisaMethodIds: Set<number>
  authBy:          number
  methodNames:     string[]
}

export type AutorizacionDescuentoDivisa =
  | { ok: true; dd: DescuentoDivisaAutorizado }
  | { ok: false; status: number; error: string; code?: string }

/** Valida ajuste encendido, que haya un método divisa entre los pagos y el permiso (sugerido sin PIN; más, con PIN). */
export async function autorizarDescuentoDivisa(
  session: { businessId: number; userId: number; role: string },
  pedido: DescuentoDivisaPedido,
  paymentMethodIds: readonly number[],
): Promise<AutorizacionDescuentoDivisa> {
  const biz = await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true, max_discount_pct: true } })
  const cfg = readDescuentoDivisa(biz?.settings)
  if (!cfg.activo || cfg.pct === null) {
    return { ok: false, status: 422, error: 'El descuento por pago en divisa está apagado en Configuración › Cobro y precios.' }
  }
  const methods = await prisma.paymentMethod.findMany({
    where:  { id: { in: [...paymentMethodIds] }, business_id: session.businessId },
    select: { id: true, type: true, name: true, currency: true },
  })
  const divisaIds = readDivisaMethodIds(biz?.settings)
  const divisa = methods.filter(m => esMetodoDivisa(m, divisaIds))
  if (divisa.length === 0) {
    return { ok: false, status: 422, error: 'El descuento por pago en divisa requiere un método de pago en divisa.' }
  }
  let authBy = session.userId
  // Hasta el sugerido: pre-autorizado para el cajero. Por encima: PIN (admin sin PIN, igual que el descuento con PIN).
  if (pedido.pct > cfg.pct + 1e-9 && session.role === 'cashier') {
    if (!pedido.auth_pin) return { ok: false, status: 403, error: `Más de ${cfg.pct} % requiere PIN de autorización.`, code: 'pin_requerido' }
    const limited = await checkAndIncrementPinAttempts(session.businessId, session.userId)
    if (limited) return { ok: false, status: 429, error: 'Demasiados intentos. Espere 5 minutos.' }
    const authorizer = await verifyPin(session.businessId, pedido.auth_pin)
    if (!authorizer) return { ok: false, status: 401, error: 'PIN incorrecto' }
    const maxPct = biz?.max_discount_pct ?? 0
    if (authorizer.role === 'cashier' && pedido.pct > maxPct) {
      return { ok: false, status: 403, error: `Descuento ${pedido.pct}% supera el máximo permitido (${maxPct}%). Se requiere PIN de administrador.` }
    }
    await clearPinAttempts(session.businessId, session.userId)
    authBy = authorizer.id
  }
  return { ok: true, dd: { pct: pedido.pct, divisaMethodIds: new Set(divisa.map(m => m.id)), authBy, methodNames: divisa.map(m => m.name) } }
}

export interface RegistroDescuentoDivisa {
  pct:             number
  base_usd:        number
  descuento_usd:   number
  total_antes_usd: number
  shares:          number[]
}

/**
 * Aplica el descuento a las líneas: base = total − lo pagado con métodos NO divisa; el monto se reparte en discount_usd de
 * las líneas (COGS intacto). Con cargo, las líneas bajan descuento/(1+cargo%) para que el total baje exactamente el descuento.
 * Sin descuento efectivo (base 0) devuelve las líneas tal cual y registro null.
 */
export function aplicarDescuentoDivisa<L extends { subtotal_usd: number; discount_usd: number; subtotal_bs: number }>(
  lineas: readonly L[], totalUsd: number, cargoPct: number, payments: ReadonlyArray<{ payment_method_id: number; amount_usd: number }>,
  dd: DescuentoDivisaAutorizado, rate: number,
): { lineas: L[]; registro: RegistroDescuentoDivisa | null; totalUsd: number; totalBs: number | null } {
  const noDivisaUsd = payments.filter(p => !dd.divisaMethodIds.has(p.payment_method_id)).reduce((a, p) => a + p.amount_usd, 0)
  const calc = calcDescuentoDivisa(totalUsd, noDivisaUsd, dd.pct)
  if (calc.descuentoUsd <= 0) return { lineas: [...lineas], registro: null, totalUsd, totalBs: null }
  const shares = repartirDescuento(lineas.map(i => i.subtotal_usd), calc.descuentoUsd / (1 + cargoPct / 100))
  const out = lineas.map((i, idx) => {
    const sub = Math.round((i.subtotal_usd - shares[idx]) * 10000) / 10000
    return { ...i, discount_usd: Math.round((i.discount_usd + shares[idx]) * 10000) / 10000, subtotal_usd: sub, subtotal_bs: Math.round(sub * rate * 100) / 100 }
  })
  return {
    lineas:   out,
    registro: { pct: dd.pct, base_usd: calc.baseUsd, descuento_usd: calc.descuentoUsd, total_antes_usd: totalUsd, shares },
    totalUsd: calc.totalUsd,
    totalBs:  Math.round(calc.totalUsd * rate * 100) / 100,
  }
}

/** % efectivo de la venta (sales.discount_pct) que deja el descuento en divisa. */
export const pctEfectivo = (r: RegistroDescuentoDivisa): number => Math.round(r.descuento_usd / r.total_antes_usd * 10000) / 100

/**
 * Bitácora del descuento: quién, %, métodos, monto y cuánto tocó a cada línea (el ticket lo muestra aparte, ver
 * lib/descuento-divisa-venta). `itemIdsEnOrden` = ids de sale_items en el MISMO orden en que se repartieron las partes.
 */
export async function registrarDescuentoDivisa(
  tx: Prisma.TransactionClient,
  args: { businessId: number; userId: number; saleId: number; totalUsd: number; itemIdsEnOrden: readonly number[]; registro: RegistroDescuentoDivisa; dd: DescuentoDivisaAutorizado },
): Promise<void> {
  const { registro, dd } = args
  await tx.activityLog.create({
    data: {
      business_id: args.businessId, user_id: args.userId, action: 'descuento_divisa',
      model_type: 'Sale', model_id: args.saleId, reason: DESCUENTO_DIVISA_MOTIVO,
      new_values: {
        pct: registro.pct, base_usd: registro.base_usd, descuento_usd: registro.descuento_usd,
        total_antes_usd: registro.total_antes_usd, total_usd: args.totalUsd, metodos: dd.methodNames,
        autorizado_por: dd.authBy,
        lineas: args.itemIdsEnOrden.map((id, idx) => ({ sale_item_id: id, usd: registro.shares[idx] ?? 0 })),
      },
    },
  })
}
