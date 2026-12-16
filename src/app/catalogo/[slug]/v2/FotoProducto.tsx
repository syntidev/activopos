'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { esRecorte } from '@/lib/imagen-recorte'

interface Props {
  src:        string
  /** Clase del <img> (el marco cuadrado lo pone el contenedor). */
  className?: string
  prioridad?: boolean
}

/**
 * Foto de producto del catálogo 360 — UN solo tratamiento: marco cuadrado fijo y `object-fit: cover` (llena el marco).
 * Solo si la imagen es un recorte (PNG/WebP con fondo transparente) pasa a `contain` sobre el fondo de la tarjeta:
 * `data-recorte="si"` lo decide el CSS. La detección es la misma de la Carta (lib/imagen-recorte).
 */
export function FotoProducto({ src, className, prioridad = false }: Props) {
  const ref = useRef<HTMLImageElement>(null)
  const [recorte, setRecorte] = useState(false)

  const revisar = useCallback((): void => {
    const img = ref.current
    if (img && img.complete && img.naturalWidth > 0) setRecorte(esRecorte(img))
  }, [])

  // La imagen puede haber cargado antes de hidratar (caché): se revisa también al montar.
  useEffect(() => { revisar() }, [revisar, src])

  return (
    <img
      ref={ref}
      src={src}
      alt=""
      className={className}
      data-recorte={recorte ? 'si' : undefined}
      onLoad={revisar}
      loading={prioridad ? 'eager' : 'lazy'}
      decoding="async"
    />
  )
}
