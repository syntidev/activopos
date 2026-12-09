'use client'

import { useEffect, useState } from 'react'
import type { SalonSnapshot } from '@/types/restaurante'
import { ConfigRestaurante } from '../restaurante/ConfigRestaurante'
import { EstacionesRuteo } from '../restaurante/EstacionesRuteo'
import { Modificadores } from '../restaurante/Modificadores'
import { TabletasLocal } from '../restaurante/TabletasLocal'
import { GuiaPrimerosPasos, type ConfigSection } from '../../restaurante/GuiaPrimerosPasos'
import styles from './tabRestaurante.module.css'

interface TabRestauranteProps {
  initial: SalonSnapshot
  /** Clases de next/font del módulo: van en el mismo elemento que data-restaurante. */
  fontClass: string
  /** ?sec= de la URL: sección con la que se abre (los pasos de la guía enlazan aquí). */
  initialSection?: ConfigSection
}

type Sub = 'salon' | 'modificadores' | 'estaciones' | 'tabletas'

const subOf = (s: ConfigSection | undefined): Sub => (s === 'modificadores' ? 'modificadores' : s === 'puntos' || s === 'categorias' ? 'estaciones' : 'salon')
/** Dónde bajar al llegar a la sección: el cuadro del paso que se tocó. */
const ANCHOR: Record<ConfigSection, string> = { salon: 'rs-areas', modificadores: 'rs-mod-nuevo', puntos: 'rs-est-nueva', categorias: 'rs-ruteo' }
const ANCHOR_TRIES = 20
const ANCHOR_EVERY_MS = 150

/**
 * Configuración › Restaurante: Salón (áreas, mesas y plano), Modificadores y Puntos de preparación (cocina).
 * Arriba va la guía "Para empezar a usar el salón".
 */
export function TabRestaurante({ initial, fontClass, initialSection }: TabRestauranteProps) {
  const [sub, setSub] = useState<Sub>(subOf(initialSection))
  const [anchor, setAnchor] = useState<{ id: string; n: number } | null>(initialSection ? { id: ANCHOR[initialSection], n: 0 } : null)

  const go = (section: ConfigSection): void => { setSub(subOf(section)); setAnchor({ id: ANCHOR[section], n: Date.now() }) }

  // La sección carga sus datos al abrirse: se reintenta unos instantes hasta que el cuadro exista y se baja hasta él.
  useEffect(() => {
    if (!anchor) return
    let tries = 0
    const timer = window.setInterval(() => {
      const el = document.getElementById(anchor.id)
      tries += 1
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); window.clearInterval(timer) } else if (tries >= ANCHOR_TRIES) window.clearInterval(timer)
    }, ANCHOR_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [anchor])

  return (
    <div data-restaurante="" className={`${fontClass} ${styles.scope}`}>
      <GuiaPrimerosPasos onSection={go} />
      <nav className={styles.subnav} aria-label="Secciones de Restaurante">
        <button type="button" className={`${styles.sub} ${sub === 'salon' ? styles.subOn : ''}`} aria-current={sub === 'salon' ? 'page' : undefined} onClick={() => setSub('salon')}>Salón</button>
        <button type="button" className={`${styles.sub} ${sub === 'modificadores' ? styles.subOn : ''}`} aria-current={sub === 'modificadores' ? 'page' : undefined} onClick={() => setSub('modificadores')}>Modificadores</button>
        <button type="button" className={`${styles.sub} ${sub === 'estaciones' ? styles.subOn : ''}`} aria-current={sub === 'estaciones' ? 'page' : undefined} onClick={() => setSub('estaciones')}>Puntos de preparación</button>
        <button type="button" className={`${styles.sub} ${sub === 'tabletas' ? styles.subOn : ''}`} aria-current={sub === 'tabletas' ? 'page' : undefined} onClick={() => setSub('tabletas')}>Tabletas</button>
      </nav>
      {sub === 'salon' ? <ConfigRestaurante initial={initial} /> : sub === 'modificadores' ? <Modificadores /> : sub === 'tabletas' ? <TabletasLocal /> : <EstacionesRuteo />}
    </div>
  )
}
