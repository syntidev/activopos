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

interface Props {
  slug:     string
  /** theme_color del negocio: es todo el tema (--biz-color). */
  color:    string | null
  /** Vista previa del dueño (?vista=v2): los enlaces internos la conservan. */
  vista:    boolean
  children: ReactNode
}

/** Raíz común de las tres pantallas del 360 (portada, listado y ficha): siempre clara, fuente, color de marca y enlaces. */
export function RaizV2({ slug, color, vista, children }: Props) {
  return (
    <div
      data-theme="light"
      className={`${inter.variable} ${styles.raiz}`}
      style={color ? ({ '--biz-color': color } as CSSProperties) : undefined}
    >
      <EnlacesV2 slug={slug} vista={vista}>{children}</EnlacesV2>
    </div>
  )
}
