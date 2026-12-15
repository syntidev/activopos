'use client'

import { createContext, useCallback, useContext, type ReactNode } from 'react'

/**
 * Enlaces internos del catálogo 360 (portada ↔ listado ↔ ficha). Las rutas salen de lib/catalog/nav.ts (NAV, rutaFicha,
 * rutaListado); aquí solo se les pone el prefijo del negocio y, en la vista previa del dueño (?vista=v2), se conserva la
 * vista para que la navegación no caiga en el diseño anterior.
 */
interface Ctx { slug: string; vista: boolean }
const EnlacesCtx = createContext<Ctx | null>(null)

export function EnlacesV2({ slug, vista, children }: Ctx & { children: ReactNode }) {
  return <EnlacesCtx.Provider value={{ slug, vista }}>{children}</EnlacesCtx.Provider>
}

/** href(ruta): ruta nativa ('' , '/productos?categoria=x', '/p/5') → enlace del negocio. */
export function useEnlaceV2(): (ruta?: string) => string {
  const ctx = useContext(EnlacesCtx)
  if (!ctx) throw new Error('useEnlaceV2 debe usarse dentro de EnlacesV2')
  const { slug, vista } = ctx
  return useCallback((ruta = '') => {
    const base = `/catalogo/${slug}${ruta}`
    return vista ? `${base}${base.includes('?') ? '&' : '?'}vista=v2` : base
  }, [slug, vista])
}
