'use client'

import { useState } from 'react'
import { SepararCuenta } from '@/components/cuentas/SepararCuenta'
import { formatBs, formatUsd, itemLabel } from '@/lib/restaurante'
import type { AccountDTO } from '@/types/restaurante'
import type { LineaSeparable } from '@/types/separar-cuenta'
import { pendingUsd } from './PreCuenta'
import styles from './cobro.module.css'

const MAX_PARTS = 10
const r2 = (n: number): number => Math.round(n * 100) / 100

export type SplitChoice =
  | { kind: 'items'; groups: Array<Array<{ item_id: number; quantity: number }>> }
  | { kind: 'equal'; parts: number }

interface Props { account: AccountDTO; busy: boolean; onConfirm: (choice: SplitChoice) => void }

/** Líneas de la cuenta (lo que falta por cobrar de cada una) en el formato de "Separar cuenta". También la usa "Pasar a otra cuenta". */
export function lineasSeparables(rows: AccountDTO['items']): LineaSeparable[] {
  return rows.map(i => {
    const cantidad = Number((i.quantity - i.billed_quantity).toFixed(3))
    const detalle = [...i.modifiers.map(m => `+ ${m.option}`), ...(i.note ? [`Nota: ${i.note}`] : [])].join(' · ')
    return { id: String(i.id), nombre: itemLabel(i), detalle: detalle || undefined, cantidad, precio_usd: i.price_per_unit_usd, por_peso: false, entera: !Number.isInteger(cantidad) }
  })
}

/**
 * Dividir la cuenta: por ítems con "Separar cuenta" (lo que sale se cobra ahora en una venta; lo que se queda sigue en la mesa;
 * cantidades parciales con stepper) o en partes iguales (1 venta y N pagos, hasta 10).
 */
export function DividirCuenta({ account, busy, onConfirm }: Props) {
  const [mode, setMode] = useState<'items' | 'equal'>('items')
  const [parts, setParts] = useState(2)
  const rows = account.items.filter(i => i.kds_status !== 'void' && i.quantity - i.billed_quantity > 0.0005)
  const total = pendingUsd(account)
  const per = r2(total / parts)

  const lineas = lineasSeparables(rows)

  return (
    <div className={styles.split}>
      <div className={styles.seg} role="radiogroup" aria-label="Cómo dividir">
        <button type="button" role="radio" aria-checked={mode === 'items'} className={`${styles.segBtn} ${mode === 'items' ? styles.segOn : ''}`} onClick={() => setMode('items')}>Por ítems</button>
        <button type="button" role="radio" aria-checked={mode === 'equal'} className={`${styles.segBtn} ${mode === 'equal' ? styles.segOn : ''}`} onClick={() => setMode('equal')}>Partes iguales</button>
      </div>

      {mode === 'items' ? (
        <SepararCuenta
          lineas={lineas}
          rate={account.rate_used}
          ocupado={busy}
          acciones={{
            cobrar: salida => onConfirm({
              kind: 'items',
              groups: [Object.entries(salida).filter(([, q]) => q > 0).map(([id, q]) => ({ item_id: Number(id), quantity: Number(q.toFixed(3)) }))],
            }),
          }}
        />
      ) : (
        <>
          <div className={styles.stepper}>
            <button type="button" className={styles.stepBtn} aria-label="Menos partes" disabled={parts <= 2} onClick={() => setParts(p => p - 1)}>−</button>
            <output className={styles.stepVal}>{parts} partes</output>
            <button type="button" className={styles.stepBtn} aria-label="Más partes" disabled={parts >= MAX_PARTS} onClick={() => setParts(p => p + 1)}>+</button>
          </div>
          <p className={styles.hint}>{formatUsd(per)} por persona · {formatBs(per * account.rate_used)}. Es una sola venta con {parts} pagos. Para más de {MAX_PARTS} comensales, divide por ítems.</p>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => onConfirm({ kind: 'equal', parts })}>Cobrar en {parts} partes</button>
        </>
      )}
    </div>
  )
}
