'use client'

import { useMemo, useRef } from 'react'
import type { CuentaServicio } from '@/lib/servicio/motor'
import { AsistenteTarjeta } from './AsistenteTarjeta'
import { useServicio } from './useServicio'

/** Lo mínimo de un pedido del tablero que el asistente necesita. */
export interface PedidoServicio { id: number; order_number: string; status: string; client_name: string | null; created_at: string }

const ETAPA: Partial<Record<string, NonNullable<CuentaServicio['etapa']>>> = { received: 'nuevo', ready: 'listo', dispatched: 'despachado' }
/** Un pedido "Recibido" cuenta como nuevo si entró hace 30 min o menos (los viejos ya no esperan confirmación). */
const NUEVO_MS = 30 * 60_000

/**
 * El asistente en Pedidos (plantilla de catálogo / pedidos web, F5): recuerda confirmar el pedido nuevo, avisar al cliente cuando
 * está listo y pedirle su opinión cuando sale. Solo con rituales del dueño en esos momentos (sin rituales no sale nada).
 * Un pedido entra al motor cuando llega a la etapa MIENTRAS esta pantalla está abierta (o es "Recibido" de los últimos 30
 * min): abrir Pedidos con 40 pedidos viejos no dispara 40 tarjetas. Las marcas quedan en esta pantalla (no en "Mi turno").
 */
export function AsistentePedidos({ pedidos, rate }: { pedidos: PedidoServicio[]; rate: number }) {
  // Estado de cada pedido la primera vez que se vio: si no cambió y no es nuevo de verdad, no avisa.
  const vistos = useRef(new Map<number, string>())

  const cuentas: CuentaServicio[] = useMemo(() => pedidos.flatMap(p => {
    const etapa = ETAPA[p.status]
    const visto = vistos.current.get(p.id)
    if (visto === undefined) vistos.current.set(p.id, p.status)
    if (!etapa) return []
    const recien = p.status === 'received' && Date.now() - Date.parse(p.created_at) <= NUEVO_MS
    if (!recien && (visto === undefined || visto === p.status)) return []
    const nombre = p.client_name ? ` de ${p.client_name}` : ''
    return [{ id: `p${p.id}`, etiqueta: `Pedido #${p.order_number}${nombre}`, creada: null, productos: [], firma: p.status, pideCuenta: false, marchadaAt: null, etapa }]
  }), [pedidos])

  const servicio = useServicio(cuentas, null, { quieta: false, combina: false })

  return (
    <AsistenteTarjeta
      tip={servicio.tip}
      asistente={servicio.asistente}
      rate={rate}
      mode="bcv"
      donde="pedidos"
      onHecho={servicio.hecho}
      onAhoraNo={servicio.ahoraNo}
      onApagar={() => { void servicio.preferencia(false) }}
    />
  )
}
