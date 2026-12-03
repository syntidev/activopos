'use client'

import { useEffect, useRef, useState,type CSSProperties, type ReactNode } from 'react'

interface Props {
  src:       string
  /** Texto alternativo (la Carta lo usa para fotos de platos y logo). Sin él la imagen es decorativa, como siempre. */
  alt?:      string
  className: string
  fallback:  ReactNode
  loading?:  'lazy' | 'eager'
  /** Slides/portadas: object-position dinámico (punto de enfoque); dato de contenido, no estilo de diseño. */
  style?:    CSSProperties
  /** "high" en la primera imagen de la pantalla. */
  fetchPriority?: 'high' | 'low' | 'auto'
  // Opcionales — el grid principal de productos anima un fade-in on-load
  // (opacity:0 → clase agregada en onLoad/ya-cacheada); el resto de usos
  // (Landing Sections) los omite y se comporta igual que antes.
  onLoad?: (img: HTMLImageElement) => void
  imgRef?: (img: HTMLImageElement | null) => void
  /** No pide la imagen hasta que entra en pantalla (cards fuera de la primera fila). */
  defer?: boolean
}

// Reemplaza el ícono nativo de imagen rota por un fallback elegante (mismo
// criterio que ya usan las cards de producto/colección) — data de prueba con
// paths que 404 mostraba el ícono feo del navegador. `fallback` es JSX libre
// para que cada sección use su propio patrón (letra+fondo, textura, etc).
export function ImgWithFallback({ src, alt = '', className, fallback, loading, style, fetchPriority, onLoad, imgRef, defer = false }: Props) {
  const [broken, setBroken] = useState(false)
  // defer: sin src hasta que el hueco entra en pantalla. loading="lazy" solo no alcanza: Chromium adelanta miles de píxeles.
  const [near, setNear] = useState(!defer)
  const node = useRef<HTMLImageElement | null>(null)
  useEffect(() => {
    const el = node.current
    if (near || !el) return
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { setNear(true); io.disconnect() } })
    io.observe(el)
    return () => io.disconnect()
  }, [near])

  if (broken || !src) return <>{fallback}</>

  return (
    <img
      src={near ? src : undefined}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
      style={style}
      fetchPriority={fetchPriority}
      aria-hidden={alt ? undefined : 'true'}
      onError={() => setBroken(true)}
      onLoad={onLoad ? e => onLoad(e.currentTarget) : undefined}
      // Páginas server-renderizadas: el <img src> ya está en el HTML inicial,
      // así que el navegador dispara el fetch (y su error 404) ANTES de que
      // React hidrate y conecte onError — el evento nativo se pierde y la
      // imagen rota se queda ahí para siempre. Al momento de conectar el ref
      // el elemento YA existe con su resultado resuelto: complete=true +
      // naturalWidth=0 es la firma de "ya falló", se detecta acá en vez de
      // depender solo del evento.
      ref={img => {
        node.current = img
        if (!img?.getAttribute('src')) return // aún diferida: sin src, complete=true no significa nada
        if (img.complete && img.naturalWidth === 0) setBroken(true)
        imgRef?.(img)
      }}
    />
  )
}
