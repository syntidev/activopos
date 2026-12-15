'use client'

import { forwardRef, type ReactNode } from 'react'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import styles from './catalogoV2.module.css'

interface Props {
  id:        string
  titulo:    string
  /** Cantidad mostrada junto al título (productos de la categoría). */
  cantidad?: number
  /** Columnas máximas (regla sellada: toda lista de productos va en AdaptiveGrid). */
  max:       { mobile: number; tablet: number; desktop: number; wide?: number }
  /** 'filas' = lista del mostrador (filas a todo el ancho en teléfono); 'tarjetas' = grilla de tarjetas A. */
  tipo:      'filas' | 'tarjetas'
  children:  ReactNode
}

/** Sección de la página larga: título + productos en AdaptiveGrid. El id es el ancla de las pestañas (scroll-spy). */
export const Seccion = forwardRef<HTMLElement, Props>(function Seccion({ id, titulo, cantidad, max, tipo, children }, ref) {
  return (
    <section id={id} ref={ref} data-seccion={id} className={styles.seccion} aria-labelledby={`${id}-t`}>
      <h2 id={`${id}-t`} className={styles.seccionTitulo}>
        {titulo}
        {cantidad !== undefined && <span className={styles.seccionCant}>{cantidad}</span>}
      </h2>
      <AdaptiveGrid max={max} className={tipo === 'filas' ? styles.gridFilas : styles.gridTarjetas}>
        {children}
      </AdaptiveGrid>
    </section>
  )
})
