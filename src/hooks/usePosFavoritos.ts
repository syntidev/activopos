'use client'

import { useCallback, useEffect, useState } from 'react'
import { FAVORITOS_CACHE_MS, FAVORITOS_EVENTO } from '@/lib/pos-favoritos'
import type { FavoritoItem, FavoritosModo, FavoritosResponse } from '@/types/pos-favoritos'

/**
 * Pestaña "Favoritos" de ambos POS: GET /api/pos/favoritos con cache corto (60 s) compartido en la pestaña del navegador.
 * Se vuelve a pedir: al pasar el cache y volver a la ventana, o al instante cuando alguien dispara FAVORITOS_EVENTO
 * (cambiar el modo en Configuración, marcar ⭐ en Productos o en el POS).
 */
let cache: { at: number; data: FavoritosResponse } | null = null

async function pedir(): Promise<FavoritosResponse | null> {
  try {
    // El reloj del POS decide la franja horaria ("según la hora"); los 30 días los cuenta el servidor.
    const r = await fetch(`/api/pos/favoritos?ahora=${Date.now()}`, { cache: 'no-store' })
    if (!r.ok) return null
    const data = await r.json() as FavoritosResponse
    cache = { at: Date.now(), data }
    return data
  } catch {
    return null
  }
}

export interface PosFavoritos {
  modo:     FavoritosModo | null
  items:    FavoritoItem[]
  cargando: boolean
}

export function usePosFavoritos(): PosFavoritos {
  const fresco = cache && Date.now() - cache.at < FAVORITOS_CACHE_MS ? cache.data : null
  const [data, setData] = useState<FavoritosResponse | null>(fresco)
  const [cargando, setCargando] = useState(!fresco)

  const refrescar = useCallback((forzar: boolean) => {
    if (!forzar && cache && Date.now() - cache.at < FAVORITOS_CACHE_MS) { setData(cache.data); setCargando(false); return }
    void pedir().then(d => { if (d) setData(d); setCargando(false) })
  }, [])

  useEffect(() => {
    refrescar(false)
    const invalidar = (): void => { cache = null; refrescar(true) }
    const alVolver = (): void => { if (document.visibilityState === 'visible') refrescar(false) }
    window.addEventListener(FAVORITOS_EVENTO, invalidar)
    document.addEventListener('visibilitychange', alVolver)
    return () => {
      window.removeEventListener(FAVORITOS_EVENTO, invalidar)
      document.removeEventListener('visibilitychange', alVolver)
    }
  }, [refrescar])

  return { modo: data?.modo ?? null, items: data?.items ?? [], cargando }
}

/** Avisa a los POS abiertos en esta pestaña que la lista cambió (ajuste o ⭐). */
export function avisarFavoritosCambiados(): void {
  cache = null
  window.dispatchEvent(new Event(FAVORITOS_EVENTO))
}

/** Marca o quita el ⭐ de un producto (PATCH /api/products/{id}; el servidor responde 403 al cajero). */
export async function fijarFavorito(productId: number, valor: boolean): Promise<boolean> {
  try {
    const r = await fetch(`/api/products/${productId}`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ is_favorite: valor }),
    })
    if (!r.ok) return false
    avisarFavoritosCambiados()
    return true
  } catch {
    return false
  }
}
