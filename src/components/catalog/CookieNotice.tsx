'use client'

import { useEffect, useState } from 'react'
import { useCatalogHref } from './CatalogLinks'
import styles from './CookieNotice.module.css'

const KEY = 'activopos:cookies-ok:'

/** Aviso de cookies discreto: una vez por visitante y catálogo (localStorage), no bloquea nada. */
export function CookieNotice({ slug }: { slug: string }) {
  const href = useCatalogHref(slug)
  const [show, setShow] = useState(false)
  useEffect(() => {
    try { setShow(!localStorage.getItem(KEY + slug)) } catch { setShow(false) }
  }, [slug])
  if (!show) return null
  const ok = (): void => {
    try { localStorage.setItem(KEY + slug, '1') } catch { /* sin storage: reaparece, no bloquea */ }
    setShow(false)
  }
  return (
    <div className={styles.bar} role="region" aria-label="Aviso de cookies" data-testid="cookie-notice">
      <p className={styles.text}>
        Usamos cookies propias para que el sitio funcione y medir visitas. <a href={href('/privacidad#cookies')}>Más info</a>
      </p>
      <button type="button" className={styles.ok} onClick={ok}>Entendido</button>
    </div>
  )
}
