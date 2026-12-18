'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, TabletSmartphone, X } from 'lucide-react'
import styles from './SuccessTicketPanel.module.css'
import { buildWhatsAppMessage } from '@/lib/whatsapp-message'
import { ComprobanteActions } from '@/components/comprobante/ComprobanteActions'
import { PriceModeSwitch } from './PriceModeSwitch'
import type { PriceMode } from '@/lib/pos'
import { PasaTableta, pedirTokenOpinion } from '@/components/opinion/PasaTableta'
import type { OpinionTokenRespuesta } from '@/types/opinion'

type PosMode = 'ticket' | 'invoice'

export interface SaleItemForPanel {
  name:      string
  /** Talla de la línea; se anexa al nombre en el comprobante y en el mensaje de WhatsApp. */
  variant_label?: string
  qty:       number
  price_usd: number
}

export interface SaleSummary {
  id:             number
  ticket_number:  string
  status:         'paid' | 'pending' | 'quote' | 'credit'
  total_usd:      number
  total_bs:       number
  due_date:       string | null
  payment_method: string
  rate:           number
  items:          SaleItemForPanel[]
  /** Modo de precio con el que se cobró; se muestra en solo lectura. */
  price_mode?:    PriceMode
  /** Descuento por pago en divisa aplicado en el cobro (el total ya lo trae descontado). */
  descuento_divisa_usd?: number
  /** Puente Kredix: «Registrado en Kredix», «Se enviará a Kredix»… (solo si la venta se envió a Kredix). */
  kredix_mensaje?: string
}

interface Props {
  sale:         SaleSummary
  businessName: string
  onClose:      () => void
}

function buildWhatsappMessage(sale: SaleSummary, businessName: string): string {
  const isCredit = sale.status === 'credit'
  const due = sale.due_date
    ? new Date(sale.due_date + 'T00:00:00').toLocaleDateString('es-VE', {
        day: '2-digit', month: 'short', year: 'numeric',
      })
    : null

  return buildWhatsAppMessage({
    kind:          'comprobante',
    audience:      'client',
    businessName,
    orderNumber:   sale.ticket_number,
    lines:         sale.items.map(i => ({ name: i.variant_label ? `${i.name} (${i.variant_label})` : i.name, qty: i.qty, subtotalUsd: i.qty * i.price_usd })),
    totalUsd:      sale.total_usd,
    rate:          sale.rate,
    paymentMethod: isCredit ? 'Crédito' : sale.payment_method,
    notes:         isCredit
      ? `Crédito registrado${due ? `, vence ${due}` : ''}. Saldo pendiente: $${sale.total_usd.toFixed(2)}.`
      : sale.descuento_divisa_usd ? `Descuento pago en divisa −$${sale.descuento_divisa_usd.toFixed(2)}` : null,
  })
}

export function SuccessTicketPanel({ sale, businessName, onClose }: Props) {
  const [posMode, setPosMode] = useState<PosMode>('ticket')
  // Opinión del cliente: el botón solo aparece si el negocio la tiene activa y la venta está cobrada (el token ya viene listo).
  const [opinion, setOpinion] = useState<OpinionTokenRespuesta | null>(null)
  const [tableta, setTableta] = useState(false)

  useEffect(() => {
    if (sale.status !== 'paid') return
    let vivo = true
    void pedirTokenOpinion({ sale: sale.id }).then(r => { if (vivo) setOpinion(r) })
    return () => { vivo = false }
  }, [sale.id, sale.status])

  useEffect(() => {
    fetch('/api/config/business')
      .then(r => r.ok ? r.json() : null)
      .then((j: { ok: boolean; business?: { pos_mode?: PosMode } } | null) => {
        if (j?.business?.pos_mode) setPosMode(j.business.pos_mode)
      })
      .catch(() => {})
  }, [])

  const isCredit = sale.status === 'credit'
  const totalUsd = `$${sale.total_usd.toFixed(2)}`
  const totalBs  = `Bs. ${sale.total_bs.toLocaleString('es-VE', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`

  return (
    <AnimatePresence>
      <motion.div
        className={styles.overlay}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
      >
        <motion.div
          className={styles.card}
          initial={{ scale: 0.82, opacity: 0, y: 20 }}
          animate={{ scale: 1,    opacity: 1, y: 0  }}
          exit={{    scale: 0.93, opacity: 0, y: 10 }}
          transition={{ type: 'spring', stiffness: 350, damping: 28, delay: 0.05 }}
          role="dialog"
          aria-modal="true"
          aria-label={isCredit ? 'Crédito registrado' : 'Venta registrada'}
        >
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={16} strokeWidth={2} aria-hidden="true" />
          </button>

          {/* ── Animated check icon ── */}
          <div className={styles.iconWrap} aria-hidden="true">
            <svg className={styles.checkSvg} viewBox="0 0 48 48" fill="none">
              <circle
                className={styles.checkCircle}
                cx="24" cy="24" r="20"
                stroke="var(--success)"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              <path
                className={styles.checkMark}
                d="M14 24.5L21 31.5L34 17"
                stroke="var(--success)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          {/* ── Heading ── */}
          <h2 className={styles.heading}>
            {isCredit ? 'Crédito registrado' : '¡Venta registrada!'}
          </h2>
          <p className={styles.ticketNum}>{sale.ticket_number}</p>
          {sale.price_mode && <PriceModeSwitch mode={sale.price_mode} readOnly />}

          {/* ── Totals ── */}
          <div className={styles.totals}>
            <span className={styles.totalUsd}>{totalUsd}</span>
            <span className={styles.totalBs}>{totalBs}</span>
            {sale.descuento_divisa_usd ? (
              <span className={styles.totalBs} data-testid="success-dd">
                Descuento pago en divisa −${sale.descuento_divisa_usd.toFixed(2)} · Bs. {(sale.descuento_divisa_usd * sale.rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            ) : null}
            {sale.payment_method && (
              <span className={styles.paymentPill}>{sale.payment_method}</span>
            )}
            {sale.kredix_mensaje && (
              <span className={styles.dueDateLine} data-testid="success-kredix">{sale.kredix_mensaje}</span>
            )}
            {isCredit && sale.due_date && (
              <span className={styles.dueDateLine}>
                Vence:{' '}
                {new Date(sale.due_date + 'T00:00:00').toLocaleDateString('es-VE', {
                  day: '2-digit', month: 'short', year: 'numeric',
                })}
              </span>
            )}
          </div>

          {/* ── Actions ── */}
          <div className={styles.actions}>
            {/* Comprobante (POS, Modo Caja y Mesas): imprimir/reimprimir, WhatsApp e imagen PNG con la marca del negocio. */}
            <ComprobanteActions
              saleId={sale.id}
              factura={posMode === 'invoice'}
              whatsappMensaje={buildWhatsappMessage(sale, businessName)}
            />

            {opinion && (
              <button type="button" className={styles.btnTableta} onClick={() => setTableta(true)} data-testid="pasa-tableta-abrir">
                <TabletSmartphone size={16} strokeWidth={2} aria-hidden="true" />
                <span>Pásale la tableta</span>
              </button>
            )}

            <button
              type="button"
              className={styles.btnNew}
              onClick={onClose}
              autoFocus
            >
              <span>Nueva venta</span>
              <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </motion.div>
      </motion.div>
      {tableta && opinion && <PasaTableta datos={opinion} onCerrar={() => { setTableta(false); setOpinion(null) }} />}
    </AnimatePresence>
  )
}
