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
}

/** Encabezado único de las secciones de la portada. */
export function SectionHeader({ title, icon: Icon, allHref, onViewAll }: Props) {
  return (
    <div className={styles.encabezado}>
      <h2 className={styles.titulo}>
        {Icon && <Icon size={18} aria-hidden="true" />}
        {title}
      </h2>
      {allHref && <Link href={allHref} className={styles.verTodos}>Ver todos →</Link>}
      {!allHref && onViewAll && <button type="button" className={styles.verTodos} onClick={onViewAll}>Ver todos →</button>}
    </div>
  )
}
