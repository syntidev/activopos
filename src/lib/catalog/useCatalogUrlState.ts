'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { GENERO_FILTROS, type GeneroFiltro } from '@/lib/genero'
import { subirAlTope } from '@/components/catalog/useHeaderSolid'

/**
 * Estado del catálogo público en la URL, compartido por las tres plantillas. Filtrar usa replaceState (no apila historial); la URL
 * se comparte y recarga igual. Al ir a una ficha se guarda el scroll por URL en sessionStorage y se restaura al volver.
 */
export const SORT_OPTIONS = [
  { value: '', label: 'Recomendados' },
  { value: 'precio-asc', label: 'Precio: menor a mayor' },
  { value: 'precio-desc', label: 'Precio: mayor a menor' },
  { value: 'nombre', label: 'Nombre (A-Z)' },
] as const
export type CatalogSort = (typeof SORT_OPTIONS)[number]['value']

export const PAGE_SIZE = 20
/** Cards de la primera fila (escritorio = 4): su imagen no va lazy. */
export const EAGER_CARDS = 4

export interface CatalogUrlState {
  buscar:    string
  categoria: string | null
  sub:       string | null
  deporte:   string | null
  genero:    GeneroFiltro | null
  talla:     string[]
  /** Categorías del panel de filtros (multi). */
  cats:      string[]
  /** Ids de marca. */
  marca:     number[]
  precio:    { min: number; max: number } | null
  orden:     CatalogSort
  pagina:    number
}

/** Recorte por caracteres reales (no unidades UTF-16): un emoji nunca queda partido. */
export const clip = (v: string | null, n = 80): string => Array.from(v ?? '').slice(0, n).join('')
const text = (v: string | null): string => clip(v)

export function parseCatalogParams(sp: { get(k: string): string | null; getAll(k: string): string[] }): CatalogUrlState {
  const precio = /^(\d{1,9}(?:\.\d{1,2})?)-(\d{1,9}(?:\.\d{1,2})?|inf)$/.exec(sp.get('precio') ?? '')
  const orden = SORT_OPTIONS.find(o => o.value === sp.get('orden'))?.value ?? ''
  const pagina = Number(sp.get('pagina'))
  return {
    buscar:    text(sp.get('buscar') ?? sp.get('q')),
    categoria: text(sp.get('categoria')) || null,
    sub:       text(sp.get('sub')) || null,
    deporte:   text(sp.get('deporte')) || null,
    genero:    GENERO_FILTROS.find(g => g === sp.get('genero')) ?? null,
    talla:     sp.getAll('talla').map(t => clip(t, 12)).slice(0, 8),
    cats:      sp.getAll('cat').map(c => clip(c)).slice(0, 20),
    marca:     sp.getAll('marca').filter(m => /^\d{1,9}$/.test(m)).map(Number).slice(0, 20),
    precio:    precio ? { min: Number(precio[1]), max: precio[2] === 'inf' ? Infinity : Number(precio[2]) } : null,
    orden,
    pagina:    Number.isInteger(pagina) && pagina > 1 && pagina <= 200 ? pagina : 1,
  }
}

/** Reescribe en `url` solo las claves que la plantilla maneja; el resto (utm, etc.) se conserva. */
function writeParams(url: URL, state: Partial<CatalogUrlState>): void {
  const set = (key: string, values: string[]): void => {
    if (url.searchParams.getAll(key).join(' ') === values.join(' ')) return // sin cambios: no reserializar (%20 → +)
    url.searchParams.delete(key)
    values.forEach(v => url.searchParams.append(key, v))
  }
  const one = (v: string | null | undefined): string[] => (v ? [v] : [])
  if (state.buscar !== undefined)    { url.searchParams.delete('q'); set('buscar', one(state.buscar.trim())) }
  if (state.categoria !== undefined) set('categoria', one(state.categoria))
  if (state.sub !== undefined)       set('sub', one(state.sub))
  if (state.deporte !== undefined)   set('deporte', one(state.deporte))
  if (state.genero !== undefined)    set('genero', one(state.genero))
  if (state.talla !== undefined)     set('talla', state.talla)
  if (state.cats !== undefined)      set('cat', state.cats)
  if (state.marca !== undefined)     set('marca', state.marca.map(String))
  if (state.precio !== undefined)    set('precio', state.precio ? [`${state.precio.min}-${Number.isFinite(state.precio.max) ? state.precio.max : 'inf'}`] : [])
  if (state.orden !== undefined)     set('orden', one(state.orden))
  if (state.pagina !== undefined)    set('pagina', state.pagina > 1 ? [String(state.pagina)] : [])
}

/** Estado con el que arranca la plantilla (igual en servidor y cliente). */
export function useInitialCatalogState(): CatalogUrlState {
  const sp = useSearchParams()
  const [initial] = useState(() => parseCatalogParams(sp))
  return initial
}

const NAVEGAR = 'catalogo:navegar'
const sinBarra = (ruta: string): string => ruta.replace(/\/$/, '')

/**
 * Enlace a la MISMA ruta del listado ("Inicio" en la portada, "Tienda" en la Tienda, un deporte del menú): el router no remonta
 * la página y los filtros se quedaban puestos. Aplica la URL destino al estado en pantalla y sube al tope.
 * `false` = es otra ruta (o un ancla): que navegue normal.
 */
export function irEnElListado(destino: string, desde: Element | null): boolean {
  const url = new URL(destino, window.location.href)
  if (url.origin !== window.location.origin || url.hash || sinBarra(url.pathname) !== sinBarra(window.location.pathname)) return false
  const cambia = url.search !== window.location.search
  window.history[cambia ? 'pushState' : 'replaceState'](null, '', url)
  // Con filtros que limpiar se sube de golpe: con scroll suave el pie sigue a la vista y el scroll infinito carga otra página.
  subirAlTope(desde, cambia)
  window.dispatchEvent(new Event(NAVEGAR))
  return true
}

/** Refleja el estado en la URL sin apilar historial. `onNavigate` repone el estado si el historial o un enlace cambian la URL. */
export function useCatalogUrlSync(state: Partial<CatalogUrlState>, onNavigate?: (s: CatalogUrlState) => void): void {
  const serialized = JSON.stringify(state)
  const stateRef = useRef(state)
  stateRef.current = state
  const onNavigateRef = useRef(onNavigate)
  onNavigateRef.current = onNavigate

  useEffect(() => {
    const url = new URL(window.location.href)
    writeParams(url, stateRef.current)
    if (url.href === window.location.href) return
    // null (no history.state): así el router de Next adopta la URL nueva y "atrás" vuelve a ella.
    try { window.history.replaceState(null, '', url) } catch { /* Safari limita la frecuencia: el estado en pantalla manda */ }
  }, [serialized])

  useEffect(() => {
    const onPop = (): void => onNavigateRef.current?.(parseCatalogParams(new URLSearchParams(window.location.search)))
    // En captura: corre antes que next/link, que respeta el preventDefault.
    const onClick = (e: MouseEvent): void => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      if (irEnElListado(a.href, a)) e.preventDefault()
    }
    window.addEventListener('popstate', onPop)
    window.addEventListener(NAVEGAR, onPop)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener(NAVEGAR, onPop)
      document.removeEventListener('click', onClick, true)
    }
  }, [])
}

const SCROLL_KEY = 'catalog-scroll:'
const LAST_KEY = 'catalog-last-list:'
const here = (): string => window.location.pathname + window.location.search

/** URL (ruta + query) del último listado desde el que se abrió una ficha de este negocio. */
export function lastListUrl(slug: string): string | null {
  try {
    const v = sessionStorage.getItem(LAST_KEY + slug)
    return v && v.startsWith('/') && !v.startsWith('//') ? v : null
  } catch { return null }
}

/**
 * Guarda el scroll al abrir una ficha (cualquier enlace con data-catalog-card) y lo restaura al volver a la misma URL.
 * `getScroller` null = la ventana (el premium hace scroll en su propio contenedor).
 */
export function useCatalogScrollRestore(slug: string, getScroller?: () => HTMLElement | null): void {
  const scrollerRef = useRef(getScroller)
  scrollerRef.current = getScroller

  useEffect(() => {
    const onClick = (e: MouseEvent): void => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return // pestaña nueva: esta no se va
      if (!(e.target instanceof Element) || !e.target.closest('[data-catalog-card]')) return
      const el = scrollerRef.current?.() ?? null
      try {
        sessionStorage.setItem(SCROLL_KEY + here(), String(Math.round(el ? el.scrollTop : window.scrollY)))
        sessionStorage.setItem(LAST_KEY + slug, here())
      } catch { /* sin sessionStorage: se vuelve arriba */ }
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [slug])

  useEffect(() => {
    let y = 0
    try { y = Number(sessionStorage.getItem(SCROLL_KEY + here())) } catch { return }
    if (!y) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout>
    const restore = (): void => {
      const el = scrollerRef.current?.() ?? null
      const target = el ?? document.documentElement
      if (target.scrollHeight - target.clientHeight < y && ++tries < 20) { timer = setTimeout(restore, 50); return }
      ;(el ?? window).scrollTo({ top: y, behavior: 'instant' })
      try { sessionStorage.removeItem(SCROLL_KEY + here()) } catch { /* nada */ }
    }
    timer = setTimeout(restore, 60)
    return () => clearTimeout(timer)
  }, [])
}

export function sortCatalog<T extends { name: string; priceUsd: number; outOfStock?: boolean; availability?: string }>(items: T[], orden: CatalogSort): T[] {
  // Agotados siempre al final (con su badge), en cualquier orden. sort es estable: no altera el resto.
  const sinStock = (p: T): number => (p.outOfStock || p.availability === 'out_of_stock' ? 1 : 0)
  return [...byOrder(items, orden)].sort((a, b) => sinStock(a) - sinStock(b))
}

function byOrder<T extends { name: string; priceUsd: number }>(items: T[], orden: CatalogSort): T[] {
  if (!orden) return items
  if (orden === 'nombre') return [...items].sort((a, b) => a.name.localeCompare(b.name, 'es'))
  const dir = orden === 'precio-asc' ? 1 : -1
  // Sin precio (consultar) siempre al final.
  return [...items].sort((a, b) => (a.priceUsd > 0 ? 0 : 1) - (b.priceUsd > 0 ? 0 : 1) || dir * (a.priceUsd - b.priceUsd))
}
