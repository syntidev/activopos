'use client'

import { useMemo, useState } from 'react'
import { Minus, Plus, Users } from 'lucide-react'
import { Button, Campo } from '@/components/ui'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { PARTES_MAX, PARTES_MIN, repartirPartes } from '@/lib/pos-partes'
import type { PaymentInput } from '@/lib/pos'
import type { PaymentMethod } from '@/hooks/usePOS'
import s from './PartesIguales.module.css'

/**
 * "Partes iguales" (Separar cuenta › segunda pestaña, solo Modo Caja): la cuenta se cobra en UNA venta con N pagos iguales.
 * Cada parte elige su método (y referencia si el método la lleva). La última parte absorbe el redondeo (lib/pos-partes).
 * No toca la cuenta ni el modal de cobro: entrega los pagos al padre, que cobra por el mismo camino que el cobro normal.
 */

interface Props {
  totalUsd:  number
  totalBs:   number
  /** Métodos normales del cobro (sin financiadoras ni crédito). */
  metodos:   PaymentMethod[]
  bloqueado: boolean
  onCobrar:  (pagos: PaymentInput[]) => Promise<void>
}

const CON_REFERENCIA = new Set(['pago_movil', 'zelle', 'transfer', 'binance'])

export function PartesIguales({ totalUsd, totalBs, metodos, bloqueado, onCobrar }: Props) {
  const [n, setN] = useState(PARTES_MIN)
  const [metodoDe, setMetodoDe] = useState<Record<number, number>>({})
  const [refDe, setRefDe] = useState<Record<number, string>>({})
  const [ocupado, setOcupado] = useState(false)

  const partes = useMemo(() => repartirPartes(totalUsd, totalBs, n), [totalUsd, totalBs, n])
  const metodoPorDefecto = metodos[0]?.id
  const metodo = (i: number): PaymentMethod | undefined => metodos.find(m => m.id === (metodoDe[i] ?? metodoPorDefecto))

  const cobrar = async (): Promise<void> => {
    const pagos: PaymentInput[] = partes.map((p, i) => {
      const ref = refDe[i]?.trim()
      return { payment_method_id: metodo(i)?.id ?? 0, amount_usd: p.usd, amount_bs: p.bs, ...(ref ? { reference: ref } : {}) }
    })
    if (pagos.some(p => p.payment_method_id === 0)) return
    setOcupado(true)
    try { await onCobrar(pagos) } finally { setOcupado(false) }
  }

  if (metodos.length === 0) {
    return <p className={s.aviso}>No hay métodos de pago para cobrar en partes (con Cashea aprobado se cobra desde Cobrar).</p>
  }

  return (
    <div className={s.raiz} data-testid="partes-iguales">
      <div className={s.selector}>
        <span className={s.selectorTexto}><Users size={18} aria-hidden="true" />¿En cuántas partes?</span>
        <div className={s.stepper}>
          <Button variant="secondary" size="sm" aria-label="Una parte menos" onClick={() => setN(v => Math.max(PARTES_MIN, v - 1))} disabled={n <= PARTES_MIN || ocupado}>
            <Minus size={16} aria-hidden="true" />
          </Button>
          <span className={s.cantidad} aria-live="polite" data-testid="partes-n">{n}</span>
          <Button variant="secondary" size="sm" aria-label="Una parte más" onClick={() => setN(v => Math.min(PARTES_MAX, v + 1))} disabled={n >= PARTES_MAX || ocupado}>
            <Plus size={16} aria-hidden="true" />
          </Button>
        </div>
      </div>

      <ol className={s.partes} aria-label="Partes">
        {partes.map((p, i) => {
          const m = metodo(i)
          return (
            <li key={i} className={s.parte} data-testid="parte">
              <div className={s.parteCabecera}>
                <span className={s.parteNombre}>Parte {i + 1}</span>
                <span className={s.parteMonto} data-testid="parte-monto">
                  {formatUsd(p.usd)}
                  <span className={s.bs}>{formatBs(p.bs)}</span>
                </span>
              </div>
              <div className={s.parteCampos}>
                <Campo as="select" label="Método" value={m?.id ?? ''} onChange={e => setMetodoDe(prev => ({ ...prev, [i]: Number(e.target.value) }))} disabled={ocupado}>
                  {metodos.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Campo>
                {m && CON_REFERENCIA.has(m.type) && (
                  <Campo label="Referencia (opcional)" inputMode="numeric" maxLength={40} value={refDe[i] ?? ''} onChange={e => setRefDe(prev => ({ ...prev, [i]: e.target.value }))} disabled={ocupado} />
                )}
              </div>
            </li>
          )
        })}
      </ol>

      <div className={s.pie}>
        <p className={s.aviso}>Una sola venta con {n} pagos. Si el total no se divide exacto, la última parte paga los céntimos que sobran.</p>
        <div className={s.total}>
          <span>Total</span>
          <span className={s.parteMonto}>{formatUsd(totalUsd)}<span className={s.bs}>{formatBs(totalBs)}</span></span>
        </div>
        <Button variant="success" size="lg" onClick={() => { void cobrar() }} loading={ocupado} disabled={bloqueado || totalUsd <= 0} data-testid="partes-cobrar">
          Cobrar en {n} partes
        </Button>
      </div>
    </div>
  )
}
