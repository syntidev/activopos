'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import styles from './TituloTienda.module.css'

/** Miga sin `onClick` ni `href` = la página actual. */
export interface Miga { label: string; href?: string; onClick?: () => void }

interface Props {
  migas:     Miga[]
  titulo:    string
  total:     number
  mostrados: number
}

/** Migas + título que dice qué se está viendo ("Running · Mujer — 23 productos") + "Mostrando X de Y". */
export function TituloTienda({ migas, titulo, total, mostrados }: Props) {
  return (
    <>
      <nav aria-label="Ruta de navegación">
        <ol className={styles.migas}>
          {migas.map((m, i) => (
            <li key={`${m.label}-${i}`} className={styles.miga}>
              {i > 0 && <ChevronRight size={12} aria-hidden="true" />}
              {m.href ? <Link href={m.href} className={styles.enlace}>{m.label}</Link>
                : m.onClick ? <button type="button" className={styles.enlace} onClick={m.onClick}>{m.label}</button>
                : <span aria-current="page">{m.label}</span>}
            </li>
          ))}
        </ol>
      </nav>
      <div className={styles.fila}>
        <h1 className={styles.titulo}>{titulo} — {total} {total === 1 ? 'producto' : 'productos'}</h1>
        {total > 0 && <p className={styles.mostrados} data-testid="catalog-count">Mostrando {mostrados} de {total}</p>}
      </div>
    </>
  )
}
