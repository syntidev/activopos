'use client'

import { useEffect, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui'
import type { KredixEnvioFila } from '@/types/kredix'
import { fechaCorta, textoFinanciado } from '@/lib/kredix/plan'
import styles from './Kredix.module.css'

const TEXTO: Record<KredixEnvioFila['estado'], { v: 'success' | 'warning' | 'danger' | 'neutral'; t: string }> = {
  enviado: { v: 'success', t: 'En Kredix' }, pendiente: { v: 'neutral', t: 'Se enviará a Kredix' },
  error: { v: 'warning', t: 'Kredix: reintentando' }, rechazado: { v: 'danger', t: 'Kredix: rechazado' },
}
const EVENTO: Record<string, string> = { devolucion: 'Devolución', anulacion: 'Anulación' }

const fmtUsd = (n: number): string => `$${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * Ficha de la venta (Historial): estado de su envío a Kredix y de sus devoluciones. Nada si la venta no fue a Kredix o no hay puente.
 * Venta financiada con plan (adenda v1.2): «Financiado por Kredix · N cuotas» y, si Kredix ya respondió, sus cuotas con fecha.
 */
export function KredixEnvioBadge({ saleId }: { saleId: number }) {
  const [envios, setEnvios] = useState<KredixEnvioFila[]>([])
  useEffect(() => {
    let vivo = true
    fetch(`/api/integraciones/kredix/ventas/${saleId}`).then(r => r.ok ? r.json() as Promise<{ envios: KredixEnvioFila[] }> : null)
      .then(j => { if (vivo) setEnvios(j?.envios ?? []) }).catch(() => {})
    return () => { vivo = false }
  }, [saleId])
  if (envios.length === 0) return null
  return (
    <div className={styles.badgeVenta} data-testid="kredix-badge-venta">
      {envios.map(e => (
        <span key={e.id} className={styles.badges}>
          <Badge variant={TEXTO[e.estado].v} size="sm">{e.tipo === 'evento' ? `${EVENTO[e.subtipo] ?? 'Evento'}: ` : e.subtipo === 'credito' ? `${textoFinanciado(e.plan?.numero_cuotas)} · ` : ''}{TEXTO[e.estado].t}</Badge>
          {e.url && <a className={styles.enlace} href={e.url} target="_blank" rel="noopener noreferrer">Ver en Kredix <ExternalLink size={12} aria-hidden="true" /></a>}
          {e.plan?.cuotas && (
            <span className={styles.resultadoMeta} data-testid="kredix-badge-cuotas">
              {e.plan.cuotas.map(c => `${c.numero}) ${fmtUsd(c.monto_usd)} · ${fechaCorta(c.vence)}`).join('  ')}
            </span>
          )}
        </span>
      ))}
    </div>
  )
}
