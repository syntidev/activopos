'use client'

import { useEffect } from 'react'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ChefHat, ClipboardList, Wallet } from 'lucide-react'
import { formatBs } from '@/lib/restaurante'
import { useRate } from '@/context/RateContext'
import { describeRate } from '@/lib/rate-badge'
import s from './ModoCaja.module.css'

/**
 * Franja de modos del Modo Caja restaurante (Caja · Pedidos · Cocina + tasa BCV). Se pinta en /pos (dentro de ModoCaja),
 * /pedidos y /kds (desde DashboardShell) SOLO si el negocio tiene settings.pos_modo_cuentas: así el cajero siempre ve
 * cómo volver a la caja. Atajos mientras está montada: F1 Caja · F2 Pedidos · F3 Cocina · Esc (en Pedidos/Cocina) → Caja.
 *
 * "Pedidos" (antes "Sala") abre /pedidos: es lo que hay detrás. Con el módulo Restaurante el plano de mesas
 * (/restaurante/mesas) es el flujo del mesero y ya tiene su entrada en el menú lateral: la franja no lo duplica.
 */

type Modo = 'caja' | 'pedidos' | 'cocina'

function modoDe(ruta: string): Modo | null {
  if (ruta === '/pos' || ruta.startsWith('/pos/')) return 'caja'
  if (ruta === '/pedidos' || ruta.startsWith('/pedidos/')) return 'pedidos'
  if (ruta === '/kds' || ruta.startsWith('/kds/')) return 'cocina'
  return null
}

/** Rutas donde la franja acompaña al cajero (fuera de /pos la pinta DashboardShell). */
export const esRutaModos = (ruta: string): boolean => modoDe(ruta) !== null

/** Esc no navega si hay un diálogo abierto (lo cierra él) ni si el foco está escribiendo. */
function escLibre(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]')) return false
  const el = e.target as HTMLElement | null
  if (!el) return true
  return !(el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
}

interface BarraModosProps {
  kdsActivo: boolean
  rate:      number | null
  /** F1 estando en /pos (p. ej. enfocar el buscador). Fuera de /pos F1 navega a la caja. */
  onCaja?:   () => void
  /** Antes de los modos (botón Cuentas y nombre del negocio en /pos). */
  inicio?:   ReactNode
  /** Después de la tasa (estado de la caja en /pos). */
  fin?:      ReactNode
  /** Fuera de /pos la franja va suelta entre la cabecera y el contenido (sin la grilla de ModoCaja). */
  suelta?:   boolean
}

export function BarraModos({ kdsActivo, rate, onCaja, inicio, fin, suelta }: BarraModosProps) {
  const router = useRouter()
  const ruta = usePathname() ?? ''
  const actual = modoDe(ruta)
  const ctx = useRate()
  const badge = describeRate({ rate: ctx.rate, manualActive: ctx.manualActive, bcvRate: ctx.bcvRate, bcvFetchedAt: ctx.bcvFetchedAt, bcvIsToday: ctx.bcvIsToday })

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'F1') {
        e.preventDefault()
        if (actual === 'caja') onCaja?.()
        else router.push('/pos')
      } else if (e.key === 'F2') {
        e.preventDefault()
        if (actual !== 'pedidos') router.push('/pedidos')
      } else if (e.key === 'F3') {
        e.preventDefault()
        if (kdsActivo && actual !== 'cocina') router.push('/kds')
      } else if (e.key === 'Escape' && (actual === 'pedidos' || actual === 'cocina') && escLibre(e)) {
        router.push('/pos')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [router, actual, kdsActivo, onCaja])

  const pestana = (modo: Modo, href: string, icono: ReactNode, texto: string, tecla: string): ReactNode => (
    actual === modo
      ? <span className={s.modo} aria-current="page">{icono}{texto} <span className={s.tecla}>{tecla}</span></span>
      : <Link href={href} className={s.modo}>{icono}{texto} <span className={s.tecla}>{tecla}</span></Link>
  )

  return (
    <header className={`${s.barra}${suelta ? ` ${s.barraSuelta}` : ''}`} data-testid="barra-modos" data-aviso-barra>
      {inicio}
      <nav className={s.modos} aria-label="Modos">
        {pestana('caja', '/pos', <Wallet size={16} aria-hidden="true" />, 'Caja', 'F1')}
        {pestana('pedidos', '/pedidos', <ClipboardList size={16} aria-hidden="true" />, 'Pedidos', 'F2')}
        {kdsActivo ? pestana('cocina', '/kds', <ChefHat size={16} aria-hidden="true" />, 'Cocina', 'F3') : (
          // ui-ok: modo deshabilitado (el negocio no tiene la cocina en pantalla activa)
          <button type="button" className={s.modo} disabled title="La cocina en pantalla (KDS) no está activa en tu plan o en Configuración › Módulos">
            <ChefHat size={16} aria-hidden="true" />Cocina <span className={s.apagada}>apagada</span>
          </button>
        )}
      </nav>
      <div className={s.barraDerecha}>
        {rate !== null && (rate > 0 ? (
          <span className={`${s.barraDato} ${badge.alerta ? s.barraTasaAlerta : ''}`} data-testid="barra-tasa" data-alerta={badge.alerta ? 'true' : 'false'}>
            {badge.detalle
              ? <strong>{badge.detalle}</strong>
              : <><span className={s.ocultableMovil}>Tasa {badge.etiqueta}</span> <strong>{formatBs(rate)}</strong></>}
          </span>
        ) : <span className={s.barraDato}>Cargando tasa…</span>)}
        {fin}
      </div>
    </header>
  )
}
