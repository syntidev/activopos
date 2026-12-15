'use client'

import Link from 'next/link'
import { PlatformCredit } from '@/components/catalog/PlatformCredit'
import styles from './catalogoV2.module.css'

export interface EnlacePie { id: string; etiqueta: string; ruta: string; accion: 'buscar' | 'info' | 'kit' | null }

interface Props {
  slug:        string
  nombre:      string
  razonSocial: string | null
  /** Ya filtrados por navPara('pie', …) en el servidor (lib/catalog/nav.ts, fuente única). */
  enlaces:     EnlacePie[]
  onBuscar:    () => void
  onInfo:      () => void
}

/** Pie del catálogo 360: enlaces de lib/catalog/nav.ts (nunca rutas a mano) + crédito de plataforma. */
export function Pie({ slug, nombre, razonSocial, enlaces, onBuscar, onInfo }: Props) {
  const href = (ruta: string): string => `/catalogo/${slug}${ruta}`
  return (
    <footer className={styles.pie}>
      <p className={styles.pieNombre}>{razonSocial ?? nombre}</p>
      <nav aria-label="Pie del catálogo">
        <ul className={styles.pieLista}>
          {enlaces.filter(l => l.accion !== 'kit').map(l => (
            <li key={l.id}>
              {l.accion === 'buscar' || l.accion === 'info' ? (
                <button type="button" className={styles.pieEnlace} onClick={l.accion === 'buscar' ? onBuscar : onInfo}>{l.etiqueta}</button>
              ) : (
                <Link href={href(l.ruta)} prefetch={false} className={styles.pieEnlace}>{l.etiqueta}</Link>
              )}
            </li>
          ))}
        </ul>
      </nav>
      <PlatformCredit slug={slug} />
    </footer>
  )
}
