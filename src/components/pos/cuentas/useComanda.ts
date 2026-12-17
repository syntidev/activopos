'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '@/components/ui'
import { calcularMarcha, claveLinea, hayMarcha } from '@/lib/comanda'
import { agruparExtras } from '@/lib/pos-modo-cuentas'
import { lineaPagandoEnDivisa } from '@/lib/descuento-divisa'
import { colsForPaper, renderPreview } from '@/lib/printing/escpos'
import { layoutAnulado, layoutComanda, layoutCuenta, trabajoCuenta, trabajosMarcha } from '@/lib/printing/comanda-layout'
import { printTrabajosThermal } from '@/lib/thermal-print'
import type { TicketState, TicketTotals } from '@/lib/pos'
import type { ComandaEstado, ComandaImpresa, ComandaLineaEntrada, CuentaImpresion, ImpresionMeta, Marchado } from '@/types/comanda'
import type { ThermalPaper, ThermalPrintResult } from '@/types/thermal'

/**
 * Comanda y cuenta de la cuenta activa del Modo Caja: estado (veces marchada, lo pendiente), Marchar, Imprimir cuenta
 * y Reimprimir la última comanda. Una falla de impresión NUNCA bloquea ni toca la cuenta: solo avisa.
 */

interface Args {
  draftId:  string
  ticket:   TicketState
  totals:   TicketTotals
  rate:     number
  etiqueta: string | null
  usuario:  string
  /** Respaldo cuando este equipo no tiene la impresora térmica activa: el PDF de "corte de consumo" de siempre. */
  onCuentaPdf: () => void
}

export interface ComandaUi {
  platosPorMarchar: number
  hayPorMarchar:    boolean
  veces:            number
  ultimaAt:         string | null
  puedeReimprimir:  boolean
  ocupado:          boolean
  disponible:       boolean
  marchar:          () => Promise<void>
  imprimirCuenta:   () => Promise<void>
  reimprimirComanda: () => Promise<void>
  /** Vuelve a leer el estado (tras Separar cuenta, lo marchado de la cuenta cambia sin cambiar de cuenta). */
  recargar:         () => Promise<void>
  /** Anular una cuenta ya marchada: imprime ANULADO con todo lo marchado (y queda en la bitácora). Con `merma`, lo marchado
   *  sale del inventario como merma. Sin marchado, no hace nada. */
  anularMarchado:   (opts: { merma: boolean }) => Promise<void>
  /** La cuenta tiene platos marchados vivos (anularla debe avisar a cocina). */
  hayMarchado:      boolean
  /** Lo ya marchado por línea (clave producto-variante → cantidad). El Modo mesero no deja bajar de ahí: anular es de la caja. */
  marchado:         Marchado
}

type NombresCuenta = Record<string, { impreso: string; extra: boolean; peso: boolean }>

const SIN_MARCHADO: Marchado = {}
const esLocal = (id: string): boolean => !id || id.startsWith('local-')
const itemsApi = (t: TicketState) => t.items.map(i => ({
  product_id: i.product_id, variant_id: i.variant_id ?? null, quantity: i.quantity,
  // Nota de cocina de la línea ("sin cebolla"): sale debajo del plato en la comanda.
  ...(i.nota?.trim() ? { nota: i.nota.trim() } : {}),
}))

/** Respaldo sin impresora térmica: los papeles en texto plano, en una ventana para imprimir desde el navegador. */
function abrirEnNavegador(textos: string[], paper: ThermalPaper): boolean {
  const w = window.open('', '_blank')
  if (!w) return false
  const doc = w.document
  doc.title = 'Impresión'
  const estilo = doc.createElement('style')
  // Documento aparte (no es UI del panel): monoespaciado al ancho del rollo.
  estilo.textContent = `body{margin:0;padding:8px;font:13px/1.35 monospace}pre{margin:0 0 24px;white-space:pre;width:${colsForPaper(paper)}ch}`
  doc.head.appendChild(estilo)
  for (const t of textos) {
    const pre = doc.createElement('pre')
    pre.textContent = t
    pre.setAttribute('data-papel', '')
    doc.body.appendChild(pre)
  }
  w.focus()
  w.print()
  return true
}

export function useComanda({ draftId, ticket, totals, rate, etiqueta, usuario, onCuentaPdf }: Args): ComandaUi {
  const { toast } = useToast()
  const [estado, setEstado] = useState<ComandaEstado | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async (): Promise<void> => {
    if (esLocal(draftId)) { setEstado(null); return }
    try {
      const r = await fetch(`/api/pos/cuentas/${draftId}/comanda`, { cache: 'no-store' })
      setEstado(r.ok ? await r.json() as ComandaEstado : null)
    } catch { setEstado(null) }
  }, [draftId])

  useEffect(() => { setEstado(null); void cargar() }, [cargar])

  // Lo pendiente se calcula aquí con la MISMA función que usa el servidor; el servidor vuelve a calcular al marchar.
  const pendiente = useMemo(() => {
    if (!estado) return { platos: 0, hay: false }
    const prep = new Set(estado.prep_ids)
    const lineas: ComandaLineaEntrada[] = ticket.items.map(i => ({
      clave: claveLinea(i.product_id, i.variant_id), product_name: i.product_name, impreso: i.product_name,
      cantidad: i.quantity, peso: i.sale_mode === 'weight', prep: prep.has(i.product_id),
    }))
    const r = calcularMarcha(lineas, estado.marchado)
    return { platos: r.platosNuevos, hay: hayMarcha(r) }
  }, [estado, ticket.items])

  const papel = (meta: ImpresionMeta, paper: ThermalPaper | null): ThermalPaper => meta.paper ?? paper ?? '80mm'

  /** Imprime en térmica; sin térmica en este equipo abre el respaldo; una falla solo avisa. */
  const imprimir = useCallback(async (
    meta: ImpresionMeta, destino: 'cocina' | 'caja', armar: (p: ThermalPaper) => Uint8Array[], textos: (p: ThermalPaper) => string[],
    respaldo?: () => void,
  ): Promise<ThermalPrintResult> => {
    const r = await printTrabajosThermal(meta.business_id, armar, {
      paper: meta.paper, impresora: destino === 'cocina' ? meta.impresora_cocina : null,
    })
    if (r.state === 'skipped') {
      if (respaldo) respaldo()
      else if (!abrirEnNavegador(textos(papel(meta, null)), papel(meta, null))) toast('El navegador bloqueó la ventana de impresión. Permite ventanas emergentes para ActivoPOS.', 'warning')
    } else if (r.state === 'error') {
      toast(r.sent ? `${r.message} Revisa la impresora antes de reimprimir.` : `No se imprimió: ${r.message}`, 'warning')
    }
    return r
  }, [toast])

  const armarCuenta = useCallback(async (): Promise<{ cuenta: CuentaImpresion; reimpresion: boolean; meta: ImpresionMeta } | null> => {
    const r = await fetch(`/api/pos/cuentas/${draftId}/comanda`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'cuenta', items: itemsApi(ticket) }),
    })
    if (!r.ok) return null
    const body = await r.json() as { reimpresion: boolean; nombres: NombresCuenta; meta: ImpresionMeta; divisa_pct?: number | null }
    const lineas = agruparExtras(ticket.items).flatMap(({ plato, extras }) => [plato, ...extras]).map(i => {
      const n = body.nombres[claveLinea(i.product_id, i.variant_id)]
      return {
        cantidad: i.quantity, nombre: n?.impreso ?? i.product_name, peso: i.sale_mode === 'weight',
        subtotal_usd: Math.max(0, i.subtotal_usd - i.discount_usd), extra: n?.extra ?? false,
      }
    })
    const cuenta: CuentaImpresion = {
      etiqueta: etiqueta ?? 'Cuenta', usuario, at: new Date().toISOString(), lineas,
      subtotal_usd: totals.subtotal_usd, descuento_usd: totals.discount_usd, cargo_usd: totals.cargo_usd, iva_usd: totals.iva_usd,
      total_usd: totals.total_usd, total_bs: totals.total_bs, rate,
      divisa: lineaPagandoEnDivisa(totals.total_usd, body.divisa_pct),
      // Los interruptores de Configuración › Impresión mandan también en la cuenta.
      simple:  body.meta.print.ticket_simple,
      tasa:    body.meta.ticket?.show_bcv_rate ?? true,
      atendio: body.meta.ticket?.show_cashier_name ?? true,
    }
    return { cuenta, reimpresion: body.reimpresion, meta: body.meta }
  }, [draftId, ticket, etiqueta, usuario, totals, rate])

  const marchar = useCallback(async (): Promise<void> => {
    if (esLocal(draftId) || ocupado || etiqueta === null) return
    setOcupado(true)
    try {
      const r = await fetch(`/api/pos/cuentas/${draftId}/comanda`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'marchar', items: itemsApi(ticket), etiqueta, nota: ticket.notes || undefined }),
      })
      if (!r.ok) { toast('No se pudo marchar la cuenta. Intenta de nuevo.', 'error'); return }
      const body = await r.json() as { comanda: ComandaImpresa | null; meta: ImpresionMeta }
      if (!body.comanda) { toast('No hay platos nuevos para cocina.', 'info'); void cargar(); return }
      const comanda = body.comanda
      const conCuenta = body.meta.print.cuenta_con_comanda ? await armarCuenta() : null
      const enc = { comanda, negocio: body.meta.negocio, encabezado: body.meta.print.header, codepage: body.meta.print.codepage }
      // Una sola impresora (hoy): comanda y cuenta salen seguidas por la misma; con impresora de cocina, cada una a la suya.
      const misma = !body.meta.impresora_cocina
      const textosComanda = (p: ThermalPaper): string[] => [
        ...(comanda.nuevas.length > 0 ? [renderPreview(layoutComanda(comanda, p), p)] : []),
        ...(comanda.anuladas.length > 0 ? [renderPreview(layoutAnulado(comanda, p), p)] : []),
      ]
      const textosCuenta = (p: ThermalPaper): string[] =>
        conCuenta ? [renderPreview(layoutCuenta(conCuenta.cuenta, enc.negocio, enc.encabezado, p, conCuenta.reimpresion), p)] : []
      const trabajos = (p: ThermalPaper) => trabajosMarcha({ ...enc, paper: p, cuenta: conCuenta?.cuenta ?? null, cuentaReimpresion: conCuenta?.reimpresion })
      if (misma) {
        await imprimir(body.meta, 'caja', p => { const t = trabajos(p); return [...t.cocina, ...t.caja] }, p => [...textosComanda(p), ...textosCuenta(p)])
      } else {
        await imprimir(body.meta, 'cocina', p => trabajos(p).cocina, textosComanda)
        if (conCuenta) await imprimir(body.meta, 'caja', p => trabajos(p).caja, textosCuenta)
      }
      toast(comanda.nuevas.length > 0 ? `Comanda ${comanda.numero} marchada` : 'Anulación enviada a cocina', 'success')
      await cargar()
    } catch {
      toast('No se pudo marchar la cuenta. Revisa la conexión.', 'error')
    } finally {
      setOcupado(false)
    }
  }, [draftId, ocupado, etiqueta, ticket, toast, cargar, armarCuenta, imprimir])

  const imprimirCuenta = useCallback(async (): Promise<void> => {
    if (ticket.items.length === 0 || ocupado) return
    if (esLocal(draftId)) { onCuentaPdf(); return }
    setOcupado(true)
    try {
      const c = await armarCuenta()
      if (!c) { onCuentaPdf(); return }
      await imprimir(
        c.meta, 'caja',
        p => [trabajoCuenta(c.cuenta, c.meta.negocio, c.meta.print.header, p, c.meta.print.codepage, c.reimpresion)],
        p => [renderPreview(layoutCuenta(c.cuenta, c.meta.negocio, c.meta.print.header, p, c.reimpresion), p)],
        onCuentaPdf,
      )
      await cargar()
    } catch {
      onCuentaPdf()
    } finally {
      setOcupado(false)
    }
  }, [ticket.items.length, ocupado, draftId, armarCuenta, imprimir, onCuentaPdf, cargar])

  const reimprimirComanda = useCallback(async (): Promise<void> => {
    const ultima = estado?.ultima
    if (!ultima || !estado) return
    const meta = estado.meta
    await imprimir(
      meta, 'cocina',
      p => trabajosMarcha({ comanda: ultima, cuenta: null, reimpresion: true, negocio: meta.negocio, encabezado: meta.print.header, paper: p, codepage: meta.print.codepage }).cocina,
      p => [
        ...(ultima.nuevas.length > 0 ? [renderPreview(layoutComanda(ultima, p, true), p)] : []),
        ...(ultima.anuladas.length > 0 ? [renderPreview(layoutAnulado(ultima, p, true), p)] : []),
      ],
    )
  }, [estado, imprimir])

  const anularMarchado = useCallback(async ({ merma }: { merma: boolean }): Promise<void> => {
    if (esLocal(draftId) || !estado || Object.keys(estado.marchado).length === 0) return
    try {
      const r = await fetch(`/api/pos/cuentas/${draftId}/comanda`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'anular', etiqueta: (etiqueta ?? estado.ultima?.etiqueta ?? 'Cuenta').slice(0, 20), merma }),
      })
      if (!r.ok) { toast('No se pudo avisar la anulación a cocina: avísales de palabra.', 'warning'); return }
      const body = await r.json() as { comanda: ComandaImpresa | null; meta: ImpresionMeta; merma?: number }
      if (body.merma && body.merma > 0) toast('Merma registrada en inventario', 'success')
      const comanda = body.comanda
      if (!comanda || comanda.anuladas.length === 0) return
      const meta = body.meta
      await imprimir(
        meta, 'cocina',
        p => trabajosMarcha({ comanda, cuenta: null, negocio: meta.negocio, encabezado: meta.print.header, paper: p, codepage: meta.print.codepage }).cocina,
        p => [renderPreview(layoutAnulado(comanda, p), p)],
      )
      toast('Anulación enviada a cocina', 'success')
    } catch {
      toast('No se pudo avisar la anulación a cocina: avísales de palabra.', 'warning')
    }
  }, [draftId, estado, etiqueta, toast, imprimir])

  return {
    platosPorMarchar: pendiente.platos,
    hayPorMarchar:    pendiente.hay,
    veces:            estado?.veces ?? 0,
    ultimaAt:         estado?.ultima_at ?? null,
    puedeReimprimir:  !!estado?.ultima,
    ocupado,
    disponible:       estado !== null,
    marchar,
    imprimirCuenta,
    reimprimirComanda,
    recargar:         cargar,
    anularMarchado,
    hayMarchado:      !!estado && Object.keys(estado.marchado).length > 0,
    marchado:         estado?.marchado ?? SIN_MARCHADO,
  }
}
