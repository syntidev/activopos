'use client'

import { useCallback, useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { UserRound } from 'lucide-react'
import styles from './TabletaSesion.module.css'

const MS_PER_MIN = 60_000
const STATUS_EVERY_MS = MS_PER_MIN
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const

interface TabletaSesionProps {
  /** Minutos sin tocar la pantalla antes de volver a la lista de nombres. */
  idleMinutes: number
  /** true = muestra el botón "Cambiar de usuario" flotante (las pantallas sin encabezado propio, como la caja). */
  floating?: boolean
  /** true = nunca cierra por inactividad (el rol cocina: la pantalla se mira, no se toca). */
  exemptIdle?: boolean
}

/** El tablero de cocina y el Despacho de caja (/kds) se miran sin tocar: ahí tampoco se cierra por inactividad. */
const isKitchenScreen = (path: string): boolean => path === '/kds' || path.startsWith('/kds/')

/**
 * Cierra la sesión y vuelve a la lista de nombres de la tableta. Navegación completa: la lista se pide de nuevo.
 * Si el cierre falla (sin red), se va por /api/auth/tableta/salir, que borra la sesión por PIN desde el servidor al volver la red.
 */
export async function leaveTablet(): Promise<void> {
  const res = await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null)
  window.location.assign(res?.ok ? '/login' : '/api/auth/tableta/salir')
}

/**
 * Sesión abierta con PIN en una tableta del local: cierra por inactividad y cuando la tableta se revoca.
 * No dibuja nada salvo, si se pide, el botón siempre visible "Cambiar de usuario".
 */
export function TabletaSesion({ idleMinutes, floating = false, exemptIdle = false }: TabletaSesionProps) {
  const timer = useRef<number | null>(null)
  const pathname = usePathname()
  const idleOff = exemptIdle || isKitchenScreen(pathname)

  const arm = useCallback((): void => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void leaveTablet() }, idleMinutes * MS_PER_MIN)
  }, [idleMinutes])

  useEffect(() => {
    if (!idleOff) {
      arm()
      ACTIVITY_EVENTS.forEach(ev => window.addEventListener(ev, arm, { passive: true, capture: true })) // capture: scroll no burbujea desde los paneles internos
    }
    const poll = window.setInterval(() => {
      fetch('/api/auth/tableta/estado').then(r => { if (r.status === 401) window.location.assign('/login') }).catch(() => {})
    }, STATUS_EVERY_MS)
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      ACTIVITY_EVENTS.forEach(ev => window.removeEventListener(ev, arm, { capture: true }))
      window.clearInterval(poll)
    }
  }, [arm, idleOff])

  if (!floating) return null
  return (
    <button type="button" className={styles.switch} onClick={() => void leaveTablet()}>
      <UserRound size={20} aria-hidden="true" />
      Cambiar de usuario
    </button>
  )
}
