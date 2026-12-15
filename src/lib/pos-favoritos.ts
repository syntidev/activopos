import type { FavoritoItem, FavoritosModo } from '@/types/pos-favoritos'

/**
 * Pestaña "Favoritos" del POS. Sin schema propio: el modo y el orden manual viven en business.settings
 *   pos_favoritos_modo   'automatico' | 'manual' | 'mixto' (ausente = 'mixto')
 *   pos_favoritos_orden  number[]  ids de producto en el orden que fijó el dueño (los ⭐ que no estén van al final, por nombre)
 * El ⭐ de cada producto es la columna Product.is_favorite. Este módulo es puro (sirve en cliente y servidor).
 */

export const FAVORITOS_MODOS: readonly FavoritosModo[] = ['automatico', 'manual', 'mixto']
export const FAVORITOS_MODO_DEFAULT: FavoritosModo = 'mixto'

/** Tope de la pestaña en Automático y Mixto (Mixto completa con más vendidos hasta aquí). */
export const FAVORITOS_MAX_AUTO = 12
/** Tope de fijados (Manual muestra todos los ⭐ hasta aquí). */
export const FAVORITOS_MAX_FIJADOS = 60
/** "Según la hora": ventana de ±2 h alrededor de la hora actual, sobre los últimos 30 días. */
export const FAVORITOS_FRANJA_MIN = 120
export const FAVORITOS_DIAS = 30
/** Con menos productos que esto vendidos en la franja, la franja no es confiable: se usan los 30 días completos. */
export const FAVORITOS_FRANJA_MIN_PRODUCTOS = 5

/** Cache del cliente (ambos POS): pasado este tiempo, o al cambiar el ajuste o un ⭐, se vuelve a pedir. */
export const FAVORITOS_CACHE_MS = 60_000
/** Evento de ventana que invalida el cache del cliente (Configuración, listado de Productos, POS). */
export const FAVORITOS_EVENTO = 'activopos:pos-favoritos-updated'

const record = (settings: unknown): Record<string, unknown> | null =>
  settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as Record<string, unknown> : null

export function readFavoritosModo(settings: unknown): FavoritosModo {
  const v = record(settings)?.pos_favoritos_modo
  return typeof v === 'string' && (FAVORITOS_MODOS as readonly string[]).includes(v) ? v as FavoritosModo : FAVORITOS_MODO_DEFAULT
}

export function readFavoritosOrden(settings: unknown): number[] {
  const v = record(settings)?.pos_favoritos_orden
  return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x) && x > 0) : []
}

/** Fijados en el orden del dueño: primero los de `orden` (en ese orden), luego el resto por nombre. */
export function ordenarFijados(fijados: readonly { id: number; name: string }[], orden: readonly number[]): number[] {
  const pos = new Map(orden.map((id, i) => [id, i]))
  return [...fijados]
    .sort((a, b) => {
      const pa = pos.get(a.id), pb = pos.get(b.id)
      if (pa !== undefined && pb !== undefined) return pa - pb
      if (pa !== undefined) return -1
      if (pb !== undefined) return 1
      return a.name.localeCompare(b.name, 'es')
    })
    .map(p => p.id)
}

/** Ids ordenados por cantidad neta (> 0) desc; empate por id para que el orden sea estable. */
export function rankingPorCantidad(netQty: ReadonlyMap<number, number>, permitidos: ReadonlySet<number>): number[] {
  return Array.from(netQty.entries())
    .filter(([id, q]) => q > 0 && permitidos.has(id))
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([id]) => id)
}

/**
 * Más vendidos "según la hora": si la franja tiene datos suficientes van primero (motivo 'franja') y se completa con
 * los 30 días; si no, solo los 30 días ('mas_vendido').
 */
export function masVendidosSegunHora(franja: readonly number[], mes: readonly number[]): FavoritoItem[] {
  const base: FavoritoItem[] = franja.length >= FAVORITOS_FRANJA_MIN_PRODUCTOS ? franja.map(id => ({ id, motivo: 'franja' })) : []
  const vistos = new Set(base.map(i => i.id))
  for (const id of mes) if (!vistos.has(id)) { vistos.add(id); base.push({ id, motivo: 'mas_vendido' }) }
  return base
}

/** Aplica el modo. `fijados` ya ordenados (ordenarFijados), `auto` ya rankeados (masVendidosSegunHora). */
export function componerFavoritos(modo: FavoritosModo, fijados: readonly number[], auto: readonly FavoritoItem[]): FavoritoItem[] {
  const pinned: FavoritoItem[] = fijados.slice(0, FAVORITOS_MAX_FIJADOS).map(id => ({ id, motivo: 'fijado' }))
  if (modo === 'manual') return pinned
  if (modo === 'automatico') return auto.slice(0, FAVORITOS_MAX_AUTO)
  const vistos = new Set(pinned.map(i => i.id))
  const out = [...pinned]
  for (const it of auto) {
    if (out.length >= FAVORITOS_MAX_AUTO) break
    if (!vistos.has(it.id)) { vistos.add(it.id); out.push(it) }
  }
  return out
}

/** Minuto del día (0–1439) del instante en la hora del negocio (Caracas). */
export function minutoDelDiaNegocio(at: Date, offsetHoras: number): number {
  const ms = at.getTime() + offsetHoras * 3_600_000
  const d = new Date(ms)
  return d.getUTCHours() * 60 + d.getUTCMinutes()
}
