'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Clock, Search } from 'lucide-react'
import styles from './CatalogSearch.module.css'

export interface SearchHit { id: number; name: string; href: string; priceUsd: number; priceBs: number | null }

const RECENT_KEY = 'catalog-recent:'
const DEBOUNCE_MS = 250

function readRecent(slug: string): string[] {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(RECENT_KEY + slug) ?? '[]')
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, 6) : []
  } catch { return [] }
}

function remember(slug: string, q: string): void {
  const term = q.trim()
  if (term.length < 2) return
  try { sessionStorage.setItem(RECENT_KEY + slug, JSON.stringify([term, ...readRecent(slug).filter(r => r !== term)].slice(0, 6))) } catch { /* sin recientes */ }
}

/** Barra de escritorio (≥1024 px), siempre a la vista; "/" la enfoca. */
export function CatalogSearchBar({ value, onChange, onEnter, placeholder = 'Buscar productos' }: { value: string; onChange: (v: string) => void; onEnter?: (e: React.KeyboardEvent) => void; placeholder?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (e.key !== '/' || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return
      if (!ref.current?.offsetParent) return
      e.preventDefault()
      ref.current.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <label className={styles.bar} data-testid="catalog-search-desktop">
      <Search size={16} aria-hidden="true" />
      <input ref={ref} type="search" value={value} onChange={e => onChange(e.target.value)} onKeyDown={onEnter} placeholder={placeholder} aria-label="Buscar en el catálogo" />
      <kbd className={styles.kbd}>/</kbd>
    </label>
  )
}

/** Búsqueda móvil a pantalla completa: resultados en vivo (250 ms) y búsquedas recientes de la sesión. */
export function CatalogSearchOverlay({ slug, value, onChange, hits, onClose, placeholder = 'Buscar productos' }: {
  placeholder?: string
  slug: string; value: string; onChange: (v: string) => void; hits: SearchHit[]; onClose: () => void
}) {
  const [text, setText] = useState(value)
  const [recent, setRecent] = useState<string[]>([])
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => { setRecent(readRecent(slug)) }, [slug])

  // El overlay solo ENVÍA lo que se teclea en él. En escritorio está montado pero oculto: si reenviara su estado, borraría la barra.
  const lastSent = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const send = (v: string): void => { clearTimeout(timer.current); lastSent.current = v; onChangeRef.current(v) }
  const type = (v: string): void => { setText(v); clearTimeout(timer.current); timer.current = setTimeout(() => send(v), DEBOUNCE_MS) }
  useEffect(() => () => clearTimeout(timer.current), [])
  // Valor cambiado desde fuera (la barra, un chip): se refleja aquí sin pisar lo que se está tecleando en el overlay.
  useEffect(() => {
    if (value === lastSent.current) return
    clearTimeout(timer.current)
    lastSent.current = value
    setText(value)
  }, [value])

  const settled = value.trim()
  const close = (): void => { remember(slug, text); send(text); onClose() }
  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label="Buscar productos" data-testid="catalog-search-overlay">
      <div className={styles.head}>
        <button type="button" className={styles.back} onClick={close} aria-label="Cerrar búsqueda">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <input className={styles.input} type="search" autoFocus value={text} onChange={e => type(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') close() }}
          placeholder={placeholder} aria-label="Buscar en el catálogo" enterKeyHint="search" />
      </div>
      <div className={styles.body}>
        {!settled ? (
          recent.length > 0 && (
            <ul className={styles.list} aria-label="Búsquedas recientes">
              {recent.map(r => (
                <li key={r}><button type="button" className={styles.recent} onClick={() => { setText(r); send(r) }}><Clock size={16} aria-hidden="true" />{r}</button></li>
              ))}
            </ul>
          )
        ) : hits.length === 0 ? (
          <p className={styles.empty}>Sin resultados para “{settled}”.</p>
        ) : (
          <ul className={styles.list}>
            {hits.slice(0, 30).map(h => (
              <li key={h.id}>
                <Link href={h.href} className={styles.hit} data-catalog-card onClick={() => remember(slug, text)}>
                  <span className={styles.name}>{h.name}</span>
                  {h.priceUsd > 0 && (
                    <span className={styles.price}>
                      <b>${h.priceUsd.toFixed(2)}</b>
                      {h.priceBs !== null && h.priceBs > 0 &&<small>Bs. {h.priceBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
