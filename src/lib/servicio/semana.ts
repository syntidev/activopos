import { businessDateKey, shiftDateKey } from '@/lib/business-day'

/**
 * Semanas del estímulo al equipo (F4): de lunes a domingo, en hora del negocio (America/Caracas). Sin dependencias de
 * servidor: sirve también en el cliente.
 */

const DIA = /^\d{4}-\d{2}-\d{2}$/
export const esDia = (s: string | null | undefined): s is string => !!s && DIA.test(s)

/** Lunes ('YYYY-MM-DD') de la semana del día dado. */
export function lunesDe(key: string): string {
  const d = new Date(`${key}T00:00:00Z`).getUTCDay() // 0 = domingo
  return shiftDateKey(key, -((d + 6) % 7))
}

/** Lunes de la última semana CERRADA (la anterior a la de hoy). */
export function lunesSemanaPasada(hoy: string = businessDateKey()): string {
  return shiftDateKey(lunesDe(hoy), -7)
}

/** Días (inclusivos) de la semana que empieza en `lunes`. */
export function diasDeSemana(lunes: string): { desde: string; hasta: string } {
  return { desde: lunes, hasta: shiftDateKey(lunes, 6) }
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** "14 al 20 dic" / "29 dic al 4 ene". */
export function etiquetaSemana(lunes: string): string {
  const { hasta } = diasDeSemana(lunes)
  const [, m1, d1] = lunes.split('-').map(Number)
  const [, m2, d2] = hasta.split('-').map(Number)
  return m1 === m2 ? `${d1} al ${d2} ${MESES[m2 - 1]}` : `${d1} ${MESES[m1 - 1]} al ${d2} ${MESES[m2 - 1]}`
}
