'use client'

import { useEffect, useRef, useState } from 'react'
import { MessageCircle, Search, SlidersHorizontal, X } from 'lucide-react'
import { whatsappUrl } from '@/lib/whatsapp-message'
import { SORT_OPTIONS, clip, type CatalogSort } from '@/lib/catalog/useCatalogUrlState'
import styles from './CatalogListExtras.module.css'

export interface FilterChip { key: string; label: string; onRemove: () => void }

/** "Mostrando 40 de 212" + filtros activos removibles. */
export function CatalogListStatus({ shown, total, chips, onClear }: { shown: number; total: number; chips: FilterChip[]; onClear: () => void }) {
  const prev = useRef({ shown, total })
  const [aviso, setAviso] = useState('')
  useEffect(() => {
    const p = prev.current
    prev.current = { shown, total }
    setAviso(total === p.total && shown > p.shown ? `Se cargaron ${shown - p.shown} productos más` : '')
  }, [shown, total])
  return (
    <div className={styles.status}>
      <span className={styles.srOnly} aria-live="polite" data-testid="catalog-announce">{aviso}</span>
      {total > 0 && <p className={styles.count} data-testid="catalog-count">Mostrando {shown} de {total}</p>}
      {chips.length > 0 && (
        <div className={styles.chips} role="group" aria-label="Filtros aplicados">
          {chips.map(c => (
            <button key={c.key} type="button" className={styles.chip} onClick={c.onRemove} aria-label={`Quitar filtro: ${c.label}`}>
              {c.label}<X size={14} aria-hidden="true" />
            </button>
          ))}
          <button type="button" className={styles.clear} onClick={onClear}>Limpiar todo</button>
        </div>
      )}
    </div>
  )
}

/** Sin resultados: categorías que sí tienen productos y WhatsApp con la búsqueda ya escrita. */
export function CatalogNoResults({ query, categories, onPick, phone }: {
  query: string; categories: Array<{ name: string; count: number }>; onPick: (name: string) => void; phone: string | null
}) {
  const q = clip(query.trim())
  const top = [...categories].filter(c => c.count > 0).sort((a, b) => b.count - a.count).slice(0, 3)
  const text = q ? `Hola, busqué "${q}" en su catálogo y no lo encontré. ¿Lo tienen?` : 'Hola, no encontré lo que busco en su catálogo. ¿Me ayudan?'
  const waHref = whatsappUrl(phone, text) // null = teléfono no válido: no se muestra el botón
  return (
    <div className={styles.none} data-testid="catalog-no-results">
      <Search size={40} strokeWidth={1.25} aria-hidden="true" />
      <p className={styles.noneTitle}>{q ? `No encontramos “${q}”` : 'No encontramos productos con esos filtros'}</p>
      {top.length > 0 && (
        <div className={styles.noneCats}>
          {top.map(c => <button key={c.name} type="button" className={styles.chip} onClick={() => onPick(c.name)}>{c.name} ({c.count})</button>)}
        </div>
      )}
      {waHref && (
        <a className={styles.wa} href={waHref} target="_blank" rel="noopener noreferrer">
          <MessageCircle size={18} aria-hidden="true" /><span>¿No lo ves? Pregúntanos</span>
        </a>
      )}
    </div>
  )
}

const FAST_UP_PX = 24

/** Móvil: filtros y orden fijos arriba al bajar; se ocultan al subir rápido (arriba del todo ya están los originales). */
export function CatalogStickyBar({ getScroller, getAnchor, orden, onOrden, onFilters }: {
  getScroller: () => HTMLElement | null; getAnchor: () => HTMLElement | null; orden: CatalogSort; onOrden: (v: CatalogSort) => void; onFilters: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const get = useRef({ getScroller, getAnchor })
  get.current = { getScroller, getAnchor }
  useEffect(() => {
    const scroller = get.current.getScroller()
    if (!scroller) return
    let last = scroller.scrollTop
    const onScroll = (): void => {
      const y = scroller.scrollTop
      const delta = y - last
      last = y
      if (y < 320 || delta < -FAST_UP_PX) { setVisible(false); return }
      if (delta <= 0) return
      const anchor = get.current.getAnchor()
      if (ref.current) ref.current.style.top = `${anchor ? Math.max(0, anchor.getBoundingClientRect().bottom) : 0}px`
      setVisible(true)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <div ref={ref} className={`${styles.sticky} ${visible ? styles.stickyOn : ''}`} data-testid="catalog-sticky-bar" data-visible={visible} aria-hidden={!visible}>
      <button type="button" className={styles.stickyBtn} onClick={onFilters} tabIndex={visible ? 0 : -1}><SlidersHorizontal size={16} aria-hidden="true" />Filtros</button>
      <select className={styles.stickyBtn} value={orden} tabIndex={visible ? 0 : -1} aria-label="Ordenar productos (barra fija)"
        onChange={e => onOrden(SORT_OPTIONS.find(o => o.value === e.target.value)?.value ?? '')}>
        {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}
