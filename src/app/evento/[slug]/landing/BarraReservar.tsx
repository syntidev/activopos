'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import styles from './landing.module.css'

interface Props { href: string; anio: string }

/**
 * Barra fija inferior de la portada. Solo aparece cuando ya pasó el hero y desaparece mientras se ve la sección del kit
 * (que trae su propio botón). Mientras se muestra, marca la raíz con data-barra para que el botón del encabezado se oculte:
 * nunca hay dos llamados a reservar a la vez.
 */
export default function BarraReservar({ href, anio }: Props) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const raiz = document.querySelector<HTMLElement>('[data-testid="landing-vdv"]')
    const hero = document.querySelector('[data-testid="seccion-portada"]')
    const kit = document.getElementById('kit')
    if (!raiz || !hero) return
    const vistos = new Set<Element>()
    const obs = new IntersectionObserver(entradas => {
      for (const e of entradas) { if (e.isIntersecting) vistos.add(e.target); else vistos.delete(e.target) }
      setVisible(!vistos.has(hero) && !(kit && vistos.has(kit)))
    })
    obs.observe(hero)
    if (kit) obs.observe(kit)
    return () => obs.disconnect()
  }, [])
  useEffect(() => {
    document.querySelector('[data-testid="landing-vdv"]')?.toggleAttribute('data-barra', visible)
  }, [visible])
  return (
    <div className={styles.barra} data-visible={visible || undefined} data-testid="barra-reservar">
      <span><b>Kit oficial {anio}</b><small>Reserva tu talla</small></span>
      <Link href={href} className={styles.btn} tabIndex={visible ? 0 : -1}>Reservar</Link>
    </div>
  )
}
