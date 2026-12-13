import { Children, type ReactNode } from 'react'
import styles from './GrillaLogos.module.css'

interface Props {
  children: ReactNode
  /** Máximo de casillas por fila en móvil y en escritorio (≥720px). */
  maxMovil?: number
  maxEscritorio?: number
  className?: string
  testid?: string
}

/** Columnas para repartir `n` casillas en filas parejas y sin huérfano (nunca una casilla sola en la última fila). */
export function columnasSinHuerfano(n: number, max: number): number {
  if (n <= 1) return 1
  let c = Math.min(max, Math.ceil(n / Math.ceil(n / max)))
  while (n > c && n % c === 1) c++
  return Math.min(c, 8)
}

/** Fila de logos centrada y balanceada: 4 → 2+2, 5 → 3+2, 6 → 3+3 en móvil. Un solo reparto para todo el sitio 200K. */
export default function GrillaLogos({ children, maxMovil = 3, maxEscritorio = 5, className = '', testid }: Props) {
  const items = Children.toArray(children)
  if (items.length === 0) return null
  return (
    <ul className={`${styles.grilla} ${className}`} data-cm={columnasSinHuerfano(items.length, maxMovil)} data-cd={columnasSinHuerfano(items.length, maxEscritorio)} data-n={items.length} data-testid={testid}>
      {items.map((c, i) => <li key={i}>{c}</li>)}
    </ul>
  )
}
