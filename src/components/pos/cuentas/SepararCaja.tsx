'use client'

import { useMemo, useState } from 'react'
import { Modal, Pestanas, useToast } from '@/components/ui'
import { SepararCuenta } from '@/components/cuentas/SepararCuenta'
import { agruparExtras } from '@/lib/pos-modo-cuentas'
import type { PaymentInput, TicketItem, TicketState } from '@/lib/pos'
import type { PaymentMethod } from '@/hooks/usePOS'
import { PartesIguales } from './PartesIguales'
import m from './ModoCaja.module.css'
import type { ApiDraft } from '@/hooks/useDraftTabs'
import type { CuentaDestino, LineaSeparable, RepartoSalida, SepararCuentaInput, SepararLineaInput } from '@/types/separar-cuenta'

/**
 * Separar cuenta en el Modo Caja: adapta las líneas del borrador (plato + sus extras) al componente compartido y llama a
 * POST /api/pos/cuentas/[id]/separar. Los extras viajan con su plato: si el plato tiene extras que no se reparten por unidad
 * (2 hamburguesas y 1 huevo), el grupo solo se mueve completo.
 */

/** Plato con sus extras, y el id de línea del borrador (servidor) de cada uno. */
interface Grupo { plato: TicketItem; extras: TicketItem[]; platoId: number; extraIds: number[] }

export interface SepararCajaProps {
  draftId:  string
  ticket:   TicketState
  /** Ids de línea que devolvió el guardado previo (clave producto-variante → SaleItem.id). */
  itemIds:  Map<string, number>
  etiqueta: string
  rate:     number
  destinos: CuentaDestino[]
  onCerrar: () => void
  /** El servidor separó: el padre aplica las dos cuentas y decide cuál queda activa (y si abre el cobro). */
  onSeparada: (r: { origen: ApiDraft; destino: ApiDraft }, accion: 'cobrar' | 'nueva' | 'otra', etiquetaDestino: string) => void
  /** Partes iguales: total de la cuenta (el mismo del cobro). */
  totalUsd:   number
  totalBs:    number
  /** Caja: métodos normales y el cobro en una venta con N pagos. Mesero: pedir la cuenta en N partes (no cobra). */
  partes:     PartesSeparar
  /** Con un solo plato no hay nada que repartir por ítems: se abre directo en Partes iguales. */
  soloPartes?: boolean
  /** Mesero (Separar / Mover platos): solo «Por ítems», sin la pestaña de partes. */
  soloItems?:  boolean
  /** Qué se puede hacer con lo que sale. Caja: las tres; mesero: nunca cobrar. */
  acciones?:  ReadonlyArray<'cobrar' | 'nueva' | 'otra'>
  /** El mesero pidió la cuenta en N partes: la caja abre Partes iguales con ese N. */
  partesPedidas?: number | null
  /** Título del diálogo (por defecto «Separar cuenta · etiqueta»). */
  titulo?:    string
}

export type PartesSeparar =
  | { tipo: 'cobrar'; metodos: PaymentMethod[]; bloqueado: boolean; onCobrar: (pagos: PaymentInput[]) => Promise<void> }
  | { tipo: 'pedir'; onPedir: (n: number) => Promise<void> }

type Modo = 'items' | 'partes'
const TODAS: ReadonlyArray<'cobrar' | 'nueva' | 'otra'> = ['cobrar', 'nueva', 'otra']


const ETIQUETA_MAX = 20
const clave = (i: TicketItem): string => `${i.product_id}-${i.variant_id ?? 'x'}`
const neto = (i: TicketItem): number => Math.max(0, i.subtotal_usd - i.discount_usd)
const r3 = (n: number): number => Math.round(n * 1000) / 1000
const nombreLinea = (i: TicketItem): string => (i.variant_label ? `${i.product_name} · ${i.variant_label}` : i.product_name)

export function SepararCaja({ draftId, ticket, itemIds, etiqueta, rate, destinos, onCerrar, onSeparada, totalUsd, totalBs, partes, soloPartes = false, soloItems = false, acciones = TODAS, partesPedidas = null, titulo }: SepararCajaProps) {
  const { toast } = useToast()
  const [ocupado, setOcupado] = useState(false)
  const [modo, setModo] = useState<Modo>(soloPartes || (partesPedidas && !soloItems) ? 'partes' : 'items')

  const grupos = useMemo<Grupo[]>(() => agruparExtras(ticket.items).flatMap(g => {
    const platoId = itemIds.get(clave(g.plato))
    const extraIds = g.extras.map(x => itemIds.get(clave(x)))
    if (platoId === undefined || extraIds.some(id => id === undefined)) return []
    return [{ plato: g.plato, extras: g.extras, platoId, extraIds: extraIds as number[] }]
  }), [ticket.items, itemIds])

  const lineas = useMemo<LineaSeparable[]>(() => grupos.map(g => {
    const total = neto(g.plato) + g.extras.reduce((a, x) => a + neto(x), 0)
    const extras = g.extras.map(x => `+ ${x.variant_label || x.product_name}${x.quantity > 1 ? ` ×${r3(x.quantity)}` : ''}`)
    // Extras que no se reparten en unidades enteras por plato (2 hamburguesas, 1 huevo): el grupo solo se mueve completo.
    const repartible = g.extras.every(x => g.plato.sale_mode !== 'weight' && Number.isInteger(x.quantity / g.plato.quantity))
    return {
      id:         clave(g.plato),
      nombre:     nombreLinea(g.plato),
      detalle:    extras.length > 0 ? extras.join(' · ') : undefined,
      cantidad:   g.plato.quantity,
      precio_usd: g.plato.quantity > 0 ? total / g.plato.quantity : 0,
      por_peso:   g.plato.sale_mode === 'weight',
      entera:     g.extras.length > 0 && !repartible,
    }
  }), [grupos])

  /** Lo que sale, en líneas del borrador: el plato y la parte proporcional de cada extra. */
  const aLineasApi = (salida: RepartoSalida): SepararLineaInput[] => grupos.flatMap(g => {
    const q = salida[clave(g.plato)] ?? 0
    if (q <= 0) return []
    const completa = q >= g.plato.quantity
    return [
      { item_id: g.platoId, quantity: completa ? g.plato.quantity : q },
      ...g.extras.map((x, i) => ({ item_id: g.extraIds[i], quantity: completa ? x.quantity : r3(x.quantity * q / g.plato.quantity) })),
    ]
  })

  const separar = async (salida: RepartoSalida, accion: 'cobrar' | 'nueva' | 'otra', destino: SepararCuentaInput['destino'], etiquetaDestino: string): Promise<void> => {
    setOcupado(true)
    try {
      const body: SepararCuentaInput = { lineas: aLineasApi(salida), destino, ...(destino === 'nueva' ? { etiqueta: etiquetaDestino } : {}) }
      const r = await fetch(`/api/pos/cuentas/${draftId}/separar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await r.json().catch(() => ({})) as { origen?: ApiDraft; destino?: ApiDraft; error?: string }
      if (!r.ok || !data.origen || !data.destino) { toast(data.error ?? 'No se pudo separar la cuenta', 'error'); return }
      onSeparada({ origen: data.origen, destino: data.destino }, accion, etiquetaDestino)
    } catch {
      toast('Sin conexión: la cuenta no se separó', 'error')
    } finally {
      setOcupado(false)
    }
  }

  const aparte = `${etiqueta} · aparte`.slice(0, ETIQUETA_MAX)

  return (
    <Modal open onClose={() => { if (!ocupado) onCerrar() }} title={titulo ?? `Separar cuenta · ${etiqueta}`} size="lg">
      <div className={m.separarRaiz}>
      {!soloItems && (
        <Pestanas
          items={soloPartes ? [{ id: 'partes', label: 'Partes iguales' }] : [{ id: 'items', label: 'Por ítems' }, { id: 'partes', label: 'Partes iguales' }]}
          valor={modo}
          onChange={id => setModo(id === 'partes' ? 'partes' : 'items')}
          ariaLabel="Cómo separar la cuenta"
        />
      )}
      {modo === 'partes' && !soloItems ? (
        partes.tipo === 'pedir'
          ? <PartesIguales totalUsd={totalUsd} totalBs={totalBs} nInicial={partesPedidas} pedir={partes.onPedir} />
          : <PartesIguales totalUsd={totalUsd} totalBs={totalBs} nInicial={partesPedidas} metodos={partes.metodos} bloqueado={partes.bloqueado} onCobrar={partes.onCobrar} />
      ) : (
        <SepararCuenta
          lineas={lineas}
          rate={rate}
          ocupado={ocupado}
          etiquetaSugerida={`${etiqueta} · `.slice(0, ETIQUETA_MAX)}
          acciones={{
            ...(acciones.includes('cobrar') ? { cobrar: (salida: RepartoSalida) => { void separar(salida, 'cobrar', 'nueva', aparte) } } : {}),
            ...(acciones.includes('nueva') ? { nueva: (salida: RepartoSalida, et: string) => { void separar(salida, 'nueva', 'nueva', et) } } : {}),
            ...(acciones.includes('otra') ? { otra: { cuentas: destinos, elegir: (salida: RepartoSalida, d: CuentaDestino) => { void separar(salida, 'otra', { draft_id: Number(d.id) }, d.etiqueta) } } } : {}),
          }}
        />
      )}
      </div>
    </Modal>
  )
}
