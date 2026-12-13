'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import styles from './LogoMarca.module.css'

export type TamanoLogo = 'principal' | 'mediano' | 'pequeno'
type Tono = 'claro' | 'oscuro'

interface Props {
  /** null = sin logo: se dibuja el nombre. */
  src: string | null
  nombre: string
  tamano?: TamanoLogo
  /** Con href la casilla es un enlace (rel sponsored); sin él, un bloque. */
  href?: string | null
  /** Texto sobre el logo ("Presentado por"); toma el color que pide el fondo. */
  etiqueta?: string
  testid?: string
  children?: ReactNode
}

const MUESTRA = 24 // px del lienzo con que se mide el tono del logo
const PROPORCION_OPACA = 0.85 // si casi todo es opaco, el logo trae su propio fondo
const LUZ_CLARO = 0.62 // luminancia media (0-1) desde la que un logo es claro
const cache = new Map<string, Tono>()

const lineal = (c: number): number => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }

/** 'claro' = casi blanco sobre transparente (pide fondo oscuro). null si el navegador no deja leer el lienzo. */
function medirTono(img: HTMLImageElement): Tono | null {
  try {
    const lienzo = document.createElement('canvas')
    lienzo.width = MUESTRA
    lienzo.height = MUESTRA
    const ctx = lienzo.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, MUESTRA, MUESTRA)
    const { data } = ctx.getImageData(0, 0, MUESTRA, MUESTRA)
    let opacos = 0
    let visibles = 0
    let luz = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 250) opacos++
      if (data[i + 3] > 40) { visibles++; luz += 0.2126 * lineal(data[i]) + 0.7152 * lineal(data[i + 1]) + 0.0722 * lineal(data[i + 2]) }
    }
    if (visibles === 0 || opacos / (data.length / 4) > PROPORCION_OPACA) return 'oscuro'
    return luz / visibles > LUZ_CLARO ? 'claro' : 'oscuro'
  } catch {
    return null
  }
}

/**
 * La casilla de logo de TODO el sitio 200K (muro, aliados, pie, estaciones, "Presentado por").
 * Regla de fondo: logo claro (p. ej. Gatorade blanco) → vino profundo (contraste ≈ 11:1); si no → blanco con borde.
 * El logo siempre va en object-fit: contain dentro de una casilla de proporción fija.
 */
export default function LogoMarca({ src, nombre, tamano = 'mediano', href, etiqueta, testid, children }: Props) {
  const [tono, setTono] = useState<Tono | null>(src ? cache.get(src) ?? null : null)
  const imgRef = useRef<HTMLImageElement>(null)
  // Cada casilla fija su propio tono (la medición se comparte por URL, pero otra casilla con el mismo logo debe enterarse).
  const fijarTono = (img: HTMLImageElement): void => {
    if (!src) return
    const t = cache.get(src) ?? medirTono(img)
    if (!t) return
    cache.set(src, t)
    setTono(t)
  }
  // La imagen puede llegar ya cargada (caché del navegador) antes de que React enganche onLoad.
  useEffect(() => {
    const img = imgRef.current
    if (img?.complete && img.naturalWidth > 0) fijarTono(img)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  const clase = `${styles.casilla} ${styles[tamano]}`
  const interior = (
    <>
      {etiqueta && <small className={styles.etiqueta}>{etiqueta}</small>}
      {src
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt={nombre} className={styles.logo} loading="lazy" data-logo-src={src} ref={imgRef} onLoad={e => fijarTono(e.currentTarget)} />
        : <span className={styles.nombre}>{nombre}</span>}
      {children}
    </>
  )
  return href
    // <a> normal: /r/<id> redirige fuera del sitio y no debe precargarse.
    ? <a href={href} target="_blank" rel="sponsored noopener" className={clase} data-tono={tono ?? undefined} data-testid={testid} title={nombre}>{interior}</a>
    : <div className={clase} data-tono={tono ?? undefined} data-testid={testid} title={nombre}>{interior}</div>
}
