'use client'

import { useEffect, useRef, useState } from 'react'
import { useCobroFlags } from './CobroFlags'
import Link from 'next/link'
import { ArrowLeft, Clock, Search } from 'lucide-react'
import type { ReactNode } from 'react'
import { MensajeBusqueda } from './SinResultados'
import { borrarRecientes, leerRecientes, recordarBusqueda } from '@/lib/catalog/search-recientes'
import styles from './CatalogSearch.module.css'

export interface SearchHit { id: number; name: string; href: string; priceUsd: number; priceBs: number | null }

/** Búsquedas recientes (con "Borrar") y categorías populares: se muestran con la casilla vacía. */
function PanelBusqueda({ recent, populares, onPick, onClear }: { recent: string[]; populares: string[]; onPick: (t: string) => void; onClear: () => void }) {
  if (recent.length === 0 && populares.length === 0) return null
  return (
    <div data-testid="search-panel">
      {recent.length > 0 && (
        <>
          <div className={styles.panelHead}>
            <span>Búsquedas recientes</span>
            <button type="button" className={styles.borrar} onClick={onClear} data-testid="search-clear-recent">Borrar</button>
          </div>
          <ul className={styles.list} aria-label="Búsquedas recientes">
            {recent.map(r => (
              <li key={r}><button type="button" className={styles.recent} onClick={() => onPick(r)}><Clock size={16} aria-hidden="true" />{r}</button></li>
            ))}
          </ul>
        </>
      )}
      {populares.length > 0 && (
        <>
          <div className={styles.panelHead}><span>Populares</span></div>
          <div className={styles.chips} role="group" aria-label="Populares">
            {populares.map(t => <button key={t} type="button" className={styles.chip} onClick={() => onPick(t)}>{t}</button>)}
          </div>
        </>
      )}
    </div>
  )
}

const DEBOUNCE_MS = 250

/** Barra de escritorio (≥1024 px), siempre a la vista; "/" la enfoca. Con la casilla vacía despliega recientes y populares. */
export function CatalogSearchBar({ value, onChange, onEnter, placeholder = 'Buscar productos', slug, populares = [], sinResultados = null }: {
  value: string; onChange: (v: string) => void; onEnter?: (e: React.KeyboardEvent) => void; placeholder?: string; slug?: string; populares?: string[]
  /** Estado "sin resultados" para el desplegable (solo se pasa cuando la búsqueda no encontró nada). */
  sinResultados?: ReactNode
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [abierto, setAbierto] = useState(false)
  const [recent, setRecent] = useState<string[]>([])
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
  const panel = !!slug && abierto && !value.trim()
  const sin = abierto && !!value.trim() && !!sinResultados
  const pick = (t: string): void => { onChange(t); setAbierto(false); ref.current?.blur() }
  return (
    <label className={styles.bar} data-testid="catalog-search-desktop">
      <Search size={16} aria-hidden="true" />
      <input ref={ref} type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label="Buscar en el catálogo"
        onFocus={() => { if (slug) setRecent(leerRecientes(slug)); setAbierto(true) }}
        onBlur={() => { setAbierto(false); if (slug) recordarBusqueda(slug, value) }}
        onKeyDown={e => { if (e.key === 'Enter' && slug) recordarBusqueda(slug, value); onEnter?.(e) }} />
      <kbd className={styles.kbd}>/</kbd>
      {sin && <div className={styles.dropdown} onMouseDown={e => e.preventDefault()}>{sinResultados}</div>}
      {panel && (
        <div className={styles.dropdown} onMouseDown={e => e.preventDefault()}>
          <PanelBusqueda recent={recent} populares={populares} onPick={pick} onClear={() => { borrarRecientes(slug); setRecent([]) }} />
        </div>
      )}
    </label>
  )
}

/** Búsqueda móvil a pantalla completa: resultados en vivo (250 ms) y búsquedas recientes de la sesión. */
export function CatalogSearchOverlay({ slug, value, onChange, hits, onClose, placeholder = 'Buscar productos', populares = [], correccion, sinResultados = null }: {
  placeholder?: string
  /** Categorías con más productos (chips "Populares"). */
  populares?: string[]
  /** La API corrigió el texto: aviso "Mostrando resultados para …" y enlace para buscar exacto. */
  correccion?: { de: string; a: string; onExacto: () => void } | null
  /** Estado "sin resultados" completo (mensaje, categorías, parecidos, WhatsApp); sin él queda el texto simple. */
  sinResultados?: ReactNode
  slug: string; value: string; onChange: (v: string) => void; hits: SearchHit[]; onClose: () => void
}) {
  const { bsSoloTotal } = useCobroFlags()
  const [text, setText] = useState(value)
  const [recent, setRecent] = useState<string[]>([])
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => { setRecent(leerRecientes(slug)) }, [slug])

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
  const close = (): void => { recordarBusqueda(slug, text); send(text); onClose() }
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
          <PanelBusqueda recent={recent} populares={populares} onPick={t => { setText(t); send(t) }} onClear={() => { borrarRecientes(slug); setRecent([]) }} />
        ) : hits.length === 0 ? (
          sinResultados ?? <p className={styles.empty}>Sin resultados para “{settled}”.</p>
        ) : (
          <>
          {correccion && <MensajeBusqueda query={settled} correccion={correccion} />}
          <ul className={styles.list}>
            {hits.slice(0, 30).map(h => (
              <li key={h.id}>
                <Link href={h.href} className={styles.hit} data-catalog-card onClick={() => recordarBusqueda(slug, text)}>
                  <span className={styles.name}>{h.name}</span>
                  {h.priceUsd > 0 && (
                    <span className={styles.price}>
                      <b>${h.priceUsd.toFixed(2)}</b>
                      {!bsSoloTotal && h.priceBs !== null && h.priceBs > 0 &&<small>Bs. {h.priceBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          </>
        )}
      </div>
    </div>
  )
}
