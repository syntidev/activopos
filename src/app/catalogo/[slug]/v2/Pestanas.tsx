'use client'

import { useEffect, useRef } from 'react'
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

  // La pestaña activa queda siempre a la vista dentro de la pista horizontal.
  useEffect(() => {
    const el = activa ? pista.current?.querySelector<HTMLElement>(`[data-ancla="${activa}"]`) : null
    const track = pista.current
    if (!el || !track) return
    const izq = el.offsetLeft - track.clientWidth / 2 + el.clientWidth / 2
    track.scrollTo({ left: Math.max(0, izq), behavior: 'smooth' })
  }, [activa])

  if (items.length < 2) return null
  return (
    <nav className={styles.pestanas} aria-label="Categorías">
      <div ref={pista} className={styles.pestanasPista}>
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
