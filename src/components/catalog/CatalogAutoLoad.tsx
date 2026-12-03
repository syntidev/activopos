'use client'

import { useEffect, useRef, type ElementType } from 'react'
import styles from './CatalogAutoLoad.module.css'

const SKELETONS = 4

/**
 * Carga automática, justo debajo de la grilla: pinta tarjetas esqueleto en otra grilla igual (mismo componente, clases y alto que la
 * card real) y pide la siguiente tanda cuando están a ~1 pantalla del final del contenedor que scrollea.
 */
export function CatalogAutoLoad({ shown, total, onMore, getRoot, Grid = 'div', gridClassName, cardClassName, mediaClassName }: {
  shown: number; total: number; onMore: () => void; getRoot: () => HTMLElement | null
  Grid?: ElementType; gridClassName: string; cardClassName: string; mediaClassName: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const cb = useRef({ onMore, getRoot })
  cb.current = { onMore, getRoot }
  const pending = shown < total

  // Se re-observa tras cada tanda: si los esqueletos siguen cerca, el observer avisa de nuevo.
  useEffect(() => {
    const el = ref.current
    if (!pending || !el) return
    const real = el.parentElement?.querySelector<HTMLElement>('[data-catalog-card]')?.closest('article')
    if (real) el.querySelectorAll<HTMLElement>('[data-testid="catalog-skeleton"]').forEach(s => { s.style.height = `${real.offsetHeight}px` })
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      io.disconnect()
      cb.current.onMore()
    }, { root: cb.current.getRoot(), rootMargin: '0px 0px 100% 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [shown, pending])

  if (!pending) return null
  return (
    <div ref={ref} aria-hidden="true">
      <Grid className={gridClassName}>
        {Array.from({ length: Math.min(SKELETONS, total - shown) }, (_, i) => (
          <div key={i} className={`${cardClassName} ${styles.skeleton}`} data-testid="catalog-skeleton">
            <div className={`${mediaClassName} ${styles.block}`} />
            <div className={styles.lines}><span className={styles.line} /><span className={styles.line} /></div>
          </div>
        ))}
      </Grid>
    </div>
  )
}
