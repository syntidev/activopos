/**
 * Descuento por pago en divisa real, en el cobro (regla de Carlos, 2026-12-15 — Café ConBike).
 *
 * Ajuste del dueño: settings.cobro_precios.descuento_divisa = { activo: boolean, pct: number } (0–90). Ausente = apagado.
 * Métodos que cuentan como divisa real: los mismos de settings.catalog_divisa_methods (Configuración › Cobro y precios);
 * si el negocio no marcó ninguno, los métodos cuya moneda es USD (PaymentMethod.currency, lib/payment-currency). No hay otra lista.
 *
 * Regla del cálculo (una sola, la usan el modal y el servidor):
 *   base      = total del ticket − lo pagado con métodos que NO son divisa (en $, tope el total)
 *   descuento = base × pct / 100            (redondeo a centavo)
 *   total     = total del ticket − descuento
 * Un solo método divisa → base = todo el ticket. Pago mixto → el descuento aplica SOLO a la parte pagada en divisa.
 * Contabilidad: el descuento se reparte en discount_usd de las líneas (como el descuento global); COGS intacto; ventas
 * netas vía lib/sales-returns. No cambia precios ni price_mode. Bitácora: ActivityLog action='descuento_divisa'.
 */

import { esMetodoUsd } from './payment-currency'

export const DESCUENTO_DIVISA_MAX_PCT = 90
export const DESCUENTO_DIVISA_MOTIVO = 'Pago en divisa'

// type (no interface): viaja dentro de ActivityLog.old_values (JSON de Prisma).
export type DescuentoDivisaConfig = {
  activo: boolean
  /** % sugerido (pre-autorizado para el cajero, sin PIN). null = sin sugerido. */
  pct:    number | null
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function readDescuentoDivisa(settings: unknown): DescuentoDivisaConfig {
  const cp = isRecord(settings) && isRecord(settings.cobro_precios) ? settings.cobro_precios : null
  const raw = cp && isRecord(cp.descuento_divisa) ? cp.descuento_divisa : null
  if (!raw) return { activo: false, pct: null }
  const pct = typeof raw.pct === 'number' && raw.pct > 0 && raw.pct <= DESCUENTO_DIVISA_MAX_PCT ? raw.pct : null
  return { activo: raw.activo === true && pct !== null, pct }
}

export function esMetodoDivisa(method: { id: number; currency?: string | null }, divisaIds: readonly number[]): boolean {
  // Candado (Carlos, 2026-12-16): un método en Bs (Pago Móvil, transferencia…) NUNCA recibe el descuento, aunque esté marcado
  // en la lista. La lista del dueño solo puede ACOTAR entre los métodos en $.
  if (!esMetodoUsd(method)) return false
  if (divisaIds.length > 0) return divisaIds.includes(method.id)
  return true
}

const round2 = (n: number): number => Math.round(n * 100) / 100

export interface DescuentoDivisaCalc {
  /** Parte del ticket que se paga en divisa (sobre la que aplica el %). */
  baseUsd:      number
  descuentoUsd: number
  /** Total a cobrar con el descuento. */
  totalUsd:     number
}

export function calcDescuentoDivisa(totalUsd: number, noDivisaUsd: number, pct: number): DescuentoDivisaCalc {
  const total = round2(totalUsd)
  const baseUsd = round2(Math.max(0, total - Math.min(Math.max(0, noDivisaUsd), total)))
  const p = Math.max(0, Math.min(DESCUENTO_DIVISA_MAX_PCT, pct))
  const descuentoUsd = round2(baseUsd * p / 100)
  return { baseUsd, descuentoUsd, totalUsd: round2(total - descuentoUsd) }
}

/**
 * Reparte `descuentoItemsUsd` entre las líneas en proporción a su neto (la última absorbe el redondeo). Devuelve el monto
 * por línea, en el mismo orden. Con cargo de servicio, el descuento de líneas es descuento / (1 + cargo%) para que el
 * total final baje exactamente el descuento.
 */
export function repartirDescuento(lineasNetoUsd: readonly number[], descuentoItemsUsd: number): number[] {
  const base = lineasNetoUsd.reduce((a, n) => a + n, 0)
  if (base <= 0 || descuentoItemsUsd <= 0) return lineasNetoUsd.map(() => 0)
  const round4 = (n: number): number => Math.round(n * 10000) / 10000
  let acumulado = 0
  return lineasNetoUsd.map((n, i) => {
    if (i === lineasNetoUsd.length - 1) return round4(Math.min(n, descuentoItemsUsd - acumulado))
    const share = round4(Math.min(n, descuentoItemsUsd * (n / base)))
    acumulado += share
    return share
  })
}

/**
 * Línea informativa de la cuenta que se entrega ANTES de cobrar (impresa en Modo Caja, en pantalla en Mesas):
 * "Pagando en divisa: $22.50 (−50 %)". Solo informa el precio si paga todo en divisa; no cambia el total oficial
 * (el descuento real se decide y se registra en el cobro). null si el ajuste está apagado o no hay total.
 */
export function lineaPagandoEnDivisa(totalUsd: number, pct: number | null | undefined): { texto: string; total_usd: number } | null {
  if (!pct || pct <= 0 || totalUsd <= 0) return null
  const { totalUsd: enDivisa } = calcDescuentoDivisa(totalUsd, 0, pct)
  return { texto: `Pagando en divisa: $${enDivisa.toFixed(2)} (−${pct} %)`, total_usd: enDivisa }
}
