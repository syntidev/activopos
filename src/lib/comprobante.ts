// Comprobante de venta: acciones compartidas por Pedidos→Cobrar y por el
// Historial (imprimir, WhatsApp, imagen). Solo cliente (usa fetch/canvas).

import { PIE_ACTIVOPOS } from '@/lib/print-settings'
import { fechaCorta, textoFinanciado } from '@/lib/kredix/plan'
import { printSaleThermal } from '@/lib/thermal-print'
import { buildWhatsAppMessage, isValidWaPhone, whatsappUrl } from '@/lib/whatsapp-message'
import type { ThermalTicketData } from '@/types/thermal'
import QRCode from 'qrcode'

export type ComprobanteTicket = ThermalTicketData

export async function fetchComprobante(saleId: number): Promise<ComprobanteTicket> {
  const res = await fetch(`/api/sales/${saleId}/ticket-data`, { cache: 'no-store', credentials: 'same-origin' })
  if (!res.ok) throw new Error(`No se pudo leer el comprobante (HTTP ${res.status}).`)
  const body = await res.json() as { ok: boolean; ticket: ThermalTicketData }
  return body.ticket
}

export interface PrintOutcome {
  ok:      boolean
  message: string
}

/**
 * Imprime por el mismo camino que el POS: QZ Tray si el equipo lo tiene activo
 * en Configuración → Impresión. Regla `sent`: el ticket HTML del navegador solo
 * se abre si NADA llegó a la impresora (si no, saldría impreso dos veces).
 */
export async function printComprobante(saleId: number, opts: { reimpresion?: boolean } = {}): Promise<PrintOutcome> {
  const htmlUrl = `/api/sales/${saleId}/ticket`
  const r = await printSaleThermal(saleId, { reimpresion: opts.reimpresion })

  if (r.state === 'printed') return { ok: true, message: `Impreso en ${r.printer}.` }
  if (r.state === 'skipped') {
    window.open(htmlUrl, '_blank')
    return { ok: true, message: 'Comprobante abierto para imprimir desde el navegador.' }
  }
  if (r.sent) return { ok: false, message: `${r.message} Revisa la impresora antes de reimprimir.` }
  window.open(htmlUrl, '_blank')
  return { ok: false, message: `${r.message} Se abrió el comprobante para imprimirlo desde el navegador.` }
}

export function comprobanteMessage(t: ComprobanteTicket): string {
  return buildWhatsAppMessage({
    kind:          'comprobante',
    audience:      'client',
    businessName:  t.business.name,
    orderNumber:   t.sale.ticket_number,
    clientName:    t.sale.client_name,
    lines:         t.sale.items.map(i => ({
      name: i.name, qty: i.quantity, subtotalUsd: i.subtotal_usd, variantLabel: i.variant_label,
    })),
    totalUsd:      t.sale.total_usd,
    rate:          t.sale.rate,
    paymentMethod: t.sale.payments.map(p => p.method).join(', ') || null,
  })
}

/** Motivo por el que WhatsApp no puede abrirse, o null si sí. */
export function whatsappBlockedReason(t: ComprobanteTicket): string | null {
  if (!t.sale.client_phone) return 'La venta no tiene teléfono de cliente.'
  if (!isValidWaPhone(t.sale.client_phone)) return 'El teléfono del cliente no es válido para WhatsApp.'
  return null
}

export function comprobanteWhatsappUrl(t: ComprobanteTicket): string | null {
  return whatsappUrl(t.sale.client_phone, comprobanteMessage(t))
}

/* ── Imagen (canvas nativo, sin dependencias) ── */

const IMG_W    = 640
const PAD      = 32
const LINE     = 30
const FONT     = '"Inter", "Segoe UI", Arial, sans-serif'
// Papel de comprobante: blanco/negro fijos, no dependen del tema del dashboard.
const INK      = 'black'
const MUTED    = 'dimgray'
const PAPER    = 'white'

function bs(n: number): string {
  const [i, d] = (Math.round(n * 100) / 100).toFixed(2).split('.')
  return `Bs. ${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${d}`
}

/** QR de opinión del cliente al pie (Configuración › Opinión del cliente). */
const QR_OPINION = 168
const TEXTO_OPINION = '¿Cómo te atendimos? Escanea y opina'

async function qrOpinion(path: string | null | undefined): Promise<HTMLCanvasElement | null> {
  if (!path) return null
  try {
    const c = document.createElement('canvas')
    await QRCode.toCanvas(c, `${window.location.origin}${path}`, { width: QR_OPINION, margin: 1, errorCorrectionLevel: 'M' })
    return c
  } catch { return null }
}

const LOGO_MAX_W = 240
const LOGO_MAX_H = 96

/** Logo del negocio (ruta /uploads/ del mismo origen, ya validada en ticket-data). Si no carga, el comprobante sale sin él. */
function cargarLogo(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null)
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/** Dibuja el comprobante en un canvas y lo devuelve como PNG. Marca del NEGOCIO: su logo arriba y su sitio al pie. */
export async function renderComprobanteImage(t: ComprobanteTicket): Promise<Blob> {
  const [logo, qr] = await Promise.all([cargarLogo(t.business.logo_url), qrOpinion(t.sale.opinion_path)])
  const s = t.sale
  const rows: { left: string; right?: string; bold?: boolean; muted?: boolean; gap?: number }[] = [
    { left: t.business.name, bold: true },
    { left: 'Comprobante de venta', muted: true },
    { left: `N° ${s.ticket_number}`, bold: true },
  ]
  if (s.sold_at) rows.push({ left: new Date(s.sold_at).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }), muted: true })
  if (s.cashier_name) rows.push({ left: `Atendió: ${s.cashier_name}`, muted: true })
  if (s.client_name) rows.push({ left: `Cliente: ${s.client_name}`, muted: true })
  if (s.table) rows.push({ left: `Mesa ${s.table.label}${s.table.waiter_name ? ` · Mesonero ${s.table.waiter_name}` : ''}`, muted: true })
  rows.push({ left: '', gap: 8 })
  // Cada valor en $ y Bs (regla de moneda dual): la línea en $ y debajo su Bs, a la misma tasa de la venta.
  let subtotalUsd = 0
  for (const i of s.items) {
    const label = `${i.quantity} × ${i.name}${i.variant_label ? ` (${i.variant_label})` : ''}`
    rows.push({ left: label, right: `$${i.subtotal_usd.toFixed(2)}` })
    rows.push({ left: i.quantity !== 1 ? `$${i.price_per_unit_usd.toFixed(2)} c/u` : '', right: bs(i.subtotal_bs), muted: true })
    if (i.discount_usd > 0) rows.push({ left: '   Descuento', right: `−$${i.discount_usd.toFixed(2)}`, muted: true })
    if (i.kredix_serial) rows.push({ left: `   ${i.kredix_serial}`, muted: true })
    subtotalUsd += i.subtotal_usd
  }
  rows.push({ left: '', gap: 8 })
  const dd = s.descuento_divisa && s.descuento_divisa.usd > 0 ? s.descuento_divisa : null
  // Si el total difiere de la suma de líneas (descuento en divisa u otro ajuste), se muestra el subtotal y la diferencia explicada.
  if (dd || Math.abs(subtotalUsd - s.total_usd) > 0.005) {
    rows.push({ left: 'Subtotal', right: `$${subtotalUsd.toFixed(2)}` })
    if (dd) {
      rows.push({ left: `Descuento pago en divisa (−${dd.pct} %)`, right: `−$${dd.usd.toFixed(2)}` })
    } else {
      const diff = s.total_usd - subtotalUsd
      rows.push({ left: diff < 0 ? 'Descuento' : 'Cargo', right: `${diff < 0 ? '−' : '+'}$${Math.abs(diff).toFixed(2)}` })
    }
  }
  rows.push({ left: 'Total', right: `$${s.total_usd.toFixed(2)}`, bold: true })
  rows.push({ left: `Tasa BCV ${s.rate.toFixed(2)}`, right: bs(s.total_bs), muted: true })
  for (const p of s.payments) {
    rows.push({ left: `Pagó con ${p.method}`, right: `$${p.amount_usd.toFixed(2)}`, muted: true })
    if (p.kredix) rows.push({ left: textoFinanciado(s.kredix_plan?.numero_cuotas), muted: true })
  }
  // Plan de cuotas de Kredix (adenda v1.2): cada cuota con su fecha, en $ y Bs.
  if (s.kredix_plan) {
    rows.push({ left: textoFinanciado(s.kredix_plan.numero_cuotas), bold: true, gap: 4 })
    for (const c of s.kredix_plan.cuotas ?? []) {
      rows.push({ left: `Cuota ${c.numero} · ${fechaCorta(c.vence)}`, right: `$${c.monto_usd.toFixed(2)}`, muted: true })
      rows.push({ left: '', right: bs(c.monto_usd * s.rate), muted: true })
    }
  }
  if (s.tips && s.tips.length > 0) {
    const usd = s.tips.reduce((a, t) => a + t.amount_usd, 0)
    const tbs = s.tips.reduce((a, t) => a + t.amount_bs, 0)
    rows.push({ left: 'Propina (aparte del total)', right: `${usd.toFixed(2)}`, bold: true })
    rows.push({ left: '', right: bs(tbs), muted: true })
  }
  if (t.business.footer) rows.push({ left: t.business.footer, muted: true })
  if (t.business.site) rows.push({ left: t.business.site, muted: true, gap: 4 })
  if (t.business.instagram) rows.push({ left: `Instagram: ${t.business.instagram}`, muted: true })
  rows.push({ left: PIE_ACTIVOPOS, muted: true })

  const escala = logo ? Math.min(1, LOGO_MAX_W / logo.naturalWidth, LOGO_MAX_H / logo.naturalHeight) : 0
  const logoW = logo ? Math.round(logo.naturalWidth * escala) : 0
  const logoH = logo ? Math.round(logo.naturalHeight * escala) : 0
  const logoBloque = logo ? logoH + 12 : 0

  const qrBloque = qr ? LINE + 8 + QR_OPINION + 8 : 0
  const height = PAD * 2 + logoBloque + rows.reduce((a, r) => a + LINE + (r.gap ?? 0), 0) + qrBloque
  const canvas = document.createElement('canvas')
  canvas.width = IMG_W
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('El navegador no permite generar la imagen.')

  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, IMG_W, height)
  let y = PAD
  if (logo) {
    ctx.drawImage(logo, Math.round((IMG_W - logoW) / 2), y, logoW, logoH)
    y += logoBloque
  }
  for (const r of rows) {
    y += LINE + (r.gap ?? 0)
    ctx.font = `${r.bold ? '700' : '400'} 20px ${FONT}`
    ctx.fillStyle = r.muted ? MUTED : INK
    ctx.textAlign = 'left'
    ctx.fillText(r.left, PAD, y - 8, r.right ? IMG_W - PAD * 2 - 140 : IMG_W - PAD * 2)
    if (r.right) {
      ctx.textAlign = 'right'
      ctx.fillText(r.right, IMG_W - PAD, y - 8)
    }
  }
  if (qr) {
    y += LINE + 8
    ctx.font = `700 20px ${FONT}`
    ctx.fillStyle = INK
    ctx.textAlign = 'center'
    ctx.fillText(TEXTO_OPINION, IMG_W / 2, y - 8)
    ctx.drawImage(qr, Math.round((IMG_W - QR_OPINION) / 2), y + 4, QR_OPINION, QR_OPINION)
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo generar la imagen.'))), 'image/png')
  })
}

export const comprobanteFileName = (t: ComprobanteTicket): string => `comprobante-${t.sale.ticket_number}.png`

/**
 * Comparte el PNG con Web Share (en el móvil sale directo a WhatsApp u otra app). Devuelve:
 *   'shared'      → se compartió
 *   'cancelled'   → el usuario cerró la hoja de compartir (no es error)
 *   'unsupported' → el navegador no comparte archivos: el llamador descarga la imagen
 */
export async function shareComprobanteImage(t: ComprobanteTicket, pngListo?: Blob | null): Promise<'shared' | 'cancelled' | 'unsupported'> {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return 'unsupported'
    // Con el PNG ya dibujado, share() sale dentro del mismo toque (Safari exige el gesto del usuario sin esperas largas).
    const blob = pngListo ?? await renderComprobanteImage(t)
    const file = new File([blob], comprobanteFileName(t), { type: 'image/png' })
    if (!navigator.canShare({ files: [file] })) return 'unsupported'
    await navigator.share({ files: [file], title: `Comprobante ${t.sale.ticket_number}`, text: `${t.business.name} · ${t.sale.ticket_number}` })
    return 'shared'
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'
    return 'unsupported'
  }
}

export async function downloadComprobanteImage(t: ComprobanteTicket): Promise<void> {
  const blob = await renderComprobanteImage(t)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = comprobanteFileName(t)
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
