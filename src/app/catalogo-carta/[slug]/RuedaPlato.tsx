'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { esRecorte } from '@/lib/imagen-recorte'
import styles from './carta.module.css'

/**
 * Plato sobre la rueda (ley D). Con foto cuadrada: cuadro carbón de siempre. Con PNG/WebP recortado: sin cuadro,
 * el plato sale de la rueda con sombra (la "fusión" aprobada por Carlos el 2026-12-14). La decisión la toma la propia imagen.
 */
export function RuedaPlato({ children }: { children: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null)
  const [recorte, setRecorte] = useState(false)

  const revisar = useCallback(() => {
    const img = caja.current?.querySelector('img')
    if (img && img.complete && img.naturalWidth > 0) setRecorte(esRecorte(img))
  }, [])

  // La imagen puede haber cargado antes de hidratar (caché): se revisa también al montar.
  useEffect(() => { revisar() }, [revisar])

  return (
    <div className={styles.rueda}>
      <div ref={caja} className={styles.ruedaFoto} data-recorte={recorte ? 'si' : undefined} onLoadCapture={revisar}>
        {children}
      </div>
    </div>
  )
}
