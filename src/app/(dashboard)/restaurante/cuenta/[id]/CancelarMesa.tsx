'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Modal, useToast } from '@/components/ui'
import { callApi } from '@/lib/restaurante-client'
import { reachedKitchen, salonHref } from '@/lib/restaurante'
import { OpcionMerma } from '@/components/pos/cuentas/OpcionMerma'
import type { AccountDTO } from '@/types/restaurante'
import styles from './cobro.module.css'

interface Props { open: boolean; account: AccountDTO; onClose: () => void }

const MOTIVO_MAX = 120

/**
 * Cancelar una mesa abierta por error. Si ya mandó pedidos a cocina (solo un administrador), pide el motivo y ofrece registrar
 * lo enviado como merma (encendido por defecto si algún plato ya estaba en preparación o listo).
 */
export function CancelarMesa({ open, account, onClose }: Props) {
  const router = useRouter()
  const { toast } = useToast()
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState(false)
  const sent = account.items.some(reachedKitchen)
  const preparado = account.items.some(i => reachedKitchen(i) && (i.kds_status === 'preparing' || i.kds_status === 'ready'))
  const [merma, setMerma] = useState<boolean | null>(null)
  const conMerma = merma ?? preparado
  useEffect(() => { if (open) setMerma(null) }, [open])

  async function confirm(): Promise<void> {
    setBusy(true)
    const res = await callApi<{ ok: true; merma?: number }>(`/api/restaurante/cuentas/${account.id}/cancelar`, 'POST', {
      ...(motivo.trim() ? { motivo: motivo.trim() } : {}),
      ...(sent ? { merma: conMerma } : {}),
    })
    setBusy(false)
    if (!res.ok) { toast(res.error, 'error'); return }
    toast(`Mesa ${account.table_label ?? ''} cancelada${res.data.merma ? ' · merma registrada' : ''}`.replace('  ', ' '), 'success')
    router.push(salonHref(account.area_id))
  }

  return (
    <Modal open={open} onClose={onClose} title="Cancelar esta mesa" size="sm">
      <div className={styles.body} data-restaurante="">
        <p className={styles.lead}>Esta mesa se cancela y queda libre. No se cobra nada.</p>
        {sent && (
          <>
            <p className={styles.hint}>Ya mandó pedidos a cocina: allá se van a ver tachados.</p>
            <label className={styles.field}><span>¿Por qué se cancela?</span>
              <textarea className={styles.textarea} value={motivo} maxLength={MOTIVO_MAX} onChange={e => setMotivo(e.target.value)} placeholder="Ej.: el cliente se fue" />
            </label>
            <OpcionMerma key={String(open)} inicial={preparado} onChange={setMerma} />
          </>
        )}
        <div className={styles.row}>
          <button type="button" className={styles.ghost} onClick={onClose} disabled={busy}>No, volver</button>
          <button type="button" className={`${styles.primary} ${styles.danger}`} onClick={() => { void confirm() }} disabled={busy || (sent && motivo.trim() === '')}>Sí, cancelar mesa</button>
        </div>
      </div>
    </Modal>
  )
}
