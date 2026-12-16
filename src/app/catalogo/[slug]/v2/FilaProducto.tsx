'use client'

import Link from 'next/link'
import { ImageOff } from 'lucide-react'
import { fmtBs, fmtUsd } from '@/lib/catalog/v2'
import { rutaFicha } from '@/lib/catalog/nav'
import { useEnlaceV2 } from './enlaces'
import type { ProductoV2 } from '@/types/catalogo-v2'
import { ControlCantidad } from './ControlCantidad'
import { FotoProducto } from './FotoProducto'
import styles from './producto.module.css'

export interface FilaProductoProps {
  producto:    ProductoV2
  tasa:        number
  telefono:    string
  /** catalog_price_display='usd_total_bs': el producto va solo en $ (el Bs va en los totales). */
  bsSoloTotal: boolean
  /** 'fila' = teléfono (se vuelve tarjeta A desde 1024 px); 'tarjeta' = tarjeta A en todo ancho ("Los más pedidos"). */
  forma?:      'fila' | 'tarjeta'
  /** Primeras fotos del primer pantallazo: sin lazy. */
  prioridad?:  boolean
}

/**
 * Fila de producto (B · Mostrador rápido): foto 76 px; arriba el nombre (2 líneas) a todo el ancho; abajo el precio —$ protagonista
 * y Bs secundario, SIEMPRE en dos líneas, el mismo patrón en todas las filas— y el control a su derecha. Como el control vive
 * en la fila del precio, "+" y "− N +" nunca le quitan ancho al nombre.
 * El nombre es el enlace a la ficha y cubre toda la fila (el control queda por encima). Sin estrellas ni sellos inventados.
 */
export function FilaProducto({ producto: p, tasa, telefono, bsSoloTotal, forma = 'fila', prioridad = false }: FilaProductoProps) {
  const href = useEnlaceV2()
  const conPrecio = p.precioUsd > 0 && p.estado !== 'consultar'
  const unidad = p.porPeso ? '/kg' : ''
  return (
    <article className={`${forma === 'tarjeta' ? styles.tarjeta : styles.fila} ${p.estado === 'agotado' ? styles.apagado : ''}`}
      data-peso={p.porPeso ? '' : undefined}>
      <div className={styles.foto}>
        {p.foto ? (
          <FotoProducto src={p.foto} prioridad={prioridad} />
        ) : (
          <ImageOff size={24} strokeWidth={1.5} className={styles.sinFoto} aria-hidden="true" />
        )}
      </div>
      <div className={styles.info}>
        <h3 className={styles.nombre}>
          <Link href={href(rutaFicha(p.id))} prefetch={false} className={styles.enlace} data-catalog-card>{p.nombre}</Link>
        </h3>
        <div className={styles.precioBloque}>
          {conPrecio ? (
            <p className={styles.precio} data-testid="precio-fila">
              <span className={styles.usd}>{fmtUsd(p.precioUsd)}{unidad}</span>
              {!bsSoloTotal && <span className={styles.bs}>{fmtBs(p.precioUsd, tasa)}{unidad}</span>}
            </p>
          ) : (
            <p className={styles.precioNota}>Precio a consultar</p>
          )}
          {p.pocas && p.estado === 'disponible' && <p className={styles.pocas}>Quedan pocas</p>}
          {p.estado === 'agotado' && <p className={styles.agotadoTexto}>Agotado hoy</p>}
        </div>
      </div>
      <div className={styles.control}>
        <ControlCantidad producto={p} telefono={telefono} />
      </div>
    </article>
  )
}
