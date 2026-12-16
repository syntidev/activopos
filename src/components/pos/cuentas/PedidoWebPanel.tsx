'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, Smartphone } from 'lucide-react'
import { Button, useToast } from '@/components/ui'
import { CobrarPedidoModal, type InicialCobro } from '@/app/(dashboard)/pedidos/CobrarPedidoModal'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { CobrarPedidoData } from '@/types/pedidos'
import s from './ModoCaja.module.css'

interface PedidoWebPanelProps {
  id:        number
  /** Se llama tras cobrar (validar el pago): la lista se refresca y el pedido sale de "Por cobrar". */
  onCobrado: () => void
}

const PAGO_DECLARADO: Readonly<Record<string, string>> = { bs: 'Pago móvil / bolívares', divisa: 'Divisa', cashea: 'Cashea' }

/**
 * Pedido web del catálogo pendiente de validación humana, abierto en el panel derecho del Modo Caja.
 * La acción es la MISMA de Pedidos: CobrarPedidoModal → POST /api/orders/[id]/cobrar (sin lógica nueva).
 */
export function PedidoWebPanel({ id, onCobrado }: PedidoWebPanelProps) {
  const { toast } = useToast()
  const router = useRouter()
  const [pedido, setPedido] = useState<(CobrarPedidoData & { payment_kind?: string | null }) | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cobrando, setCobrando] = useState(false)

  useEffect(() => {
    let vivo = true
    setPedido(null); setError(null)
    fetch(`/api/orders/${id}`)
      .then(async r => {
        const d = await r.json() as { order?: CobrarPedidoData & { payment_kind?: string | null }; error?: string }
        if (!vivo) return
        if (!r.ok || !d.order) setError(d.error ?? 'No se pudo abrir el pedido')
        else setPedido(d.order)
      })
      .catch(() => { if (vivo) setError('Error de conexión') })
    return () => { vivo = false }
  }, [id])

  const confirmar = async (paymentMethodId: number, reference: string, cedula: string | null, initial: InicialCobro | null): Promise<number> => {
    const res = await fetch(`/api/orders/${id}/cobrar`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ payment_method_id: paymentMethodId, reference: reference || undefined, cedula: cedula || undefined, ...(initial ? { initial } : {}) }),
    })
    const data = await res.json().catch(() => null) as { sale_id?: number; error?: string } | null
    if (!res.ok || typeof data?.sale_id !== 'number') throw new Error(data?.error ?? 'Error al cobrar el pedido')
    toast(`Pedido ${pedido?.order_number ?? ''} cobrado`, 'success')
    onCobrado()
    return data.sale_id
  }

  if (error) return <div className={s.pedidoCuerpo}><p className={s.vacio}>{error}</p></div>
  if (!pedido) return <div className={s.pedidoCuerpo}><p className={s.vacio}>Cargando pedido…</p></div>

  const total = Number(pedido.total_usd)
  return (
    <>
      <div className={`${s.cabezaColumna} ${s.cuentaCabecera}`}>
        <h2 className={s.cuentaTitulo}>Pedido web #{pedido.order_number}</h2>
        <span className={s.cuentaMeta}>{pedido.client_name ?? 'Cliente sin nombre'}{pedido.client_phone ? ` · ${pedido.client_phone}` : ''}</span>
      </div>
      <div className={s.scroll}>
        <div className={s.pedidoCuerpo}>
          <p className={s.pedidoAviso}>
            Pago sin validar{pedido.payment_kind ? ` · el cliente declaró ${PAGO_DECLARADO[pedido.payment_kind] ?? pedido.payment_kind}` : ''}. Confirma el pago antes de enviarlo a cocina.
          </p>
          <ul className={s.lineas}>
            {pedido.items.map((it, i) => (
              <li key={i} className={s.linea}>
                <div className={s.lineaPrincipal}>
                  <span className={s.lineaNombre}>{Number(it.quantity)} × {it.product_name}</span>
                  <span className={s.lineaPrecio}>{formatUsd(Number(it.subtotal_usd))}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className={s.pie}>
        <div className={s.totales}>
          <span className={s.totalRotulo}>Total</span>
          <span className={s.totalUsd}>{formatUsd(total)}</span>
          <span className={s.totalBs}>En bolívares {formatBs(Number(pedido.total_bs))}</span>
        </div>
        <div className={s.acciones}>
          <Button variant="secondary" size="lg" className={s.botonEspera} rightIcon={<ExternalLink size={16} aria-hidden="true" />} onClick={() => router.push('/pedidos')}>Pedidos</Button>
          <Button variant="success" size="lg" className={s.botonCobrar} leftIcon={<Smartphone size={20} aria-hidden="true" />} onClick={() => setCobrando(true)} data-testid="validar-pago">
            Validar pago móvil
          </Button>
        </div>
      </div>
      <CobrarPedidoModal open={cobrando} order={pedido} onClose={() => setCobrando(false)} onConfirm={confirmar} />
    </>
  )
}
