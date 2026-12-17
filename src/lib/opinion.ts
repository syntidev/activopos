// Opinión del cliente (servicio inteligente F3): ajustes, token firmado y reglas puras. Solo servidor (node:crypto).
//
// Token: `<venta base36>.<vence base36>.<origen q|t>.<firma>`; firma = HMAC-SHA256(JWT_SECRET, "opina:" + lo anterior),
// base64url recortada a 22 caracteres (~128 bits). Corto a propósito: cabe en un QR pequeño de térmica de 58 mm.
//   - Por venta: el mismo ticket reimpreso da el mismo QR.
//   - Un solo uso: lo garantiza la base (customer_feedback.sale_id único), no el token.
//   - Caduca a los 7 días de la venta (OPINION_DIAS).
//
// REGLA LEGAL (política de reseñas de Google, verificada 2026-12): el enlace a Google se muestra a TODOS, con cualquier
// calificación, antes o junto a la opinión privada. Nunca premio, descuento ni sorteo; nunca pedir que nombren al mesero;
// nunca cuotas al personal. Nada de este archivo decide mostrar Google según la nota.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { businessHour } from '@/lib/business-day'
import { OPINION_CHIPS, type OpinionChip, type OpinionOrigen, type OpinionSettings, type Turno } from '@/types/opinion'

export const OPINION_DIAS = 7
const DIA_MS = 86_400_000

export const DEFAULT_OPINION: OpinionSettings = { activo: false, qr_ticket: false, google_url: null }

/** Lee settings.opinion con defaults; tolera JSON viejo o malformado. */
export function readOpinionSettings(settings: unknown): OpinionSettings {
  const raw = (settings as Record<string, unknown> | null)?.opinion
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const google = typeof o.google_url === 'string' ? normalizarGoogle(o.google_url) : null
  return {
    activo:     o.activo === true,
    qr_ticket:  o.qr_ticket === true,
    google_url: google,
  }
}

const PLACE_ID = /^[A-Za-z0-9_-]{10,200}$/
const HOSTS_GOOGLE = /(^|\.)(google\.[a-z.]{2,6}|goo\.gl|g\.page)$/i

/**
 * Enlace de reseñas de Google a partir de lo que escribió el dueño: una URL https de Google (g.page, maps.app.goo.gl,
 * search.google.com, google.com/maps…) o un Place ID ("ChIJ…"), que se vuelve el enlace oficial de "escribir reseña".
 * null si no es ninguna de las dos (nunca una URL de otro dominio: el botón no puede llevar a otra parte).
 */
export function normalizarGoogle(entrada: string): string | null {
  const v = entrada.trim()
  if (!v) return null
  if (PLACE_ID.test(v) && !v.includes('.')) return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(v)}`
  try {
    const u = new URL(v)
    if (u.protocol !== 'https:' || !HOSTS_GOOGLE.test(u.hostname) || v.length > 500) return null
    return u.toString()
  } catch {
    return null
  }
}

/* ── Token ─────────────────────────────────────────────────────────── */

function secreto(): string {
  const s = process.env.JWT_SECRET
  if (!s) throw new Error('[ActivoPOS] JWT_SECRET es obligatorio para firmar opiniones')
  return s
}

function firma(cuerpo: string): string {
  return createHmac('sha256', secreto()).update(`opina:${cuerpo}`).digest('base64url').slice(0, 22)
}

/** Vence a los 7 días de la venta (o de ahora, si la venta no tiene fecha de cobro). */
export function venceOpinion(soldAt: Date | null): Date {
  return new Date((soldAt ?? new Date()).getTime() + OPINION_DIAS * DIA_MS)
}

export function firmarOpinion(saleId: number, vence: Date, origen: OpinionOrigen): string {
  const cuerpo = `${saleId.toString(36)}.${Math.floor(vence.getTime() / 1000).toString(36)}.${origen === 'tableta' ? 't' : 'q'}`
  return `${cuerpo}.${firma(cuerpo)}`
}

export type TokenOpinion =
  | { ok: true; saleId: number; origen: OpinionOrigen }
  | { ok: false; motivo: 'invalido' | 'caducado' }

export function verificarOpinion(token: string, ahora: Date = new Date()): TokenOpinion {
  if (typeof token !== 'string' || token.length > 80) return { ok: false, motivo: 'invalido' }
  const partes = token.split('.')
  if (partes.length !== 4) return { ok: false, motivo: 'invalido' }
  const [sid, exp, o, sig] = partes
  if (!/^[0-9a-z]{1,10}$/.test(sid) || !/^[0-9a-z]{1,10}$/.test(exp) || (o !== 'q' && o !== 't')) return { ok: false, motivo: 'invalido' }
  const esperada = Buffer.from(firma(`${sid}.${exp}.${o}`))
  const recibida = Buffer.from(sig)
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return { ok: false, motivo: 'invalido' }
  if (parseInt(exp, 36) * 1000 < ahora.getTime()) return { ok: false, motivo: 'caducado' }
  const saleId = parseInt(sid, 36)
  if (!Number.isSafeInteger(saleId) || saleId <= 0) return { ok: false, motivo: 'invalido' }
  return { ok: true, saleId, origen: o === 't' ? 'tableta' : 'qr' }
}

/** Ruta pública relativa (el QR la completa con el origen del panel). */
export const rutaOpinion = (token: string): string => `/opina/${token}`

/**
 * Ruta del QR de opinión para el pie de un ticket o comprobante, o null si no corresponde: ajuste apagado, venta no
 * cobrada (cotización, pendiente, crédito sin pagar), ya opinó o ya venció. Misma regla para térmica, HTML e imagen.
 */
export function rutaOpinionTicket(
  settings: OpinionSettings,
  sale: { id: number; status: string; sold_at: Date | null },
  yaOpino: boolean,
  ahora: Date = new Date(),
): string | null {
  if (!settings.activo || !settings.qr_ticket || yaOpino) return null
  if (sale.status !== 'paid' && sale.status !== 'partial_return') return null
  const vence = venceOpinion(sale.sold_at)
  if (vence.getTime() < ahora.getTime()) return null
  return rutaOpinion(firmarOpinion(sale.id, vence, 'qr'))
}

/* ── Reglas de lectura ─────────────────────────────────────────────── */

/** Turno por la hora del negocio: mañana < 12, tarde < 18, noche desde las 18. */
export function turnoDe(at: Date): Turno {
  const h = businessHour(at)
  return h < 12 ? 'manana' : h < 18 ? 'tarde' : 'noche'
}

export function chipsValidos(v: unknown): OpinionChip[] {
  if (!Array.isArray(v)) return []
  return OPINION_CHIPS.filter(c => v.includes(c))
}

/** Opinión baja = 1 o 2: dispara la alerta al dueño en Notificaciones. */
export const esOpinionBaja = (rating: number): boolean => rating <= 2
