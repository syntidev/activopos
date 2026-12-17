// Papeles del Modo Caja para la impresora térmica: COMANDA (cocina, sin precios), ANULADO y CUENTA (cliente, con
// total en $ y Bs). Funciones puras: PrintLine[] -> encodeTicket() (bytes) o renderPreview() (texto plano).

import { PIE_ACTIVOPOS } from '@/lib/print-settings'
import {
  colsForPaper, encodeTicket, fmtBs, fmtDate, fmtQty, REIMPRESION, row, sanitize, txt, wrap,
  type PrintLine,
} from '@/lib/printing/escpos'
import type { ComandaImpresa, ComandaRenglon, CuentaImpresion } from '@/types/comanda'
import type { ThermalCodepage, ThermalPaper } from '@/types/thermal'

const fmtUsd = (n: number): string => `$${n.toFixed(2)}`
const cant = (r: Pick<ComandaRenglon, 'cantidad' | 'peso'>): string => (r.peso ? `${fmtQty(r.cantidad)} kg` : fmtQty(r.cantidad))
const hora = (iso: string): string => fmtDate(iso).slice(-5)

/** Letra doble (mitad de columnas), en mayúsculas para leerse de lejos en la cocina. */
function grande(L: PrintLine[], text: string, cols: number, align: 'left' | 'center' = 'left'): void {
  for (const l of wrap(sanitize(text).toUpperCase(), Math.floor(cols / 2))) L.push({ kind: 'text', text: l, bold: true, align, big: true })
}

function cabecera(L: PrintLine[], titulo: string, c: Pick<ComandaImpresa, 'etiqueta' | 'usuario' | 'at'>, cols: number, reimpresion: boolean, numero?: number): void {
  if (reimpresion) L.push(txt(`*** ${REIMPRESION} ***`, true, 'center'))
  grande(L, titulo, cols, 'center')
  grande(L, c.etiqueta, cols, 'center')
  for (const l of wrap(sanitize(`Usuario: ${c.usuario}`), cols)) L.push(txt(l))
  L.push(txt(numero ? row(`Hora: ${hora(c.at)}`, `Marcha ${numero}`, cols) : `Hora: ${hora(c.at)}`))
  L.push(txt('-'.repeat(cols)))
}

/** COMANDA: platos nuevos en letra doble, extras debajo de su plato, nota. Sin un solo precio. */
export function layoutComanda(c: ComandaImpresa, paper: ThermalPaper, reimpresion = false): PrintLine[] {
  const cols = colsForPaper(paper)
  const L: PrintLine[] = []
  cabecera(L, 'COMANDA', c, cols, reimpresion, c.numero)
  for (const g of c.nuevas) {
    if (g.plato) {
      grande(L, `${cant(g.plato)} x ${g.plato.nombre}`, cols)
      // Nota de cocina del plato ("sin cebolla"), debajo y en negrita para que no se pierda.
      if (g.plato.nota?.trim()) for (const l of wrap(sanitize(`* ${g.plato.nota.trim()}`), cols - 2)) L.push(txt(`  ${l}`, true))
    } else for (const l of wrap(sanitize(`Agregar a ${g.para}:`).toUpperCase(), cols)) L.push(txt(l, true))
    for (const x of g.extras) {
      for (const l of wrap(sanitize(`+ ${x.nombre}${x.cantidad !== 1 || x.peso ? ` x${cant(x)}` : ''}`), cols - 2)) L.push(txt(`  ${l}`, true))
    }
  }
  if (c.nota?.trim()) {
    L.push(txt('-'.repeat(cols)))
    for (const l of wrap(sanitize(c.nota.trim()), cols - 4)) L.push(txt(`  > ${l}`))
  }
  L.push(txt('-'.repeat(cols)))
  return L
}

/** ANULADO: lo que bajó o se quitó después de marchado. La cocina debe parar esos platos. */
export function layoutAnulado(c: ComandaImpresa, paper: ThermalPaper, reimpresion = false): PrintLine[] {
  const cols = colsForPaper(paper)
  const L: PrintLine[] = []
  cabecera(L, '*** ANULADO ***', c, cols, reimpresion)
  for (const a of c.anuladas) {
    if (a.extra) for (const l of wrap(sanitize(`${cant(a)} x + ${a.nombre}`), cols)) L.push(txt(l, true))
    else grande(L, `${cant(a)} x ${a.nombre}`, cols)
  }
  L.push(txt('-'.repeat(cols)))
  return L
}

/** CUENTA para el cliente: líneas con precio, subtotal por línea, TOTAL $ y TOTAL Bs con la tasa y la hora. */
export function layoutCuenta(c: CuentaImpresion, negocio: string, encabezado: string, paper: ThermalPaper, reimpresion = false): PrintLine[] {
  const cols = colsForPaper(paper)
  const hr = '-'.repeat(cols)
  const L: PrintLine[] = []
  if (reimpresion) L.push(txt(`*** ${REIMPRESION} ***`, true, 'center'))
  for (const l of wrap(sanitize(negocio).toUpperCase(), cols)) L.push(txt(l, true, 'center'))
  if (encabezado.trim()) for (const l of wrap(sanitize(encabezado), cols)) L.push(txt(l, false, 'center'))
  L.push(txt(hr))
  L.push(txt('CUENTA', true, 'center'))
  grande(L, c.etiqueta, cols, 'center')
  if (c.atendio !== false) for (const l of wrap(sanitize(`Atendió: ${c.usuario}`), cols)) L.push(txt(l))
  L.push(txt(`Fecha: ${fmtDate(c.at)}`))
  L.push(txt(hr))
  // Ticket simple: sin productos ni subtotales, solo los totales en $ y Bs.
  for (const r of c.simple ? [] : c.lineas) {
    const monto = fmtUsd(r.subtotal_usd)
    // wrap() no conserva espacios iniciales: la sangría del extra se pone después.
    const sangria = r.extra ? '  ' : ''
    const izq = r.extra ? `+ ${r.nombre}${r.cantidad !== 1 || r.peso ? ` x${cant(r)}` : ''}` : `${cant(r)} x ${r.nombre}`
    const partes = wrap(sanitize(izq), cols - monto.length - 1 - sangria.length).map(p => sangria + p)
    partes.forEach((p, i) => L.push(txt(i === partes.length - 1 ? row(p, monto, cols) : p)))
  }
  if (!c.simple) L.push(txt(hr))
  const hayAjustes = !c.simple && (c.descuento_usd > 0 || c.cargo_usd > 0 || c.iva_usd > 0)
  if (hayAjustes) L.push(txt(row('Subtotal:', fmtUsd(c.subtotal_usd), cols)))
  if (hayAjustes && c.descuento_usd > 0) L.push(txt(row('Descuento:', `-${fmtUsd(c.descuento_usd)}`, cols)))
  if (hayAjustes && c.cargo_usd > 0) L.push(txt(row('Cargo de servicio:', fmtUsd(c.cargo_usd), cols)))
  if (hayAjustes && c.iva_usd > 0) L.push(txt(row('IVA:', fmtUsd(c.iva_usd), cols)))
  L.push(txt(row('TOTAL $:', fmtUsd(c.total_usd), cols), true))
  L.push(txt(row('TOTAL Bs:', fmtBs(c.total_bs), cols), true))
  if (c.tasa !== false) L.push(txt(row('Tasa BCV:', c.rate.toFixed(2), cols)))
  // Solo informa el precio pagando en divisa (lib/descuento-divisa › lineaPagandoEnDivisa); el TOTAL oficial no cambia.
  if (c.divisa) {
    const pct = c.divisa.texto.match(/(\d+(?:[.,]\d+)?)\s*%/)?.[1]
    L.push(txt(row(pct ? `En divisa (-${pct}%):` : 'En divisa:', fmtUsd(c.divisa.total_usd), cols), true))
  }
  L.push(txt(hr))
  L.push(txt('Documento no fiscal', true, 'center'))
  L.push(txt(PIE_ACTIVOPOS, false, 'center'))
  return L
}

export interface TrabajosMarcha {
  comanda:     ComandaImpresa
  cuenta:      CuentaImpresion | null
  negocio:     string
  encabezado:  string
  paper:       ThermalPaper
  codepage:    ThermalCodepage
  /** Reimpresión de la comanda (la cuenta lleva su propio indicador). */
  reimpresion?: boolean
  cuentaReimpresion?: boolean
}

/**
 * Trabajos de impresión de una marcha, en orden: COMANDA (si hay platos nuevos) y ANULADO (si algo bajó) para la
 * cocina y, con el interruptor "cuenta junto con la comanda", la CUENTA para la caja. Cada papel es un trabajo aparte
 * (corte entre papeles). Con una sola impresora (hoy) ambos destinos son la misma.
 */
export function trabajosMarcha(t: TrabajosMarcha): { cocina: Uint8Array[]; caja: Uint8Array[] } {
  const enc = (lines: PrintLine[]): Uint8Array => encodeTicket(lines, { codepage: t.codepage, openDrawer: false })
  const cocina: Uint8Array[] = []
  if (t.comanda.nuevas.length > 0) cocina.push(enc(layoutComanda(t.comanda, t.paper, t.reimpresion)))
  if (t.comanda.anuladas.length > 0) cocina.push(enc(layoutAnulado(t.comanda, t.paper, t.reimpresion)))
  const caja = t.cuenta ? [trabajoCuenta(t.cuenta, t.negocio, t.encabezado, t.paper, t.codepage, t.cuentaReimpresion)] : []
  return { cocina, caja }
}

/** La cuenta sola (Imprimir ▾ › Cuenta para el cliente), sin abrir el cajón. */
export function trabajoCuenta(c: CuentaImpresion, negocio: string, encabezado: string, paper: ThermalPaper, codepage: ThermalCodepage, reimpresion = false): Uint8Array {
  return encodeTicket(layoutCuenta(c, negocio, encabezado, paper, reimpresion), { codepage, openDrawer: false })
}
