import { z } from 'zod'

/** Fotos de producto: tope de casillas del editor (6) y largo máximo de cada ruta. */
export const MAX_IMAGES = 6
export const MAX_IMAGE_PATH = 300

/**
 * Ruta propia del negocio: la que arma /api/upload/image (`/storage/tenants/{business_id}/…`), sin `..` ni `\0`.
 * Una URL externa o una ruta de otro negocio terminaba en el `<img>` del catálogo público.
 * `kept` = rutas que ya tiene guardadas ese producto/categoría: se aceptan tal cual para que un dato viejo
 * (foto de demo, ruta /uploads/) no impida guardar el resto de la edición. Lo nuevo siempre pasa por la regla.
 */
export function tenantImageSchema(businessId: number, kept: ReadonlySet<string> = new Set()) {
  const prefix = `/storage/tenants/${businessId}/`
  return z.string().max(MAX_IMAGE_PATH).refine(
    v => kept.has(v) || (v.startsWith(prefix) && !v.includes('..') && !v.includes('\0')),
    { message: `La foto debe ser una imagen subida a este negocio (${prefix}…)` },
  )
}

export function tenantImagesSchema(businessId: number, kept: ReadonlySet<string> = new Set()) {
  return z.array(tenantImageSchema(businessId, kept)).max(MAX_IMAGES).nullable().optional()
}

/** `images` guardado como JSON en la columna: lo que ya tiene el producto (para `kept`). */
export function storedImages(raw: string | null): Set<string> {
  if (!raw) return new Set()
  try {
    const v: unknown = JSON.parse(raw)
    return new Set(Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])
  } catch {
    return new Set()
  }
}
