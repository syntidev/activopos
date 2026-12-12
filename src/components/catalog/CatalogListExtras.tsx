'use client'

import { useEffect, useRef, useState } from 'react'
import { MessageCircle, Search, X } from 'lucide-react'
import { whatsappUrl } from '@/lib/whatsapp-message'
import { clip } from '@/lib/catalog/useCatalogUrlState'
import styles from './CatalogListExtras.module.css'

export interface FilterChip { key: string; label: string; onRemove: () => void }

/** "Mostrando 40 de 212" (salvo `hideCount`: lo pone el título) + filtros activos removibles. */
export function CatalogListStatus({ shown, total, chips, onClear, hideCount = false }: { shown: number; total: number; chips: FilterChip[]; onClear: () => void; hideCount?: boolean }) {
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
      {total > 0 && !hideCount && <p className={styles.count} data-testid="catalog-count">Mostrando {shown} de {total}</p>}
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
