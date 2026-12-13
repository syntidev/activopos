import QRCode from 'qrcode'
import { emailShell200k, escapeHtml, K200_TINTA as BRAND_NAVY, K200_TINTA_SUAVE as TEXT_MUTED, K200_VINO, FONT_STACK } from './layout'

/** Resumen ya calculado por el servidor (src/lib/reserva-pedido.ts); aquí solo se dibuja. */
export interface CorreoKit { ticket_number: string; kit_nombre: string; componentes: { nombre: string; talla: string }[]; precio_usd: number }
export interface CorreoExtra { nombre: string; cantidad: number; talla: string | null; subtotal_usd: number | null }
export interface CorreoReserva {
  evento:    string
  cliente:   string
  codigo:    string
  whatsapp:  string | null
  kits:      CorreoKit[]
  extras:    CorreoExtra[]
  total_usd: number
  total_bs:  number | null
}

export interface CorreoListo {
  subject:     string
  html:        string
  text:        string
  attachments: { filename: string; content: Buffer; cid: string; contentType: string }[]
}

export const QR_CID = 'qr-retiro'

export const fmtUsd = (n: number): string => `$${n.toFixed(2)}`
export const fmtBs = (n: number): string => `Bs. ${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`

const td = (t: string, extra = ''): string => `<td style="padding:5px 0; font-family:${FONT_STACK}; font-size:14px; color:${BRAND_NAVY};${extra}">${t}</td>`
const etiqueta = (clave: string): string => clave.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

/** Correo de confirmación: registro(s), pedido completo con tallas, totales USD y Bs, QR del retiro, instrucciones y WhatsApp. */
export async function correoReserva(d: CorreoReserva): Promise<CorreoListo> {
  const registros = d.kits.map(k => k.ticket_number)
  const reg = registros.join(', ')
  const plural = registros.length > 1
  const qr = await QRCode.toBuffer(d.codigo, { margin: 1, width: 240, errorCorrectionLevel: 'M' })

  const bloques = d.kits.map(k =>
    `<p style="margin:16px 0 4px; font-family:${FONT_STACK}; font-size:15px; font-weight:700; color:${BRAND_NAVY};">${escapeHtml(k.kit_nombre)} · Registro ${escapeHtml(k.ticket_number)}</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;">${
      k.componentes.map(c => `<tr>${td(escapeHtml(etiqueta(c.nombre)))}${td(`talla ${escapeHtml(c.talla)}`, ' text-align:right;')}</tr>`).join('')
    }</table>`).join('')
  const extras = d.extras.length
    ? `<p style="margin:16px 0 4px; font-family:${FONT_STACK}; font-size:15px; font-weight:700; color:${BRAND_NAVY};">Prendas extra</p>` +
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;">${
        d.extras.map(e => `<tr>${td(`${escapeHtml(e.nombre)}${e.talla ? ` — talla ${escapeHtml(e.talla)}` : ''} ×${e.cantidad}`)}${td(e.subtotal_usd === null ? 'incluida' : fmtUsd(e.subtotal_usd), ' text-align:right;')}</tr>`).join('')
      }</table>`
    : ''
  const total = `<p style="margin:18px 0 4px; font-family:${FONT_STACK}; font-size:18px; font-weight:700; color:${BRAND_NAVY};">Total ${fmtUsd(d.total_usd)}${d.total_bs === null ? '' : `<br><span style="font-size:15px;">${fmtBs(d.total_bs)}</span>`}</p>`
  const retiro =
    `<p style="margin:22px 0 6px; font-family:${FONT_STACK}; font-size:15px; font-weight:700; color:${BRAND_NAVY};">Tu código de retiro</p>` +
    `<img src="cid:${QR_CID}" alt="QR de retiro ${escapeHtml(d.codigo)}" width="180" height="180" style="display:block; margin:0 0 6px;">` +
    `<p style="margin:0 0 14px; font-family:${FONT_STACK}; font-size:20px; letter-spacing:3px; font-weight:700; color:${BRAND_NAVY};">${escapeHtml(d.codigo)}</p>`
  const instrucciones =
    `<p style="margin:0 0 10px; font-family:${FONT_STACK}; font-size:14px; color:${BRAND_NAVY}; line-height:1.6;">Para retirar: muestra este QR (o dicta el código) y lleva tu cédula. Sin registro no se entrega. El pago se hace al retirar; esto es solo tu apartado.</p>` +
    (d.whatsapp ? `<p style="margin:0 0 10px; font-family:${FONT_STACK}; font-size:13px; color:${TEXT_MUTED};">¿Dudas? Escríbenos por WhatsApp: ${escapeHtml(d.whatsapp)}</p>` : '')

  const html = emailShell200k({
    evento: d.evento,
    previewText: `Tu registro ${reg} quedó confirmado.`,
    bodyHtml:
      `<h1 style="margin:0 0 14px; font-family:${FONT_STACK}; font-size:22px; font-weight:700; color:${K200_VINO};">${escapeHtml(d.evento)}: reserva confirmada</h1>` +
      `<p style="margin:0 0 6px; font-family:${FONT_STACK}; font-size:15px; color:${BRAND_NAVY};">Hola ${escapeHtml(d.cliente)}, tu${plural ? 's números de registro son' : ' número de registro es'} <strong>${escapeHtml(reg)}</strong>.</p>` +
      bloques + extras + total + retiro + instrucciones,
  })
  const lineas = d.kits.map(k => `${k.kit_nombre} · Registro ${k.ticket_number}\n${k.componentes.map(c => `- ${etiqueta(c.nombre)}: talla ${c.talla}`).join('\n')}`).join('\n\n')
  const lineasExtra = d.extras.map(e => `- ${e.nombre}${e.talla ? ` (talla ${e.talla})` : ''} x${e.cantidad}${e.subtotal_usd === null ? ' (incluida)' : ` ${fmtUsd(e.subtotal_usd)}`}`).join('\n')
  const text =
    `${d.evento}: reserva confirmada\n\nHola ${d.cliente}, tu${plural ? 's números de registro son' : ' número de registro es'}: ${reg}\n\n${lineas}\n` +
    (lineasExtra ? `\nPrendas extra:\n${lineasExtra}\n` : '') +
    `\nTotal ${fmtUsd(d.total_usd)}${d.total_bs === null ? '' : ` / ${fmtBs(d.total_bs)}`}\n\nCódigo de retiro: ${d.codigo}\nPara retirar: muestra el QR (o dicta el código) y lleva tu cédula. El pago se hace al retirar.\n` +
    (d.whatsapp ? `WhatsApp: ${d.whatsapp}\n` : '')
  return {
    subject: `${d.evento}: ${plural ? 'registros' : 'registro'} ${reg} confirmado`,
    html, text,
    attachments: [{ filename: 'qr-retiro.png', content: qr, cid: QR_CID, contentType: 'image/png' }],
  }
}
