'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { desplazamiento } from './hooks'
import styles from './catalogoV2.module.css'

interface Props {
  items:  Array<{ id: string; nombre: string }>
  activa: string | null
  onIr:   (id: string) => void
}

/**
 * Pestañas de categoría fijas bajo el encabezado (teléfono) o chips (computador). Son enlaces a las anclas de la misma página:
 * funcionan sin JS; con JS, el desplazamiento es suave y la pestaña activa la decide el scroll-spy de CatalogoV2.
 */
export function Pestanas({ items, activa, onIr }: Props) {
  const pista = useRef<HTMLDivElement>(null)
  // Indicio de que hay más chips: desvanecido en el borde por donde sigue la pista (izquierda, derecha o ambos).
  const [bordes, setBordes] = useState({ izq: false, der: false })
  const medir = useCallback((): void => {
    const t = pista.current
    if (!t) return
    const izq = t.scrollLeft > 1
    const der = t.scrollLeft + t.clientWidth < t.scrollWidth - 1
    setBordes(b => (b.izq === izq && b.der === der ? b : { izq, der }))
  }, [])
  useEffect(() => {
    medir()
    window.addEventListener('resize', medir)
    return () => window.removeEventListener('resize', medir)
  }, [medir, items.length])

  // La pestaña activa queda siempre a la vista dentro de la pista horizontal.
  useEffect(() => {
    const el = activa ? pista.current?.querySelector<HTMLElement>(`[data-ancla="${activa}"]`) : null
    const track = pista.current
    if (!el || !track) return
    const izq = el.offsetLeft - track.clientWidth / 2 + el.clientWidth / 2
    track.scrollTo({ left: Math.max(0, izq), behavior: desplazamiento() })
  }, [activa])

  if (items.length < 2) return null
  return (
    <nav className={styles.pestanas} aria-label="Categorías">
      <div ref={pista} className={styles.pestanasPista} onScroll={medir} data-testid="pestanas-pista"
        data-mas-izq={bordes.izq ? '' : undefined} data-mas-der={bordes.der ? '' : undefined}>
        {items.map(it => (
          <a
            key={it.id}
            href={`#${it.id}`}
            data-ancla={it.id}
            className={`${styles.pestana} ${activa === it.id ? styles.pestanaActiva : ''}`}
            aria-current={activa === it.id ? 'true' : undefined}
            onClick={e => { e.preventDefault(); onIr(it.id) }}
          >
            {it.nombre}
          </a>
        ))}
      </div>
    </nav>
  )
}
