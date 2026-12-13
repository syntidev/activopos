'use client'

import { useEffect } from 'react'
import { posicionEn } from '@/lib/evento-ruta'
import type { EstacionRuta, RutaVertice } from '@/types/evento-ruta'

interface Props {
  ruta: readonly RutaVertice[]
  estaciones: readonly EstacionRuta[]
  kilometros: number
  /** Texto del aviso para lectores de pantalla en cada parada: "Punto 3 de 7: …". */
  anuncios: readonly string[]
}

interface Hito { y: number; km: number }
interface Parada { sec: HTMLElement; top: number; alto: number; ini: number; fin: number; km: number }

const ESCALA_CICLISTA = 1.6
const MUESTRA_LOGO = 24 // px del lienzo con que se mide el tono de un logo
const LOGO_OPACO = 0.85 // proporción de píxeles opacos: el logo trae su propio fondo
const LOGO_CLARO = 0.62 // luminancia media (0-1) desde la que un logo se considera claro
const acotar = (n: number): number => Math.min(1, Math.max(0, n))
const lineal = (c: number): number => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }

/** Tono de un logo: 'claro' si es casi blanco sobre transparente (pide fondo oscuro); si no, 'oscuro'. null si no se puede leer. */
function tonoDeLogo(img: HTMLImageElement): 'claro' | 'oscuro' | null {
  try {
    const lienzo = document.createElement('canvas')
    lienzo.width = MUESTRA_LOGO
    lienzo.height = MUESTRA_LOGO
    const ctx = lienzo.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, MUESTRA_LOGO, MUESTRA_LOGO)
    const { data } = ctx.getImageData(0, 0, MUESTRA_LOGO, MUESTRA_LOGO)
    let opacos = 0
    let visibles = 0
    let luz = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 250) opacos++
      if (data[i + 3] > 40) { visibles++; luz += 0.2126 * lineal(data[i]) + 0.7152 * lineal(data[i + 1]) + 0.0722 * lineal(data[i + 2]) }
    }
    if (visibles === 0 || opacos / (data.length / 4) > LOGO_OPACO) return 'oscuro'
    return luz / visibles > LOGO_CLARO ? 'claro' : 'oscuro'
  } catch {
    return null // imagen de otro origen: el lienzo queda marcado y no se puede leer
  }
}

/**
 * Scroll = pedalear. Un solo escritor por cuadro (rAF): lee scrollY y mueve DOM directo (stroke-dashoffset, transform,
 * opacity, textContent), sin estado de React ni variables CSS heredadas. El marcado ya viene completo del servidor.
 * prefers-reduced-motion: no hace nada y el CSS muestra la lista estática con la ruta dibujada.
 */
export default function Pedaleo({ ruta, estaciones, kilometros, anuncios }: Props) {
  // Aparte del recorrido (corre también con movimiento reducido): el bloque "Presentado por" pasa a fondo oscuro si el logo es claro.
  useEffect(() => {
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('img[data-logo-principal]'))
    const poner = (img: HTMLImageElement): void => {
      const tono = tonoDeLogo(img)
      const bloque = img.closest<HTMLElement>('[data-principal]')
      if (tono && bloque) bloque.dataset.tono = tono
    }
    const pendientes = imgs.map(img => {
      if (img.complete && img.naturalWidth > 0) { poner(img); return null }
      const alCargar = (): void => poner(img)
      img.addEventListener('load', alCargar, { once: true })
      return () => img.removeEventListener('load', alCargar)
    })
    return () => pendientes.forEach(quitar => quitar?.())
  }, [])

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const viaje = document.getElementById('viaje')
    if (!viaje) return
    const q = <T extends Element>(sel: string): T | null => viaje.querySelector<T>(sel)
    const trazo = q<SVGPathElement>('[data-trazo]')
    const ciclista = q<SVGGElement>('[data-ciclista]')
    const contador = q<HTMLElement>('[data-contador]')
    const vivo = q<HTMLElement>('[data-vivo]')
    const alba = q<HTMLElement>('[data-cielo="alba"]')
    const ocaso = q<HTMLElement>('[data-cielo="ocaso"]')
    const clip = q<SVGRectElement>('[data-perfil-clip]')
    const cursor = q<SVGLineElement>('[data-perfil-cursor]')
    const aviso = document.getElementById('ruta-aviso')
    const apertura = q<HTMLElement>('[data-apertura]')
    const meta = q<HTMLElement>('[data-meta]')
    const enlaces = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-nav]'))
    const marcas = Array.from(viaje.querySelectorAll<SVGGElement>('[data-parada-mapa], [data-perfil-punto]'))
    if (!trazo || !ciclista || !contador || !vivo || !apertura || !meta) return

    viaje.dataset.js = ''
    // globals.css pone overflow-x: hidden en <html> y <body> (móvil): eso los vuelve contenedores de scroll y rompe position: sticky.
    // clip recorta igual pero no crea contenedor de scroll.
    const { documentElement: raiz, body: cuerpo } = document
    const [previoRaiz, previoCuerpo] = [raiz.style.overflowX, cuerpo.style.overflowX]
    raiz.style.overflowX = 'clip'
    cuerpo.style.overflowX = 'clip'
    let hitos: Hito[] = []
    let paradas: Parada[] = []
    let vh = window.innerHeight
    let pendiente = false
    let actual = 0

    const topDoc = (el: Element): number => el.getBoundingClientRect().top + window.scrollY

    const medir = (): void => {
      vh = window.innerHeight
      paradas = Array.from(viaje.querySelectorAll<HTMLElement>('[data-estacion]')).map(sec => {
        const tarjeta = sec.querySelector<HTMLElement>('[data-fijo]')
        const fijo = tarjeta ? parseFloat(getComputedStyle(tarjeta).top) || 0 : 0
        const top = topDoc(sec)
        const alto = tarjeta ? tarjeta.offsetHeight : 0
        return { sec, top, alto, ini: top - fijo, fin: Math.max(top - fijo, top + sec.offsetHeight - alto - fijo), km: Number(sec.dataset.km) }
      })
      const lista: Hito[] = [{ y: 0, km: 0 }, { y: apertura.offsetHeight * 0.5, km: 0 }]
      for (const p of paradas) lista.push({ y: p.ini, km: p.km }, { y: p.fin, km: p.km })
      lista.push({ y: topDoc(meta) - vh * 0.25, km: kilometros })
      // y nunca retrocede: un tramo corto no puede invertir el avance.
      hitos = lista.map((h, i) => ({ y: i === 0 ? h.y : Math.max(h.y, lista[i - 1].y), km: h.km }))
      for (let i = 1; i < hitos.length; i++) hitos[i] = { y: Math.max(hitos[i].y, hitos[i - 1].y), km: hitos[i].km }
    }

    const kmEn = (y: number): number => {
      if (y <= hitos[0].y) return hitos[0].km
      for (let i = 1; i < hitos.length; i++) {
        if (y <= hitos[i].y) {
          const a = hitos[i - 1]
          const span = hitos[i].y - a.y
          return span > 0 ? a.km + (hitos[i].km - a.km) * ((y - a.y) / span) : hitos[i].km
        }
      }
      return hitos[hitos.length - 1].km
    }

    const cuadro = (): void => {
      pendiente = false
      const y = window.scrollY
      const km = kmEn(y)
      const f = acotar(kilometros > 0 ? km / kilometros : 0)
      contador.textContent = String(Math.round(km))
      trazo.style.strokeDashoffset = String(1 - f)
      const { x, y: yy } = posicionEn(ruta, f)
      ciclista.setAttribute('transform', `translate(${x.toFixed(1)} ${yy.toFixed(1)}) scale(${ESCALA_CICLISTA})`)
      clip?.setAttribute('width', String(Math.round(f * 1000)))
      if (cursor) { cursor.setAttribute('x1', String(f * 1000)); cursor.setAttribute('x2', String(f * 1000)) }
      if (alba) alba.style.opacity = String(acotar(1 - f / 0.45))
      if (ocaso) ocaso.style.opacity = String(acotar((f - 0.55) / 0.45))
      vivo.style.opacity = String(acotar(y / (vh * 0.45)))

      let idx = 0
      paradas.forEach((p, i) => {
        // Activa cuando la tarjeta ya cabe entera en pantalla (su borde inferior sube del fondo): nunca asoma cortada por abajo.
        const activa = y >= Math.min(p.ini, p.top + p.alto - vh)
        // Sale (se apaga) en cuanto suelta el tramo fijo: así no sube cortada bajo el encabezado.
        const salida = y > p.fin + 2
        if (activa !== p.sec.hasAttribute('data-activo')) p.sec.toggleAttribute('data-activo', activa)
        if (salida !== p.sec.hasAttribute('data-salida')) p.sec.toggleAttribute('data-salida', salida)
        if (activa) idx = i + 1
      })
      for (const g of marcas) {
        const n = Number(g.dataset.paradaMapa ?? g.dataset.perfilPunto)
        const e = estaciones.find(s => s.numero === n)
        const llego = e !== undefined && f >= e.f - 0.0005
        if (llego !== g.hasAttribute('data-llegada')) g.toggleAttribute('data-llegada', llego)
      }
      if (idx !== actual) {
        actual = idx
        enlaces.forEach(a => { if (Number(a.dataset.nav) === idx) a.setAttribute('aria-current', 'step'); else a.removeAttribute('aria-current') })
        if (aviso && idx > 0) aviso.textContent = anuncios[idx - 1] ?? ''
      }
    }

    const pedir = (): void => { if (!pendiente) { pendiente = true; requestAnimationFrame(cuadro) } }
    const alCambiarTamano = (): void => { medir(); pedir() }
    const alPulsar = (ev: MouseEvent): void => {
      const a = ev.currentTarget as HTMLAnchorElement
      const p = paradas[Number(a.dataset.nav) - 1]
      if (!p) return
      ev.preventDefault()
      window.scrollTo({ top: p.top, behavior: 'smooth' })
    }

    medir()
    const salto = /^#estacion-(\d+)$/.exec(window.location.hash)
    const saltar = (): void => { const p = salto && paradas[Number(salto[1]) - 1]; if (p) window.scrollTo({ top: p.top, behavior: 'instant' }) }
    saltar()
    // Fuentes e imágenes pueden mover las alturas tras montar: si el lector aún no se movió, se reajusta el aterrizaje.
    const yAterrizaje = window.scrollY
    const alCargar = (): void => { medir(); if (Math.abs(window.scrollY - yAterrizaje) < 2) saltar(); pedir() }
    window.addEventListener('load', alCargar, { once: true })
    void document.fonts.ready.then(alCargar)
    cuadro()
    window.addEventListener('scroll', pedir, { passive: true })
    window.addEventListener('resize', alCambiarTamano)
    const observador = new ResizeObserver(alCambiarTamano)
    observador.observe(viaje)
    enlaces.forEach(a => a.addEventListener('click', alPulsar))
    return () => {
      window.removeEventListener('load', alCargar)
      window.removeEventListener('scroll', pedir)
      window.removeEventListener('resize', alCambiarTamano)
      observador.disconnect()
      enlaces.forEach(a => a.removeEventListener('click', alPulsar))
      delete viaje.dataset.js
      raiz.style.overflowX = previoRaiz
      cuerpo.style.overflowX = previoCuerpo
    }
  }, [ruta, estaciones, kilometros, anuncios])

  return null
}
