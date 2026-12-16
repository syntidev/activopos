'use client'

import { useEffect, useState } from 'react'
import { Modal, useToast } from '@/components/ui'
import { SepararCuenta } from '@/components/cuentas/SepararCuenta'
import { callApi } from '@/lib/restaurante-client'
import type { AccountDTO, AccountSummaryDTO, DiningTableDTO } from '@/types/restaurante'
import type { CuentaDestino, RepartoSalida } from '@/types/separar-cuenta'
import { lineasSeparables } from './DividirCuenta'
import styles from './cobro.module.css'

interface Props { open: boolean; account: AccountDTO; onClose: () => void; onAccount: (a: AccountDTO) => void }

/**
 * "Pasar a otra cuenta": la MISMA selección de "Separar cuenta" (Se queda | Sale, cantidades parciales) y, como destino, otra
 * cuenta abierta o una cuenta nueva en una mesa libre. El servidor valida todo (POST /api/restaurante/cuentas/[id]/pasar).
 * El destino viaja en el id: "a:<cuenta>" o "m:<mesa>".
 */
export function PasarCuenta({ open, account, onClose, onAccount }: Props) {
  const { toast } = useToast()
  const [destinos, setDestinos] = useState<CuentaDestino[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    void Promise.all([
      callApi<{ cuentas: AccountSummaryDTO[] }>('/api/restaurante/cuentas?status=abiertas', 'GET'),
      callApi<{ tables: DiningTableDTO[] }>('/api/restaurante/mesas', 'GET'),
    ]).then(([cuentas, mesas]) => {
      const abiertas = cuentas.ok ? cuentas.data.cuentas.filter(a => a.id !== account.id).map(a => ({ id: `a:${a.id}`, etiqueta: `Mesa ${a.table_label ?? '—'} · ${a.order_number}` })) : []
      const libres = mesas.ok ? mesas.data.tables.filter(t => t.active && t.status === 'libre').map(t => ({ id: `m:${t.id}`, etiqueta: `Mesa ${t.label} · cuenta nueva` })) : []
      setDestinos([...abiertas, ...libres])
    })
  }, [open, account.id])

  async function pasar(salida: RepartoSalida, destino: CuentaDestino): Promise<void> {
    const [tipo, num] = destino.id.split(':')
    setBusy(true)
    const res = await callApi<{ account: AccountDTO }>(`/api/restaurante/cuentas/${account.id}/pasar`, 'POST', {
      lineas: Object.entries(salida).filter(([, q]) => q > 0).map(([id, q]) => ({ item_id: Number(id), quantity: Number(q.toFixed(3)) })),
      destino: tipo === 'a' ? { account_id: Number(num) } : { table_id: Number(num) },
    })
    setBusy(false)
    if (!res.ok) { toast(res.error, 'error'); return }
    onAccount(res.data.account)
    toast(`Pasado a ${destino.etiqueta}`, 'success')
    onClose()
  }

  const rows = account.items.filter(i => i.kds_status !== 'void' && i.quantity - i.billed_quantity > 0.0005)
  return (
    <Modal open={open} onClose={onClose} title="Pasar a otra cuenta" size="lg">
      <div className={styles.body} data-restaurante="" data-testid="pasar-cuenta">
        <p className={styles.hint}>Toca lo que pasa a la otra cuenta. Lo que se queda sigue en la Mesa {account.table_label}.</p>
        {open && (
          <SepararCuenta
            key={account.items.length}
            lineas={lineasSeparables(rows)}
            rate={account.rate_used}
            ocupado={busy}
            acciones={{ otra: { cuentas: destinos, elegir: (salida, destino) => { void pasar(salida, destino) } } }}
          />
        )}
      </div>
    </Modal>
  )
}
