'use client'

import { useEffect, useState } from 'react'
import { useToast } from '@/components/ui/Toast'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { cyclesFor } from '@/lib/plan-limits'
import styles from './invoices.module.css'

interface Props {
  invoiceId:    number
  invoiceLabel: string
  action:       'approve' | 'reject'
  onClose:      () => void
  onDone:       () => void
}

type Plan  = 'gratis' | 'negocio_activo'
type Ciclo = 'mensual' | 'trimestral' | 'semestral' | 'anual'

export function InvoiceReviewModal({ invoiceId, invoiceLabel, action, onClose, onDone }: Props) {
  const { toast } = useToast()
  const [notes, setNotes]           = useState('')
  const [plan, setPlan]             = useState<Plan>('negocio_activo')
  const [ciclo, setCiclo]           = useState<Ciclo>('mensual')
  const [submitting, setSubmitting] = useState(false)
  // Cliente con precio heredado ($19): las etiquetas de ciclo muestran su tabla, no la vigente.
  // null = todavía no se sabe (cargando o falló): no se muestra ninguna tabla ni se puede aprobar (nunca se cae a la tabla nueva).
  const [legacy, setLegacy]           = useState<boolean | null>(null)
  const [legacyError, setLegacyError] = useState(false)
  useEffect(() => {
    if (action !== 'approve') return // rechazar no depende del precio
    const ctrl = new AbortController()
    setLegacy(null)
    setLegacyError(false)
    fetch(`/api/admin/invoices/${invoiceId}`, { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { invoice?: { business?: { legacy_price?: unknown } } }) => {
        const v = j.invoice?.business?.legacy_price
        if (typeof v !== 'boolean') throw new Error('respuesta sin legacy_price')
        setLegacy(v)
      })
      .catch(() => { if (!ctrl.signal.aborted) setLegacyError(true) })
    return () => ctrl.abort()
  }, [invoiceId, action])
  const CICLOS = legacy === null ? null : cyclesFor('negocio_activo', legacy)
  const sinPrecio = action === 'approve' && legacy === null
  const monto = (k: Ciclo): string => (CICLOS ? `$${CICLOS[k].totalAmount}` : 'precio no disponible')

  async function handleConfirm() {
    if (sinPrecio) return
    setSubmitting(true)
    try {
      const res = await fetch(`/api/admin/invoices/${invoiceId}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          action,
          notes,
          // Al aprobar, el plan/ciclo elegido activa la suscripción del tenant.
          ...(action === 'approve'
            ? { plan, ...(plan === 'negocio_activo' ? { ciclo } : {}) }
            : {}),
        }),
      })
      if (!res.ok) { toast('Error al procesar la factura.', 'error'); return }
      toast(action === 'approve' ? 'Factura aprobada.' : 'Factura rechazada.', 'success')
      onDone()
    } catch {
      toast('Error de conexión.', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={action === 'approve' ? 'Aprobar factura' : 'Rechazar factura'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button
            variant={action === 'approve' ? 'primary' : 'danger'}
            onClick={() => void handleConfirm()}
            loading={submitting}
            disabled={sinPrecio}
          >
            {action === 'approve' ? 'Confirmar aprobación' : 'Confirmar rechazo'}
          </Button>
        </>
      }
    >
      <p className={styles.modalText}>Factura <strong>{invoiceLabel}</strong></p>

      {action === 'approve' && (
        <>
          <div className={styles.fieldGroup}>
            <label className={styles.label} htmlFor="review-plan">Plan a activar</label>
            <select
              id="review-plan"
              className={styles.select}
              value={plan}
              onChange={e => setPlan(e.target.value as Plan)}
            >
              <option value="negocio_activo">Negocio Activo</option>
              <option value="gratis">Gratis</option>
            </select>
          </div>
          {plan === 'negocio_activo' && (
            <div className={styles.fieldGroup}>
              <label className={styles.label} htmlFor="review-ciclo">Ciclo de facturación</label>
              <select
                id="review-ciclo"
                className={styles.select}
                value={ciclo}
                onChange={e => setCiclo(e.target.value as Ciclo)}
                disabled={sinPrecio}
              >
                <option value="mensual">Mensual ({monto('mensual')} · 1 mes)</option>
                <option value="trimestral">Trimestral ({monto('trimestral')} · 3 meses)</option>
                <option value="semestral">Semestral ({monto('semestral')} · 6 meses)</option>
                <option value="anual">Anual ({monto('anual')} · 12 meses)</option>
              </select>
            </div>
          )}
          {legacyError && (
            <p className={styles.errorText} role="alert" data-testid="review-precio-error">
              No se pudo cargar el precio de este cliente. No se puede aprobar hasta que cargue: cierra y vuelve a abrir.
            </p>
          )}
        </>
      )}

      <div className={styles.fieldGroup}>
        <label className={styles.label} htmlFor="review-notes">Notas (opcional)</label>
        <textarea
          id="review-notes"
          className={styles.textarea}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Motivo, referencia adicional, etc."
        />
      </div>
    </Modal>
  )
}
