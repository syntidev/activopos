'use client'

import Link from 'next/link'
import { Minus, Plus, Bell, MessageCircle } from 'lucide-react'
import { useCart, WEIGHT_STEP } from '../CartContext'
import { WEIGHT_STEP_CATALOGO_V2, fmtKg, redondearKg } from '@/lib/catalog/v2'
import { normalizePhone } from '@/lib/utils'
import { rutaFicha } from '@/lib/catalog/nav'
import { useEnlaceV2 } from './enlaces'
import type { ProductoV2 } from '@/types/catalogo-v2'
import styles from './producto.module.css'

interface Props {
  producto: ProductoV2
  /** Solo dígitos; vacío = el negocio no tiene WhatsApp ("Avísame"/"Consultar" no se muestran). */
  telefono: string
}

const waTexto = (telefono: string, texto: string): string =>
  `https://wa.me/${normalizePhone(telefono)}?text=${encodeURIComponent(texto)}`

/**
 * Control de la fila/tarjeta: "+" (44 px, borde del color de marca) que pasa a "− N +" relleno.
 * Por peso: "− 0,5 kg +" (paso WEIGHT_STEP_CATALOGO_V2, cantidad decimal; el pedido la valida en el servidor). Con tallas/colores, "+" abre la ficha.
 * Agotado: "Agotado hoy" + "Avísame" (WhatsApp). Sin precio o "bajo pedido": "Consultar" (WhatsApp).
 */
export function ControlCantidad({ producto: p, telefono }: Props) {
  const { cart, addToCart, updateCartQty } = useCart()
  const href = useEnlaceV2()
  const enCarrito = cart.find(i => i.product_id === p.id && i.variant_id === undefined)?.qty ?? 0
  const qty = p.porPeso ? redondearKg(enCarrito) : enCarrito
  const paso = p.porPeso ? WEIGHT_STEP_CATALOGO_V2 : 1
  const lleno = p.tope !== null && redondearKg(qty + paso) > p.tope
  // CartContext mueve las líneas por peso en pasos del POS (WEIGHT_STEP = 0,1 kg): 0,5 kg = 5 pasos.
  const pasos = (kg: number): number => (p.porPeso ? Math.round(kg / WEIGHT_STEP) : kg)

  if (p.estado === 'descontinuado') {
    return <span className={styles.estadoNota}>No disponible</span>
  }

  if (p.estado === 'agotado') {
    return (
      <div className={styles.agotado}>
        <span className={styles.agotadoTexto}>Agotado hoy</span>
        {telefono && (
          <a className={styles.avisame} href={waTexto(telefono, `Hola, avísame cuando vuelva a haber: ${p.nombre}`)}
            target="_blank" rel="noopener noreferrer" aria-label={`Avísame cuando vuelva ${p.nombre}`}>
            <Bell size={16} aria-hidden="true" />Avísame
          </a>
        )}
      </div>
    )
  }

  if (p.estado === 'consultar') {
    return telefono ? (
      <a className={styles.consultar} href={waTexto(telefono, `Hola, quiero consultar: ${p.nombre}`)}
        target="_blank" rel="noopener noreferrer" aria-label={`Consultar ${p.nombre} por WhatsApp`}>
        <MessageCircle size={16} aria-hidden="true" />Consultar
      </a>
    ) : <span className={styles.estadoNota}>Consultar</span>
  }

  if (p.conVariantes) {
    return (
      <Link href={href(rutaFicha(p.id))} className={styles.mas} aria-label={`Elegir opciones de ${p.nombre}`}>
        <Plus size={20} strokeWidth={2.5} aria-hidden="true" />
      </Link>
    )
  }

  if (qty <= 0) {
    return (
      <button
        type="button"
        className={styles.mas}
        disabled={lleno}
        aria-label={`Agregar ${p.porPeso ? fmtKg(paso) + ' de ' : ''}${p.nombre}`}
        onClick={() => addToCart({ product_id: p.id, name: p.nombre, qty: paso, price_usd: p.precioUsd, image_url: p.foto, by_weight: p.porPeso || undefined })}
      >
        <Plus size={20} strokeWidth={2.5} aria-hidden="true" />
      </button>
    )
  }

  return (
    <div className={styles.paso} role="group" aria-label={`Cantidad de ${p.nombre}`}>
      <button type="button" className={styles.pasoBtn} aria-label={`Quitar ${p.porPeso ? fmtKg(paso) : 'uno'} de ${p.nombre}`}
        onClick={() => updateCartQty(p.id, undefined, -pasos(Math.min(paso, qty)))}>
        <Minus size={18} strokeWidth={2.5} aria-hidden="true" />
      </button>
      <output className={styles.pasoNum} aria-live="polite">{p.porPeso ? fmtKg(qty) : qty}</output>
      <button type="button" className={styles.pasoBtn} aria-label={`Agregar ${p.porPeso ? fmtKg(paso) : 'uno'} más de ${p.nombre}`}
        disabled={lleno} onClick={() => updateCartQty(p.id, undefined, pasos(paso))}>
        <Plus size={18} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  )
}
