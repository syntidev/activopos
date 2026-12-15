'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import styles from './carta.module.css'

/** Lado del lienzo de muestra: basta para leer las 4 esquinas sin costo. */
const MUESTRA = 24
/** Una esquina con alfa por debajo de esto cuenta como transparente. */
const ALFA_TRANSPARENTE = 16

/**
 * ¿La foto viene recortada (fondo transparente)? Mira las 4 esquinas en un lienzo chico.
 * Las fotos salen de /storage del mismo dominio, así que el lienzo no queda "contaminado". Si algo falla → false (cuadro de siempre).
 */
function esRecorte(img: HTMLImageElement): boolean {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = MUESTRA
    canvas.height = MUESTRA
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.drawImage(img, 0, 0, MUESTRA, MUESTRA)
    const esquinas: ReadonlyArray<readonly [number, number]> = [[0, 0], [MUESTRA - 1, 0], [0, MUESTRA - 1], [MUESTRA - 1, MUESTRA - 1]]
    return esquinas.filter(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3] < ALFA_TRANSPARENTE).length >= 3
  } catch {
    return false
  }
}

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
