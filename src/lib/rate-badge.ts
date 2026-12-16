// Píldora de tasa (encabezado del panel y franja del Modo Caja). Solo informa, nunca bloquea (regla de Carlos, 2026-12-15):
// - Manual vigente: dice "Manual"; si se aparta más de MANUAL_ALERT_PCT de la BCV del día se pinta en ámbar con ambos valores.
// - BCV que no es de hoy (el cron no la trajo): "BCV de ayer · HH:MM" (o "BCV del DD/MM · HH:MM"), sin inventar.
import { BUSINESS_TZ, businessDateKey, shiftDateKey } from './business-day'

export const MANUAL_ALERT_PCT = 2

export interface RateBadgeInput {
  rate:         number | null
  manualActive: boolean
  bcvRate:      number | null
  bcvFetchedAt: string | null
  bcvIsToday:   boolean
}

export interface RateBadge {
  /** Texto corto de la fuente: "BCV", "Manual", "BCV de ayer · 18:05". */
  etiqueta: string
  /** true = manual que se aparta más de MANUAL_ALERT_PCT de la BCV: ámbar con ambos valores. */
  alerta:   boolean
  /** Con alerta: "Manual 919,82 · BCV 939,56". */
  detalle:  string | null
}

export const fmtTasa = (n: number): string => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const horaCaracas = (d: Date): string =>
  d.toLocaleTimeString('es-VE', { timeZone: BUSINESS_TZ, hour: '2-digit', minute: '2-digit', hour12: false })

/** Diferencia porcentual |manual − BCV| / BCV. null si falta alguna. */
export function divergenciaPct(rate: number | null, bcv: number | null): number | null {
  if (!rate || !bcv) return null
  return (Math.abs(rate - bcv) / bcv) * 100
}

export function describeRate(s: RateBadgeInput, now: Date = new Date()): RateBadge {
  if (s.manualActive && s.rate != null) {
    const div = divergenciaPct(s.rate, s.bcvRate)
    const alerta = div != null && div > MANUAL_ALERT_PCT
    return { etiqueta: 'Manual', alerta, detalle: alerta && s.bcvRate ? `Manual ${fmtTasa(s.rate)} · BCV ${fmtTasa(s.bcvRate)}` : null }
  }
  if (!s.bcvIsToday && s.bcvFetchedAt) {
    const d = new Date(s.bcvFetchedAt)
    const ayer = shiftDateKey(businessDateKey(now), -1) === businessDateKey(d)
    const dia = ayer ? 'de ayer' : `del ${businessDateKey(d).slice(8, 10)}/${businessDateKey(d).slice(5, 7)}`
    return { etiqueta: `BCV ${dia} · ${horaCaracas(d)}`, alerta: false, detalle: null }
  }
  return { etiqueta: 'BCV', alerta: false, detalle: null }
}
