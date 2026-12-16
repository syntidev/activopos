'use client'

import { useEffect, useState } from 'react'
import { Modal, useToast } from '@/components/ui'
import { callApi } from '@/lib/restaurante-client'
import { itemLabel, reachedKitchen } from '@/lib/restaurante'
import { OpcionMerma } from '@/components/pos/cuentas/OpcionMerma'
import type { AccountDTO, AccountItemDTO } from '@/types/restaurante'
import styles from './cobro.module.css'

interface Props { item: AccountItemDTO | null; accountId: number; onClose: () => void; onAccount: (a: AccountDTO) => void }

const MOTIVO_MAX = 120

/**
 * Anular UN plato ya enviado a cocina (solo administrador; el servidor lo valida). Pide el motivo y, si el plato llegó a una
 * estación, ofrece "¿Se preparó? Registrar como merma" con la MISMA regla que cancelar la mesa: encendida por defecto si el
 * plato estaba en preparación o listo.
 */
export function AnularPlato({ item, accountId, onClose, onAccount }: Props) {
  const { toast } = useToast()
  const [motivo, setMotivo] = useState('')
  const [merma, setMerma] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const llego = item !== null && reachedKitchen(item)
  const preparado = item !== null && (item.kds_status === 'preparing' || item.kds_status === 'ready')
  const conMerma = merma ?? preparado
  useEffect(() => { setMotivo(''); setMerma(null) }, [item])

  async function confirm(): Promise<void> {
    if (!item) return
    setBusy(true)
    const res = await callApi<{ account: AccountDTO; merma?: number }>(`/api/restaurante/cuentas/${accountId}/items/${item.id}`, 'DELETE', {
      reason: motivo.trim(),
      ...(llego ? { merma: conMerma } : {}),
    })
    setBusy(false)
    if (!res.ok) { toast(res.error, 'error'); return }
    onAccount(res.data.account)
    toast(`Plato anulado${res.data.merma ? ' · merma registrada' : ''}`, 'success')
    onClose()
  }

  return (
    <Modal open={item !== null} onClose={onClose} title="Anular plato" size="sm">
      {item && (
        <div className={styles.body} data-restaurante="" data-testid="anular-plato">
          <p className={styles.lead}>{item.quantity}× {itemLabel(item)}</p>
          <p className={styles.hint}>Ya se envió a cocina: allá se va a ver tachado y sale de la cuenta.</p>
          <label className={styles.field}><span>¿Por qué se anula?</span>
            <textarea className={styles.textarea} value={motivo} maxLength={MOTIVO_MAX} onChange={e => setMotivo(e.target.value)} placeholder="Ej.: el cliente cambió de plato" />
          </label>
          {llego && <OpcionMerma key={item.id} inicial={preparado} onChange={setMerma} />}
          <div className={styles.row}>
            {/* ui-ok: mismo botón de acción que el resto de los diálogos de Mesas (cobro.module.css) */}
            <button type="button" className={styles.ghost} onClick={onClose} disabled={busy}>No, volver</button>
            {/* ui-ok: mismo botón de acción que el resto de los diálogos de Mesas (cobro.module.css) */}
            <button type="button" className={`${styles.primary} ${styles.danger}`} onClick={() => { void confirm() }} disabled={busy || motivo.trim() === ''} data-testid="anular-plato-confirmar">Sí, anular plato</button>
          </div>
        </div>
      )}
    </Modal>
  )
}
