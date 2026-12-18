'use client'

import { useState, useEffect, useCallback } from 'react'
import { usePathname } from 'next/navigation'
import { Sidebar } from './Sidebar'
import { BarraModos, esRutaModos } from '@/components/pos/cuentas/BarraModos'
import { Header } from './Header'
import { ToastProvider } from '@/components/ui'
import { useRate } from '@/context/RateContext'
import type { SessionUser } from '@/types'
import type { ReactNode } from 'react'
import styles from './DashboardShell.module.css'

interface DashboardShellProps {
  session: SessionUser
  isImpersonating: boolean
  children: ReactNode
}

/** Elección del usuario (plegada o no) de la barra lateral: se recuerda entre pantallas y recargas en ESTE navegador. */
const CLAVE_PLEGADA = 'activopos:sidebar:collapsed'
/** Bajo este ancho, en las pantallas del Modo Caja la barra lateral abre plegada si el usuario no eligió otra cosa. */
const MODO_CAJA_PLEGAR_BAJO = '(max-width: 1599px)'

export function DashboardShell({ session, isImpersonating, children }: DashboardShellProps) {
  const { rate: bcvRate }                   = useRate()
  const pathname                            = usePathname() ?? ''
  // null = el usuario nunca eligió: decide la regla automática de abajo.
  const [plegadaElegida, setPlegadaElegida] = useState<boolean | null>(null)
  const [estrecha, setEstrecha]             = useState(false)
  // Modo Caja restaurante: franja Caja · Pedidos · Cocina también en /pedidos y /kds (en /pos la pinta ModoCaja).
  const [modoCuentas, setModoCuentas]       = useState(false)
  const [kdsActivo, setKdsActivo]           = useState(false)
  const [isMobileOpen, setIsMobileOpen]     = useState(false)
  const [enabledModules, setEnabledModules]         = useState<string[] | null>(null)
  const [catalogPlanAllowed, setCatalogPlanAllowed] = useState(true)
  // Feature flag por negocio: oculto hasta que el servidor confirme que está activo.
  const [reservasEnabled, setReservasEnabled]       = useState(false)
  const [restauranteEnabled, setRestauranteEnabled] = useState(false)
  const [kredixEnabled, setKredixEnabled]           = useState(false)
  const [meseroEnabled, setMeseroEnabled]           = useState(false)

  /* ── Fetch enabled modules once on mount ── */
  useEffect(() => {
    fetch('/api/config/business/modules')
      .then(r => r.ok ? r.json() : null)
      .then((j: { modules_enabled?: string[]; catalog_plan_allows?: boolean; reservas_enabled?: boolean; restaurante_enabled?: boolean; kredix_enabled?: boolean; pos_modo_cuentas?: boolean; pos_modo_mesero?: boolean; kds_activo?: boolean } | null) => {
        if (Array.isArray(j?.modules_enabled)) setEnabledModules(j!.modules_enabled)
        if (typeof j?.catalog_plan_allows === 'boolean') setCatalogPlanAllowed(j.catalog_plan_allows)
        setReservasEnabled(j?.reservas_enabled === true)
        setRestauranteEnabled(j?.restaurante_enabled === true)
        setKredixEnabled(j?.kredix_enabled === true)
        setModoCuentas(j?.pos_modo_cuentas === true)
        setMeseroEnabled(j?.pos_modo_mesero === true)
        setKdsActivo(j?.kds_activo === true)
      })
      .catch(() => {})
  }, [])

  /* ── Barra lateral plegada: elección guardada (try/catch: sin almacenamiento, vale la regla automática) ── */
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(CLAVE_PLEGADA)
      if (v === '1' || v === '0') setPlegadaElegida(v === '1')
    } catch { /* modo privado o almacenamiento bloqueado */ }
    const mq = window.matchMedia(MODO_CAJA_PLEGAR_BAJO)
    const update = (): void => setEstrecha(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  /* ── Revalidación en tiempo real: TabModulos (configuración) vive en un
     árbol de componentes separado — sin este listener, un toggle guardado
     ahí no se reflejaba en el sidebar hasta un reload completo. ── */
  useEffect(() => {
    function onModulesUpdated(e: Event) {
      const detail = (e as CustomEvent<string[]>).detail
      if (Array.isArray(detail)) setEnabledModules(detail)
    }
    // Activar/desactivar Restaurante (Configuración › Módulos) vive en otro árbol: avisa por evento, como los módulos.
    function onRestauranteUpdated(e: Event) {
      setRestauranteEnabled((e as CustomEvent<boolean>).detail === true)
    }
    // El interruptor del Modo Caja (Configuración › General › Punto de venta) también vive en otro árbol.
    function onModoCuentasUpdated(e: Event) {
      setModoCuentas((e as CustomEvent<boolean>).detail === true)
    }
    // Modo mesero: lo mismo, con su propio evento (el valor efectivo ya trae el Modo Caja en cuenta).
    function onModoMeseroUpdated(e: Event) {
      setMeseroEnabled((e as CustomEvent<boolean>).detail === true)
    }
    window.addEventListener('activopos:modules-updated', onModulesUpdated)
    window.addEventListener('activopos:restaurante-updated', onRestauranteUpdated)
    window.addEventListener('activopos:modo-cuentas-updated', onModoCuentasUpdated)
    window.addEventListener('activopos:modo-mesero-updated', onModoMeseroUpdated)
    return () => {
      window.removeEventListener('activopos:modules-updated', onModulesUpdated)
      window.removeEventListener('activopos:restaurante-updated', onRestauranteUpdated)
      window.removeEventListener('activopos:modo-cuentas-updated', onModoCuentasUpdated)
      window.removeEventListener('activopos:modo-mesero-updated', onModoMeseroUpdated)
    }
  }, [])

  /* ── Close mobile drawer on desktop resize ── */
  useEffect(() => {
    function handleResize() {
      if (window.innerWidth >= 1024) setIsMobileOpen(false)
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Sin elección guardada: plegada en las pantallas del Modo Caja (/pos, /pedidos, /kds) bajo 1600 px, para que las 3 columnas
  // de la caja respiren; se extiende a Pedidos y Cocina para que la barra no salte al moverse con la franja.
  const enModoCaja  = modoCuentas && esRutaModos(pathname)
  // /mesero (tableta) también abre con la barra plegada: sus 3 columnas necesitan el ancho.
  const isCollapsed = plegadaElegida ?? ((enModoCaja || (meseroEnabled && pathname.startsWith('/mesero'))) && estrecha)

  const handleToggleCollapse = useCallback(() => {
    const next = !isCollapsed
    setPlegadaElegida(next)
    try { window.localStorage.setItem(CLAVE_PLEGADA, next ? '1' : '0') } catch { /* sin almacenamiento: vale para esta pantalla */ }
  }, [isCollapsed])
  const handleToggleMobile   = useCallback(() => setIsMobileOpen((v) => !v), [])
  const handleCloseMobile    = useCallback(() => setIsMobileOpen(false), [])

  return (
    <ToastProvider>
      <a href="#main-content" className="skip-link">Saltar al contenido</a>
      <div id="dashboard-root" className={styles.root}>
        <Sidebar
          session={session}
          isImpersonating={isImpersonating}
          bcvRate={bcvRate}
          isCollapsed={isCollapsed}
          isMobileOpen={isMobileOpen}
          onCloseMobile={handleCloseMobile}
          enabledModules={enabledModules}
          catalogPlanAllowed={catalogPlanAllowed}
          reservasEnabled={reservasEnabled}
          restauranteEnabled={restauranteEnabled}
          kredixEnabled={kredixEnabled}
          meseroEnabled={meseroEnabled}
        />

        {isMobileOpen && (
          <div
            className={styles.mobileOverlay}
            onClick={handleCloseMobile}
            aria-hidden="true"
          />
        )}

        <div className={`${styles.mainWrapper} ${isCollapsed ? styles.mainCollapsed : ''}`}>
          <Header
            session={session}
            isCollapsed={isCollapsed}
            onToggleCollapse={handleToggleCollapse}
            onToggleMobile={handleToggleMobile}
          />
          {enModoCaja && !pathname.startsWith('/pos') && <BarraModos kdsActivo={kdsActivo} rate={bcvRate} suelta />}
          <main id="main-content" className={styles.content}>
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  )
}
