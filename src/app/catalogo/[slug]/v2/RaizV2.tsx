import type { CSSProperties, ReactNode } from 'react'
import localFont from 'next/font/local'
import { EnlacesV2 } from './enlaces'
import styles from './catalogoV2.module.css'

/** Inter autoalojada (OFL-inter.txt): una sola familia, liviana, para todo el catálogo 360. */
const inter = localFont({
  src: [
    { path: '../../../../fonts/inter-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../../../fonts/inter-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../../../fonts/inter-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-gen-inter',
  display: 'swap',
})

/** Fraunces autoalojada (OFL-fraunces.txt): display del sistema para el nombre del negocio y los títulos. Sin precarga: el LCP es la
 *  portada o la primera foto, y el texto sale con el respaldo serif hasta que llega (swap). */
const fraunces = localFont({
  src: [
    { path: '../../../../fonts/fraunces-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../../../fonts/fraunces-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-gen-display',
  display: 'swap',
  preload: false,
})

interface Props {
  slug:     string
  /** theme_color del negocio: es todo el tema (--biz-color). */
  color:    string | null
  /** Vista previa del dueño (?vista=v2): los enlaces internos la conservan. */
  vista:    boolean
  children: ReactNode
}

/** Raíz común de las tres pantallas del 360 (portada, listado y ficha): siempre clara, fuentes (Inter + Fraunces), color de marca y enlaces. */
export function RaizV2({ slug, color, vista, children }: Props) {
  return (
    <div
      data-theme="light"
      className={`${inter.variable} ${fraunces.variable} ${styles.raiz}`}
      style={color ? ({ '--biz-color': color } as CSSProperties) : undefined}
    >
      <EnlacesV2 slug={slug} vista={vista}>{children}</EnlacesV2>
    </div>
  )
}
