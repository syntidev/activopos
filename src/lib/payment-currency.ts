/**
 * Moneda del método de pago — fuente única (autorizado por Carlos, 2026-12-15).
 *
 * PaymentMethod.currency ('VES' | 'USD') la fija el dueño en Configuración › Métodos de pago. El tipo (PmType) NO dice la
 * moneda: "Efectivo USD" y "Efectivo Bs" son ambos `cash`. Nunca inferirla del tipo ni del nombre: se lee de aquí.
 * Sin dependencias de servidor: la usan el CobroModal (cliente) y las APIs.
 */

export type MonedaMetodo = 'VES' | 'USD'

export const MONEDAS_METODO: readonly MonedaMetodo[] = ['VES', 'USD']

/** true si el método se recibe en dólares. Ausente/desconocido = Bs (el default de la columna). */
export function esMetodoUsd(method: { currency?: string | null }): boolean {
  return method.currency === 'USD'
}

/** Símbolo corto para el campo del monto: "$" o "Bs.". */
export function simboloMoneda(method: { currency?: string | null }): '$' | 'Bs.' {
  return esMetodoUsd(method) ? '$' : 'Bs.'
}
