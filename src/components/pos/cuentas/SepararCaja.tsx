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
  /** Partes iguales: total de la cuenta (el mismo del cobro), métodos normales y el cobro en una venta con N pagos. */
  totalUsd:   number
  totalBs:    number
  metodos:    PaymentMethod[]
  cobroBloqueado: boolean
  onCobrarPartes: (pagos: PaymentInput[]) => Promise<void>
  /** Con un solo plato no hay nada que repartir por ítems: se abre directo en Partes iguales. */
  soloPartes?: boolean
}

type Modo = 'items' | 'partes'


const ETIQUETA_MAX = 20
const clave = (i: TicketItem): string => `${i.product_id}-${i.variant_id ?? 'x'}`
const neto = (i: TicketItem): number => Math.max(0, i.subtotal_usd - i.discount_usd)
const r3 = (n: number): number => Math.round(n * 1000) / 1000
const nombreLinea = (i: TicketItem): string => (i.variant_label ? `${i.product_name} · ${i.variant_label}` : i.product_name)

export function SepararCaja({ draftId, ticket, itemIds, etiqueta, rate, destinos, onCerrar, onSeparada, totalUsd, totalBs, metodos, cobroBloqueado, onCobrarPartes, soloPartes = false }: SepararCajaProps) {
  const { toast } = useToast()
  const [ocupado, setOcupado] = useState(false)
  const [modo, setModo] = useState<Modo>(soloPartes ? 'partes' : 'items')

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
    <Modal open onClose={() => { if (!ocupado) onCerrar() }} title={`Separar cuenta · ${etiqueta}`} size="lg">
      <div className={m.separarRaiz}>
      <Pestanas
        items={soloPartes ? [{ id: 'partes', label: 'Partes iguales' }] : [{ id: 'items', label: 'Por ítems' }, { id: 'partes', label: 'Partes iguales' }]}
        valor={modo}
        onChange={id => setModo(id === 'partes' ? 'partes' : 'items')}
        ariaLabel="Cómo separar la cuenta"
      />
      {modo === 'partes' ? (
        <PartesIguales totalUsd={totalUsd} totalBs={totalBs} metodos={metodos} bloqueado={cobroBloqueado} onCobrar={onCobrarPartes} />
      ) : (
        <SepararCuenta
          lineas={lineas}
          rate={rate}
          ocupado={ocupado}
          etiquetaSugerida={`${etiqueta} · `.slice(0, ETIQUETA_MAX)}
          acciones={{
            cobrar: salida => { void separar(salida, 'cobrar', 'nueva', aparte) },
            nueva:  (salida, et) => { void separar(salida, 'nueva', 'nueva', et) },
            otra:   { cuentas: destinos, elegir: (salida, d) => { void separar(salida, 'otra', { draft_id: Number(d.id) }, d.etiqueta) } },
          }}
        />
      )}
      </div>
    </Modal>
  )
}
