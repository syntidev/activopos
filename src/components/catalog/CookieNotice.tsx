'use client'

import { useEffect, useRef, useState } from 'react'
import { useCatalogHref } from './CatalogLinks'
import styles from './CookieNotice.module.css'

const KEY = 'activopos:cookies-ok:'

/** Aviso de cookies discreto: una vez por visitante y catálogo (localStorage), no bloquea nada. */
export function CookieNotice({ slug }: { slug: string }) {
  const href = useCatalogHref(slug)
  const [show, setShow] = useState(false)
  const barra = useRef<HTMLDivElement>(null)
  useEffect(() => {
    try { setShow(!localStorage.getItem(KEY + slug)) } catch { setShow(false) }
  }, [slug])
  // El pie necesita saber cuánto espacio tapa el aviso (desde el borde inferior de la pantalla) para no dejar contenido detrás.
  useEffect(() => {
    const el = barra.current
    if (!show || !el) return
    const root = document.documentElement
    const medir = (): void => { root.style.setProperty('--cookie-notice-h', `${Math.ceil(window.innerHeight - el.getBoundingClientRect().top)}px`) }
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    window.addEventListener('resize', medir)
    return () => { ro.disconnect(); window.removeEventListener('resize', medir); root.style.removeProperty('--cookie-notice-h') }
  }, [show])
  if (!show) return null
  const ok = (): void => {
    try { localStorage.setItem(KEY + slug, '1') } catch { /* sin storage: reaparece, no bloquea */ }
    setShow(false)
  }
  return (
    <div ref={barra} className={styles.bar} role="region" aria-label="Aviso de cookies" data-testid="cookie-notice">
      <p className={styles.text}>
        Usamos cookies propias para que el sitio funcione y medir visitas. <a href={href('/privacidad#cookies')}>Más info</a>
      </p>
      <button type="button" className={styles.ok} onClick={ok}>Entendido</button>
    </div>
  )
}
