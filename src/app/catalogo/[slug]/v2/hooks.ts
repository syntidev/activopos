'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { matchesWords, type SynonymGroups } from '@/lib/search-synonyms'
import { plano } from '@/lib/catalog-deportes'
import { redondearKg } from '@/lib/catalog/v2'
import type { ProductoV2 } from '@/types/catalogo-v2'
import { useCart } from '../CartContext'

const ESCRITORIO = '(min-width: 1024px)'

/** true desde 1024 px. false en el servidor y antes de montar (teléfono primero). */
export function useEscritorio(): boolean {
  const [es, setEs] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia(ESCRITORIO)
    const upd = (): void => setEs(mq.matches)
    upd()
    mq.addEventListener('change', upd)
    return () => mq.removeEventListener('change', upd)
  }, [])
  return es
}

/** 'smooth' salvo que el usuario pida menos movimiento (prefers-reduced-motion): entonces el salto es instantáneo. */
export function desplazamiento(): ScrollBehavior {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}

const normal = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/**
 * Búsqueda tolerante del 360 (portada y listado): código, SKU o "Ref" los resuelve el servidor (misma búsqueda que el POS);
 * nombre y categoría, al instante en el cliente, con sinónimos del negocio, sin acentos ni mayúsculas, AND entre palabras.
 */
export function useCoincidencia(slug: string, query: string, sinonimos: SynonymGroups): (p: ProductoV2) => boolean {
  const [serverHits, setServerHits] = useState<Set<number>>(() => new Set())
  useEffect(() => {
    const q = query.trim()
    if (q.length < 3) { setServerHits(new Set()); return }
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/catalog/${slug}/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        if (!r.ok) return
        const j = await r.json() as { results?: Array<{ id: number }> }
        setServerHits(new Set((j.results ?? []).map(h => h.id)))
      } catch { /* sin red: queda el filtro local */ }
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [query, slug])

  return useCallback((p: ProductoV2): boolean => {
    const q = query.trim()
    if (!q) return true
    if (serverHits.has(p.id)) return true
    const texto = `${p.nombre} ${p.categoria ?? ''}`
    if (sinonimos.length > 0) return matchesWords(plano(texto), q, sinonimos)
    const t = normal(texto)
    return normal(q).split(/\s+/).filter(Boolean).slice(0, 5).every(w => t.includes(w))
  }, [query, serverHits, sinonimos])
}

/** Unidades y kg del pedido por separado (venta por peso): "2 artículos · 0,5 kg". `lineasKg` = productos por peso distintos. */
export function useResumenPedido(porPeso: ReadonlySet<number>): { unidades: number; kg: number; lineasKg: number } {
  const { cart } = useCart()
  return useMemo(() => cart.reduce((acc, i) => (
    i.by_weight === true || (porPeso.has(i.product_id) && i.variant_id === undefined)
      ? { ...acc, kg: redondearKg(acc.kg + i.qty), lineasKg: acc.lineasKg + 1 }
      : { ...acc, unidades: acc.unidades + i.qty }
  ), { unidades: 0, kg: 0, lineasKg: 0 }), [cart, porPeso])
}
