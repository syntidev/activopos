'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import styles from './Pestanas.module.css'

interface FilaScrollProps {
  children: ReactNode
  ariaLabel?: string
  /** Fondo detrás del degradado de los bordes (por defecto, el de la tarjeta). */
  className?: string
}

/**
 * Una sola fila con scroll horizontal, snap, sin barra visible y un degradado en cada borde
 * que solo aparece cuando hay más contenido hacia ese lado. Base de Pestanas y de los filtros.
 */
export function FilaScroll({ children, ariaLabel, className }: FilaScrollProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [bordes, setBordes] = useState({ ini: false, fin: false })

  const medir = useCallback(() => {
    const el = ref.current
    if (!el) return
    const ini = el.scrollLeft > 1
    const fin = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setBordes(prev => (prev.ini === ini && prev.fin === fin ? prev : { ini, fin }))
  }, [])

  useEffect(() => {
    medir()
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [medir, children])

  return (
    <div className={[styles.fila, className ?? ''].join(' ')} data-ini={bordes.ini} data-fin={bordes.fin}>
      <div ref={ref} className={styles.scroll} onScroll={medir} role="group" aria-label={ariaLabel} data-scroll="ok">
        {children}
      </div>
    </div>
  )
}

export interface PestanaItem { id: string; label: string }

interface PestanasProps {
  items: PestanaItem[]
  valor: string
  onChange: (id: string) => void
  ariaLabel: string
}

/** Más de este número de pestañas, en móvil pasan a un <select> nativo. */
export const MAX_PESTANAS_MOVIL = 5

/**
 * Pestañas: scroll horizontal con la activa siempre visible. En móvil, si hay más de 5,
 * se muestra un <select> nativo estilizado (misma API, mismo `onChange`).
 */
export function Pestanas({ items, valor, onChange, ariaLabel }: PestanasProps) {
  const lista = useRef<HTMLDivElement>(null)
  const comoSelect = items.length > MAX_PESTANAS_MOVIL

  useEffect(() => {
    const activa = lista.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    activa?.scrollIntoView({ inline: 'center', block: 'nearest' })
  }, [valor])

  return (
    <div className={styles.pestanas} data-select={comoSelect}>
      <div ref={lista} className={styles.lista}>
        <FilaScroll ariaLabel={ariaLabel}>
          <div role="tablist" aria-label={ariaLabel} className={styles.tablist}>
            {items.map(it => (
              <button
                key={it.id}
                type="button"
                role="tab"
                aria-selected={it.id === valor}
                className={styles.tab}
                onClick={() => onChange(it.id)}
              >
                {it.label}
              </button>
            ))}
          </div>
        </FilaScroll>
      </div>
      {comoSelect && (
        <select className={styles.select} value={valor} onChange={e => onChange(e.target.value)} aria-label={ariaLabel}>
          {items.map(it => <option key={it.id} value={it.id}>{it.label}</option>)}
        </select>
      )}
    </div>
  )
}
