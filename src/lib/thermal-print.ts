// Orquesta la impresión térmica: config del equipo -> datos del servidor ->
// layout ESC/POS -> QZ Tray. Nunca lanza: devuelve un resultado para que el
// llamador decida qué mostrar. Una falla de impresión JAMÁS debe afectar a una
// venta ya cobrada.

import { printBytes } from '@/lib/printing/qz-client'
import { encodeTicket, layoutSaleTicket, layoutShippingLabel, layoutTestTicket, toBase64 } from '@/lib/printing/escpos'
import { loadLogoRaster } from '@/lib/printing/logo-raster'
import { hasAnyThermalEnabled, loadThermalSettings } from '@/lib/thermal-settings'
import type { ShippingLabelInfo } from '@/lib/printing/escpos'
import type { PrintSettings, ThermalCodepage, ThermalPaper, ThermalPrintResult, ThermalTicketData } from '@/types/thermal'

const fail = (message: string, sent = false): ThermalPrintResult => ({ state: 'error', message, sent })

// Ancho imprimible típico en puntos (203 dpi).
const LOGO_WIDTH: Record<ThermalPaper, number> = { '58mm': 384, '80mm': 576 }

/**
 * Imprime el ticket de una venta ya cobrada. `skipped` si la impresión térmica
 * está apagada en este equipo (caso normal: no se muestra nada) o si es una
 * impresión automática y el negocio la tiene desactivada.
 */
export async function printSaleThermal(saleId: number, opts: { auto?: boolean; reimpresion?: boolean } = {}): Promise<ThermalPrintResult> {
  // Sin ningún negocio activo en este equipo no se toca la red.
  if (!hasAnyThermalEnabled()) return { state: 'skipped' }

  try {
    const res = await fetch(`/api/sales/${saleId}/ticket-data`, { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) return fail(`No se pudieron leer los datos del ticket (HTTP ${res.status}).`)
    const body = await res.json() as { ok: boolean; business_id: number; ticket: ThermalTicketData }
    const { ticket } = body

    const settings = loadThermalSettings(body.business_id)
    if (!settings.enabled) return { state: 'skipped' }
    if (opts.auto && !ticket.print.auto_print) return { state: 'skipped' }
    if (!settings.printer) return fail('No hay una impresora elegida en Configuración → Impresión.')

    const paper      = ticket.business.paper ?? settings.paper
    // Dominio propio del negocio (lib/marca-ticket) si lo tiene; si no, el catálogo en este mismo origen (como antes).
    const catalogUrl = ticket.business.site_custom && ticket.business.site
      ? `https://${ticket.business.site}`
      : ticket.business.catalog_slug ? `${window.location.origin}/catalogo/${ticket.business.catalog_slug}` : null
    const opinionUrl = ticket.sale.opinion_path ? `${window.location.origin}${ticket.sale.opinion_path}` : null
    const logo = ticket.print.show_logo && ticket.business.logo_url
      ? await loadLogoRaster(ticket.business.logo_url, LOGO_WIDTH[paper])
      : null

    const bytes = encodeTicket(layoutSaleTicket(ticket, paper, { catalogUrl, reimpresion: opts.reimpresion, opinionUrl }), {
      codepage: ticket.print.codepage, openDrawer: ticket.print.open_drawer, logo,
    })
    const result = await printBytes(settings.printer, toBase64(bytes))
    return result.ok ? { state: 'printed', printer: settings.printer } : fail(result.message, result.sent)
  } catch (e) {
    return fail(e instanceof Error && e.message ? e.message : 'Error inesperado al preparar el ticket.')
  }
}

/**
 * Imprime la etiqueta de envío (58 mm por defecto del equipo) por el mismo camino
 * QZ. `skipped` si la impresión térmica está apagada en este equipo.
 */
export async function printShippingLabelThermal(info: ShippingLabelInfo, businessId: number, codepage: ThermalCodepage): Promise<ThermalPrintResult> {
  if (!hasAnyThermalEnabled()) return { state: 'skipped' }
  try {
    const settings = loadThermalSettings(businessId)
    if (!settings.enabled) return { state: 'skipped' }
    if (!settings.printer) return fail('No hay una impresora elegida en Configuración → Impresión.')
    const bytes = encodeTicket(layoutShippingLabel(info, settings.paper), { codepage, openDrawer: false })
    const result = await printBytes(settings.printer, toBase64(bytes))
    return result.ok ? { state: 'printed', printer: settings.printer } : fail(result.message, result.sent)
  } catch (e) {
    return fail(e instanceof Error && e.message ? e.message : 'Error inesperado al preparar la etiqueta.')
  }
}

export interface TestPrintInfo {
  printer:      string
  businessName: string
  qzVersion:    string
  paper:        ThermalPaper
  print:        PrintSettings
}

/** Ticket de diagnóstico con lo que se está editando en el panel. */
export async function printTestTicketThermal(i: TestPrintInfo): Promise<ThermalPrintResult> {
  const bytes = encodeTicket(
    layoutTestTicket({
      businessName: i.businessName, printer: i.printer, qzVersion: i.qzVersion,
      paper: i.paper, codepage: i.print.codepage, now: new Date(),
    }),
    { codepage: i.print.codepage, openDrawer: false },
  )
  const result = await printBytes(i.printer, toBase64(bytes))
  return result.ok ? { state: 'printed', printer: i.printer } : fail(result.message, result.sent)
}

/**
 * Manda uno o más papeles ya armados (comanda, anulado, cuenta) a una impresora, en orden, cada uno como trabajo
 * aparte. `impresora` = la de cocina si existe (PrepStation.printer_name); si no, la de caja de este equipo.
 * `skipped` si la impresión térmica está apagada en este equipo. Nunca lanza.
 */
export async function printTrabajosThermal(
  businessId: number,
  armar: (paper: ThermalPaper) => Uint8Array[],
  opts: { paper?: ThermalPaper | null; impresora?: string | null } = {},
): Promise<ThermalPrintResult> {
  if (!hasAnyThermalEnabled()) return { state: 'skipped' }
  try {
    const settings = loadThermalSettings(businessId)
    if (!settings.enabled) return { state: 'skipped' }
    const printer = opts.impresora || settings.printer
    if (!printer) return fail('No hay una impresora elegida en Configuración → Impresión.')
    let enviado = false
    for (const bytes of armar(opts.paper ?? settings.paper)) {
      const result = await printBytes(printer, toBase64(bytes))
      if (!result.ok) return fail(result.message, enviado || result.sent)
      enviado = true
    }
    return { state: 'printed', printer }
  } catch (e) {
    return fail(e instanceof Error && e.message ? e.message : 'Error inesperado al preparar la impresión.')
  }
}
