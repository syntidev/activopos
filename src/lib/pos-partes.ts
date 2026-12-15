/**
 * "Partes iguales" del Modo Caja: una sola venta, cobrada en N pagos iguales (2–10).
 * Cada parte se redondea hacia abajo al céntimo; la ÚLTIMA absorbe el redondeo, así la suma es exactamente el total
 * (en $ y en Bs por separado: el servidor exige que los Bs pagados cubran el total en Bs).
 */
export const PARTES_MIN = 2
export const PARTES_MAX = 10

export interface Parte { usd: number; bs: number }

const cents = (n: number): number => Math.round(n * 100)

export function repartirPartes(totalUsd: number, totalBs: number, n: number): Parte[] {
  const partes = Math.min(PARTES_MAX, Math.max(PARTES_MIN, Math.trunc(n)))
  const tUsd = cents(totalUsd)
  const tBs = cents(totalBs)
  const baseUsd = Math.floor(tUsd / partes)
  const baseBs = Math.floor(tBs / partes)
  return Array.from({ length: partes }, (_, i) => {
    const ultima = i === partes - 1
    return {
      usd: (ultima ? tUsd - baseUsd * (partes - 1) : baseUsd) / 100,
      bs:  (ultima ? tBs - baseBs * (partes - 1) : baseBs) / 100,
    }
  })
}
