import type { KdsItemDTO, KdsTicketDTO, StationDTO } from '@/types/restaurante'

/** Tipos y cuentas puras de la comanda, compartidas por la comanda de texto y la visual (Lote 3). */

export type Column = 'nuevas' | 'prep' | 'atrasadas' | 'listas'
export type Action = 'iniciar' | 'listo' | 'deshacer' | 'visto' | 'entregado'

export const liveItems = (t: KdsTicketDTO): KdsItemDTO[] => t.items.filter(i => i.status !== 'void')

export function elapsedMs(t: KdsTicketDTO, now: number): number { return Math.max(0, now - new Date(t.sent_at).getTime()) }

/** Comanda lista: el tiempo que tardó (envío → listo), fijo. Sin ready_at registrado, cae al reloj corrido. */
export function shownMs(t: KdsTicketDTO, column: Column, now: number): number {
  if (column === 'listas' && t.ready_at) return Math.max(0, new Date(t.ready_at).getTime() - new Date(t.sent_at).getTime())
  return elapsedMs(t, now)
}

export function clock(ms: number): string {
  const total = Math.floor(ms / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export function columnOf(t: KdsTicketDTO, station: StationDTO | undefined, now: number): Column {
  const items = liveItems(t)
  if (items.length > 0 && items.every(i => i.status === 'ready')) return 'listas'
  if (station && elapsedMs(t, now) >= station.critical_min * 60_000) return 'atrasadas'
  return items.some(i => i.status === 'preparing') ? 'prep' : 'nuevas'
}

/** Props que comparten la comanda de texto y la visual. */
export interface TicketProps {
  ticket: KdsTicketDTO
  column: Column
  station: StationDTO | undefined
  now: number
  queued: boolean
  /** Despacho (caja): muestra "Entregado" en las comandas listas. */
  dispatch: boolean
  /** El punto de este tablero habla: muestra "Repetir". */
  canRepeat: boolean
  onAct: (item: KdsItemDTO, action: Action) => void
  onFire: (orderId: number, course: number) => void
  /** "Listo" de un solo toque: empieza y termina lo que falte de la comanda. */
  onFinish: (ticket: KdsTicketDTO) => void
  onRepeat: (ticket: KdsTicketDTO) => void
}
