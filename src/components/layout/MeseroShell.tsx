'use client'

import { useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { ChefHat, LogOut, UtensilsCrossed } from 'lucide-react'
import type { ReactNode } from 'react'
import { ToastProvider } from '@/components/ui/Toast'
import { ConfirmProvider } from '@/context/ConfirmContext'
import { TabletaSesion } from './TabletaSesion'
import tabletaStyles from './TabletaSesion.module.css'
import type { SessionUser } from '@/types'
import { MODO_MESERO_INFO } from '@/lib/roles-info'
import styles from './OperadorShell.module.css'

interface MeseroShellProps {
  session: SessionUser
  children: ReactNode
  /** 'kitchen' = cocinero (misma carcasa mínima, título y glifo de cocina). 'mesero' = Modo mesero en tableta (/mesero): el
   *  contenido va a sangre, sin relleno, porque la pantalla es una app de tres columnas. */
  variant?: 'waiter' | 'kitchen' | 'mesero'
  /** Lote 4: minutos de inactividad de la tableta del local. Si viene, "Salir" pasa a "Cambiar de usuario" y la sesión se cierra sola. */
  tabletIdle?: number
}

/**
 * Shell mínimo del rol `waiter` (mesonero): sin sidebar del negocio, sin caja, tasa del POS ni notificaciones.
 * Solo el nombre de quien atiende y "Salir". El mesonero no ve (ni dispara llamadas a) nada fuera del módulo
 * Restaurante: su lista blanca vive en middleware.ts. Comparte el marco del OperadorShell.
 */
export function MeseroShell({ session, children, variant = 'waiter', tabletIdle }: MeseroShellProps) {
  const router = useRouter()

  const handleLogout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } finally {
      router.push('/login')
      router.refresh()
    }
  }, [router])

  return (
    <ToastProvider>
      <ConfirmProvider>
        <div className={styles.root}>
          {tabletIdle !== undefined && <TabletaSesion idleMinutes={tabletIdle} exemptIdle={variant === 'kitchen'} />}
          <header className={styles.header}>
            <div className={styles.brand}>
              {variant === 'kitchen' ? <ChefHat size={20} aria-hidden="true" /> : <UtensilsCrossed size={20} aria-hidden="true" />}
              <span className={styles.title}>{variant === 'kitchen' ? 'Cocina' : variant === 'mesero' ? `${MODO_MESERO_INFO.encabezado} — ${MODO_MESERO_INFO.lema}` : 'Salón'}</span>
            </div>
            <div className={styles.user}>
              <span className={styles.userName}>{session.name}</span>
              <button type="button" className={tabletIdle === undefined ? styles.logout : `${styles.logout} ${tabletaStyles.headerSwitch}`} onClick={handleLogout}>
                <LogOut size={16} aria-hidden="true" />
                {tabletIdle === undefined ? 'Salir' : 'Cambiar de usuario'}
              </button>
            </div>
          </header>
          <main id="main-content" className={variant === 'mesero' ? `${styles.content} ${styles.contentPlena}` : styles.content}>
            {children}
          </main>
        </div>
      </ConfirmProvider>
    </ToastProvider>
  )
}
