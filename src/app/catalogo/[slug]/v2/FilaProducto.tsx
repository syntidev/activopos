'use client'

import Link from 'next/link'
import { ImageOff } from 'lucide-react'
import { fmtBs, fmtUsd } from '@/lib/catalog/v2'
import type { ProductoV2 } from '@/types/catalogo-v2'
import { ControlCantidad } from './ControlCantidad'
import styles from './producto.module.css'

export interface FilaProductoProps {
  producto:    ProductoV2
  slug:        string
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
 * Fila de producto (B · Mostrador rápido): foto 76 px, nombre a 2 líneas, "$X · Bs. Y" en una línea y el control a la derecha.
 * El nombre es el enlace a la ficha y cubre toda la fila (el control queda por encima). Sin estrellas ni sellos inventados.
 */
export function FilaProducto({ producto: p, slug, tasa, telefono, bsSoloTotal, forma = 'fila', prioridad = false }: FilaProductoProps) {
  const conPrecio = p.precioUsd > 0 && p.estado !== 'consultar'
  const unidad = p.porPeso ? '/kg' : ''
  return (
    <article className={`${forma === 'tarjeta' ? styles.tarjeta : styles.fila} ${p.estado === 'agotado' ? styles.apagado : ''}`}>
      <div className={styles.foto}>
        {p.foto ? (
          <img src={p.foto} alt="" loading={prioridad ? 'eager' : 'lazy'} decoding="async" />
        ) : (
          <ImageOff size={24} strokeWidth={1.5} className={styles.sinFoto} aria-hidden="true" />
        )}
      </div>
      <div className={styles.info}>
        <h3 className={styles.nombre}>
          <Link href={`/catalogo/${slug}/p/${p.id}`} prefetch={false} className={styles.enlace}>{p.nombre}</Link>
        </h3>
        {conPrecio ? (
          <p className={styles.precio}>
            <span className={styles.usd}>{fmtUsd(p.precioUsd)}{unidad}</span>
            {!bsSoloTotal && (
              <>
                <span className={styles.sep} aria-hidden="true"> · </span>
                <span className={styles.bs}>{fmtBs(p.precioUsd, tasa)}{unidad}</span>
              </>
            )}
          </p>
        ) : (
          <p className={styles.precioNota}>Precio a consultar</p>
        )}
        {p.pocas && p.estado === 'disponible' && <p className={styles.pocas}>Quedan pocas</p>}
      </div>
      <div className={styles.control}>
        <ControlCantidad producto={p} slug={slug} telefono={telefono} />
      </div>
    </article>
  )
}
