import type { KdsItemDTO, KdsTicketDTO } from '@/types/restaurante'

/**
 * Voz de la cocina (Lote 3). Todo con window.speechSynthesis: sin servicios externos.
 * Nombre hablado del producto: el negocio no tiene un campo de nombre corto, se usa el nombre del producto (con su presentación).
 */

const UNITS = ['cero', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte'] as const
/** Preferencia de voz: Venezuela, Estados Unidos, España; luego cualquier es-*. */
const LANG_ORDER = ['es-ve', 'es-us', 'es-es'] as const
const FALLBACK_LANG = 'es-VE'

type Spoken = Pick<KdsItemDTO, 'quantity' | 'product_name' | 'modifiers' | 'note'>

/** "dos", "una" (si el plato es femenino: termina en "a"), "un"; de 21 en adelante, el número tal cual. */
export function spokenQuantity(quantity: number, productName: string): string {
  const n = Math.round(quantity)
  if (n !== quantity || n < 1 || n > 20) return String(quantity).replace('.', ',')
  if (n !== 1) return UNITS[n]
  const first = productName.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  return first.endsWith('a') ? 'una' : 'un'
}

/** Una línea hablada: "dos hamburguesas clásicas sin cebolla". */
export function spokenItem(item: Spoken): string {
  const extras = [...item.modifiers.map(m => m.option), ...(item.note ? [item.note] : [])].filter(x => x.trim() !== '')
  return [spokenQuantity(item.quantity, item.product_name), item.product_name.replace(/\s*·\s*/g, ' '), ...extras].join(' ').toLowerCase()
}

/** "Mesa 5. Dos hamburguesas clásicas, una sin cebolla." Los ítems anulados no se dicen. */
export function spokenTicket(ticket: Pick<KdsTicketDTO, 'table_label' | 'order_number'>, items: ReadonlyArray<Spoken & Pick<KdsItemDTO, 'status'>>): string {
  const body = items.filter(i => i.status !== 'void').map(spokenItem).join(', ')
  const head = ticket.table_label ? `Mesa ${ticket.table_label}` : `Pedido ${ticket.order_number}`
  return `${head}. ${body.charAt(0).toUpperCase()}${body.slice(1)}.`
}

/** La mejor voz en español del equipo, o null si no tiene ninguna. */
export function pickSpanishVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const lang = (v: SpeechSynthesisVoice): string => v.lang.toLowerCase().replace('_', '-')
  const es = voices.filter(v => lang(v).startsWith('es'))
  for (const want of LANG_ORDER) {
    const hit = es.find(v => lang(v) === want)
    if (hit) return hit
  }
  return es[0] ?? null
}

export const voiceSupported = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'

/**
 * Dice el texto. speechSynthesis ya encola: los anuncios salen en orden y no se pisan.
 * Devuelve false si el equipo no tiene voz (el tablero lo avisa en pantalla).
 */
export function speak(text: string, voice: SpeechSynthesisVoice | null): boolean {
  if (!voiceSupported()) return false
  const u = new SpeechSynthesisUtterance(text)
  u.lang = voice?.lang ?? FALLBACK_LANG
  if (voice) u.voice = voice
  u.rate = 0.95
  window.speechSynthesis.speak(u)
  return true
}
