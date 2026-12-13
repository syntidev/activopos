'use client'

import { useEffect } from 'react'

/** Dispara la celebración de la meta una sola vez al entrar a la sección. Sin JS o con movimiento reducido todo queda asentado y visible. */
export default function Celebracion(): null {
  useEffect(() => {
    const meta = document.querySelector<HTMLElement>('[data-meta]')
    if (!meta || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    meta.dataset.fiesta = 'espera'
    const observador = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return
      meta.dataset.fiesta = 'va'
      observador.disconnect()
    }, { threshold: 0.3 })
    observador.observe(meta)
    return () => observador.disconnect()
  }, [])
  return null
}
