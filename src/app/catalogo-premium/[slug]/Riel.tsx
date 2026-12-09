'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import styles from './Riel.module.css'

interface Props {
  /** Qué se desliza, para los aria-label de las flechas ("deportes", "marcas"). */
  nombre:    string
  /** Define las columnas (grid-auto-columns) y el espacio entre tarjetas. */
  className: string
  children:  ReactNode
}

/** Fila deslizable con scroll-snap; las flechas solo salen si no cabe y el puntero es fino. */
export function Riel({ nombre, className, children }: Props) {
  const pista = useRef<HTMLDivElement>(null)
  const [bordes, setBordes] = useState({ antes: false, despues: false })

  useEffect(() => {
    const el = pista.current
    if (!el) return
    const medir = (): void => {
      const antes = el.scrollLeft > 1
      const despues = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setBordes(b => (b.antes === antes && b.despues === despues ? b : { antes, despues }))
    }
    medir()
    el.addEventListener('scroll', medir, { passive: true })
    const observer = new ResizeObserver(medir)
    observer.observe(el)
    return () => { el.removeEventListener('scroll', medir); observer.disconnect() }
  }, [children])

  // El suavizado sale de scroll-behavior en CSS, así respeta "reducir movimiento".
  const mover = (sentido: 1 | -1): void => {
    const el = pista.current
    el?.scrollBy({ left: sentido * el.clientWidth * 0.8 })
  }

  return (
    <div className={styles.marco}>
      <div ref={pista} className={`${styles.pista} ${className}`}>{children}</div>
      {(bordes.antes || bordes.despues) && (
        <>
          <button type="button" className={`${styles.flecha} ${styles.anterior}`} onClick={() => mover(-1)} aria-disabled={!bordes.antes} aria-label={`Ver ${nombre} anteriores`}>
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button type="button" className={`${styles.flecha} ${styles.siguiente}`} onClick={() => mover(1)} aria-disabled={!bordes.despues} aria-label={`Ver más ${nombre}`}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </>
      )}
    </div>
  )
}
