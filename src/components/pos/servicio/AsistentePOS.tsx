'use client'

import { useEffect, useMemo, useRef } from 'react'
import { useToast } from '@/components/ui'
import { firmaCuenta } from '@/hooks/useDraftTabs'
import type { DraftTab } from '@/hooks/useDraftTabs'
import type { ProductForPOS, TicketState } from '@/lib/pos'
import type { PriceMode } from '@/lib/pricing'
import type { CuentaServicio } from '@/lib/servicio/motor'
import { AsistenteTarjeta } from './AsistenteTarjeta'
import { useServicio } from './useServicio'

/** El ticket que se acaba de cobrar en el POS clásico: el asistente puede recordar la despedida (garantía, volver). */
export interface CobroPOS { id: string; etiqueta: string; at: number }

interface AsistentePOSProps {
  tabs:      DraftTab[]
  activeId:  string
  /** El ticket vivo de la pestaña activa (su snapshot puede ir atrasado). */
  ticket:    TicketState
  rate:      number
  mode:      PriceMode
  cobro:     CobroPOS | null
  /** Suma el producto sugerido al ticket activo (la misma acción que tocar su tarjeta). */
  onAgregar: (p: ProductForPOS) => void
}

/**
 * El asistente en el POS clásico (tienda, F5): los mismos rituales y topes que en el Modo Caja, sobre los tickets abiertos.
 * Un ticket entra al motor cuando tiene su primer producto (un ticket vacío esperando al próximo cliente no "abre" nada);
 * su apertura es ese instante. Momentos que aplican: abrir, primer producto, "Combina con…" (accesorio sugerido por los
 * pares reales de F2, nunca agotado) y cobrada. Sin mesa quieta. La tarjeta flota en la columna de productos: nunca tapa Cobrar.
 */
export function AsistentePOS({ tabs, activeId, ticket, rate, mode, cobro, onAgregar }: AsistentePOSProps) {
  const { toast } = useToast()
  const primerProducto = useRef(new Map<string, string>())

  const cuentas: CuentaServicio[] = useMemo(() => tabs.flatMap(t => {
    const snap = t.id === activeId ? ticket : t.snapshot
    if (snap.items.length === 0) { primerProducto.current.delete(t.id); return [] }
    let creada = primerProducto.current.get(t.id)
    if (!creada) primerProducto.current.set(t.id, (creada = new Date().toISOString()))
    return [{
      id: t.id, etiqueta: t.label, creada, productos: snap.items.map(i => i.product_id),
      firma: firmaCuenta(snap), pideCuenta: false, marchadaAt: null,
    }]
  }), [tabs, activeId, ticket])

  const servicio = useServicio(cuentas, activeId, { quieta: false })
  const registrarCobrada = servicio.cobrada
  useEffect(() => { if (cobro) registrarCobrada(cobro.id, cobro.etiqueta) }, [cobro, registrarCobrada])

  return (
    <AsistenteTarjeta
      tip={servicio.tip}
      asistente={servicio.asistente}
      rate={rate}
      mode={mode}
      donde="pos"
      onHecho={servicio.hecho}
      onAhoraNo={servicio.ahoraNo}
      onApagar={() => { void servicio.preferencia(false) }}
      onAgregar={(p, tip) => {
        if (tip.cuentaId !== activeId) { toast(`Abre ${tip.etiqueta} para agregar ${p.name}`, 'info'); return }
        onAgregar(p)
        servicio.agregado(tip)
      }}
    />
  )
}
