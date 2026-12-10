'use client'

import { useEffect, useRef } from 'react'
import { ArrowUpDown, SlidersHorizontal } from 'lucide-react'
import { SORT_OPTIONS, type CatalogSort } from '@/lib/catalog/useCatalogUrlState'
import styles from './BarraFiltros.module.css'

export interface ChipDeporte { slug: string; label: string; total: number }

interface Props {
  deportes:     ChipDeporte[]
  activo:       string | null
  onDeporte:    (slug: string) => void
  orden:        CatalogSort
  onOrden:      (v: CatalogSort) => void
  /** Filtros activos dentro del panel. */
  activos:      number
  panelAbierto: boolean
  onFiltros:    () => void
}

/** Barra única de la Tienda: deportes en una línea deslizable, orden y "Filtros". Fija bajo el header. */
export function BarraFiltros({ deportes, activo, onDeporte, orden, onOrden, activos, panelAbierto, onFiltros }: Props) {
  const pista = useRef<HTMLDivElement>(null)

  // El chip activo (llegado por URL o menú) queda a la vista sin mover la página.
  useEffect(() => {
    const track = pista.current
    const chip = track?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!track || !chip) return
    const t = track.getBoundingClientRect(), c = chip.getBoundingClientRect()
    if (c.left < t.left || c.right > t.right) track.scrollLeft += c.left - t.left - (t.width - c.width) / 2
  }, [activo])

  return (
    <div className={styles.barra} data-testid="tienda-barra">
      <div ref={pista} className={styles.pista} {...(deportes.length > 0 && { role: 'group', 'aria-label': '¿Qué practicas?' })}>
        {deportes.map(d => (
          <button key={d.slug} type="button" className={styles.chip} aria-pressed={activo === d.slug} onClick={() => onDeporte(d.slug)}>
            {d.label}
            <span className={styles.cuenta}>{d.total}</span>
          </button>
        ))}
      </div>
      <div className={styles.acciones}>
        <label className={styles.orden}>
          <ArrowUpDown size={16} aria-hidden="true" />
          <select className={styles.ordenSelect} value={orden} aria-label="Ordenar productos" data-testid="catalog-sort"
            onChange={e => onOrden(SORT_OPTIONS.find(o => o.value === e.target.value)?.value ?? '')}>
            {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <button type="button" className={styles.filtros} onClick={onFiltros} aria-expanded={panelAbierto} aria-label="Filtros">
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span className={styles.filtrosTexto}>Filtros</span>
          {activos > 0 && <span className={styles.badge} data-testid="filtros-activos">{activos}</span>}
        </button>
      </div>
    </div>
  )
}
