'use client'

import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import styles from './SectionHeader.module.css'

interface Props {
  title:       string
  icon?:       LucideIcon
  /** "Ver todos" como link... */
  allHref?:    string
  /** ...o como acción sobre la misma página. */
  onViewAll?:  () => void
  /** `h1` cuando es el título de la página. */
  nivel?:      'h1' | 'h2'
}

/** Encabezado único de las secciones de la portada. */
export function SectionHeader({ title, icon: Icon, allHref, onViewAll, nivel: Titulo = 'h2' }: Props) {
  return (
    <div className={styles.encabezado}>
      <Titulo className={styles.titulo}>
        {Icon && <Icon size={18} aria-hidden="true" />}
        {title}
      </Titulo>
      {allHref && <Link href={allHref} className={styles.verTodos}>Ver todos →</Link>}
      {!allHref && onViewAll && <button type="button" className={styles.verTodos} onClick={onViewAll}>Ver todos →</button>}
    </div>
  )
}
