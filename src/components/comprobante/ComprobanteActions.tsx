'use client'

import { useCallback, useEffect, useState } from 'react'
import { Download, MessageCircle, Printer, Share2 } from 'lucide-react'
import { Button } from '@/components/ui'
import {
  comprobanteWhatsappUrl, downloadComprobanteImage, fetchComprobante, printComprobante,
  renderComprobanteImage, shareComprobanteImage, whatsappBlockedReason,
} from '@/lib/comprobante'
import type { ComprobanteTicket } from '@/lib/comprobante'
import { whatsappPickChatUrl, whatsappUrl } from '@/lib/whatsapp-message'
import styles from './ComprobanteActions.module.css'

interface ComprobanteActionsProps {
  saleId: number
  /** Historial: la venta ya se imprimió al cobrar; esta copia sale con "REIMPRESIÓN". */
  reimpresion?: boolean
  /**
   * Panel de éxito del cobro (POS, Modo Caja, Mesas): mensaje propio (con el vencimiento del crédito o el descuento en
   * divisa) y, sin teléfono del cliente, WhatsApp abre el selector de chat en vez de quedar apagado (lo que ya hacía el POS).
   */
  whatsappMensaje?: string
  /** Modo factura del negocio: "Imprimir" abre la factura (PDF) en vez del ticket. */
  factura?: boolean
}

type Busy = 'print' | 'image' | null

/** En el móvil la imagen se COMPARTE (Web Share con archivo → directo a WhatsApp) si el navegador lo permite. */
function puedeCompartirArchivos(): boolean {
  try {
    if (typeof window === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false
    if (!window.matchMedia('(pointer: coarse)').matches) return false
    return navigator.canShare({ files: [new File([new Blob([''], { type: 'image/png' })], 'x.png', { type: 'image/png' })] })
  } catch {
    return false
  }
}

/**
 * Acciones del comprobante de venta: imprimir (QZ / navegador), enviar por WhatsApp e imagen PNG (compartir en el
 * móvil, descargar en el escritorio). Compartido por Pedidos→Cobrar, el Historial y el panel de éxito del cobro.
 */
export function ComprobanteActions({ saleId, reimpresion = false, whatsappMensaje, factura = false }: ComprobanteActionsProps) {
  const [ticket, setTicket]   = useState<ComprobanteTicket | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy]       = useState<Busy>(null)
  const [status, setStatus]   = useState<{ ok: boolean; text: string } | null>(null)
  const [compartir, setCompartir] = useState(false)

  const [png, setPng] = useState<Blob | null>(null)

  useEffect(() => { setCompartir(puedeCompartirArchivos()) }, [])

  // Para compartir: el PNG se dibuja apenas llega el comprobante, así el toque abre la hoja de compartir sin esperas.
  useEffect(() => {
    if (!ticket || !compartir) { setPng(null); return }
    let cancelled = false
    renderComprobanteImage(ticket).then(b => { if (!cancelled) setPng(b) }).catch(() => { if (!cancelled) setPng(null) })
    return () => { cancelled = true }
  }, [ticket, compartir])

  useEffect(() => {
    let cancelled = false
    setTicket(null)
    setLoadError(null)
    fetchComprobante(saleId)
      .then(t => { if (!cancelled) setTicket(t) })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'No se pudo leer el comprobante.')
      })
    return () => { cancelled = true }
  }, [saleId])

  const handlePrint = useCallback(async () => {
    setStatus(null)
    if (factura) {
      window.open(`/api/sales/${saleId}/invoice`, '_blank')
      return
    }
    setBusy('print')
    const r = await printComprobante(saleId, { reimpresion })
    setStatus({ ok: r.ok, text: r.message })
    setBusy(null)
  }, [saleId, reimpresion, factura])

  const handleImage = useCallback(async () => {
    if (!ticket) return
    setBusy('image')
    setStatus(null)
    try {
      if (compartir) {
        const r = await shareComprobanteImage(ticket, png)
        if (r === 'shared') { setStatus({ ok: true, text: 'Imagen enviada.' }); return }
        if (r === 'cancelled') return
      }
      await downloadComprobanteImage(ticket)
      setStatus({ ok: true, text: 'Imagen descargada.' })
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : 'No se pudo generar la imagen.' })
    } finally {
      setBusy(null)
    }
  }, [ticket, compartir, png])

  const waBlocked = ticket ? whatsappBlockedReason(ticket) : null
  const waUrl = whatsappMensaje !== undefined
    ? (ticket && !waBlocked ? whatsappUrl(ticket.sale.client_phone, whatsappMensaje) : null) ?? whatsappPickChatUrl(whatsappMensaje)
    : ticket && !waBlocked ? comprobanteWhatsappUrl(ticket) : null

  return (
    <div className={styles.root} data-testid="comprobante-acciones">
      <div className={styles.actions}>
        <Button
          variant="primary"
          leftIcon={<Printer size={16} aria-hidden="true" />}
          loading={busy === 'print'}
          onClick={handlePrint}
        >
          {factura ? 'Imprimir factura' : 'Imprimir'}
        </Button>
        <Button
          variant="secondary"
          leftIcon={<MessageCircle size={16} aria-hidden="true" />}
          disabled={!waUrl}
          onClick={() => { if (waUrl) window.open(waUrl, '_blank', 'noopener,noreferrer') }}
        >
          WhatsApp
        </Button>
        <Button
          variant="secondary"
          leftIcon={compartir ? <Share2 size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
          loading={busy === 'image'}
          disabled={!ticket}
          onClick={handleImage}
          data-testid="comprobante-imagen"
        >
          {compartir ? 'Enviar imagen' : 'Descargar imagen'}
        </Button>
      </div>

      {loadError && <p className={styles.error} role="alert">{loadError}</p>}
      {!loadError && ticket && waBlocked && whatsappMensaje === undefined && <p className={styles.hint}>WhatsApp no disponible: {waBlocked}</p>}
      {status && (
        <p className={status.ok ? styles.ok : styles.error} role="status">{status.text}</p>
      )}
    </div>
  )
}
