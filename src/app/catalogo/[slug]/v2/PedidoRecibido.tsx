'use client'

import { ClipboardCheck, MessageCircle, X } from 'lucide-react'
import { fmtBs, fmtUsd } from '@/lib/catalog/v2'
import type { PedidoRecibidoV2 } from '@/types/catalogo-v2'
import styles from './pedido.module.css'

interface Props {
  pedido:     PedidoRecibidoV2
  onCerrar:   () => void
}

/**
 * Tarjeta persistente tras enviar: "Pedido N.º #### recibido · pendiente de pago". El número es el real del servidor y la
 * tarjeta sobrevive a volver de WhatsApp y a recargar (localStorage, 24 h). Nunca "¡Gracias por tu compra!": aún no hay compra.
 */
export function PedidoRecibido({ pedido, onCerrar }: Props) {
  return (
    <section className={styles.recibido} aria-labelledby="pedido-recibido-t" data-testid="pedido-recibido">
      <ClipboardCheck size={22} className={styles.recibidoIcono} aria-hidden="true" />
      <div className={styles.recibidoTexto}>
        <h2 id="pedido-recibido-t" className={styles.recibidoTitulo}>
          Pedido N.º <span data-testid="pedido-numero">{pedido.numero}</span> recibido · pendiente de pago
        </h2>
        <p className={styles.recibidoMonto}>
          Total {fmtUsd(pedido.totalUsd)} · {fmtBs(pedido.totalUsd, pedido.tasa)}
        </p>
        <p className={styles.recibidoNota}>
          {pedido.whatsapp
            ? 'El negocio confirma tu pedido y el pago por WhatsApp.'
            : 'Guarda este número: el negocio coordina contigo el pago y la entrega.'}
        </p>
        {pedido.whatsapp && (
          <a className={styles.recibidoWa} href={pedido.whatsapp} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={16} aria-hidden="true" />Abrir WhatsApp otra vez
          </a>
        )}
      </div>
      <button type="button" className={styles.recibidoCerrar} onClick={onCerrar} aria-label={`Ocultar el pedido ${pedido.numero}`}>
        <X size={18} aria-hidden="true" />
      </button>
    </section>
  )
}
