/**
 * Fotos de "¿Qué practicas?" (solo servidor). Orden de prioridad: foto propia del negocio
 * (business.catalog_deportes_fotos) > foto automática de un producto > color de marca.
 */
import { randomUUID } from 'crypto'
import { access, readFile, rename, writeFile } from 'fs/promises'
import { join } from 'path'
import sharp from 'sharp'
import { z } from 'zod'
import { imagePath } from '@/lib/landing-sections'
import { parseDeportes } from '@/lib/catalog-deportes'
import type { DeporteFoto } from '@/types/deportes'

const FotosSchema = z.record(z.string(), imagePath())

/** Columna Json → mapa slug/ruta. Algo corrupto equivale a "sin fotos propias". */
export function readDeporteFotos(value: unknown): Record<string, string> {
  let raw = value
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return {} }
  }
  const parsed = FotosSchema.safeParse(raw ?? {})
  return parsed.success ? parsed.data : {}
}

export interface ProductoConDeportes {
  description: string | null
  images:      string[]
  isFeatured:  boolean
  createdAt:   number
}

/** Por deporte: primera foto del destacado; si no, del que tiene más fotos; a igualdad, el más reciente. */
export function fotosAutomaticas(products: ProductoConDeportes[]): Record<string, string> {
  const ordenados = products
    .filter(p => p.images.length > 0)
    .sort((a, b) =>
      Number(b.isFeatured) - Number(a.isFeatured)
      || b.images.length - a.images.length
      || b.createdAt - a.createdAt)
  const out: Record<string, string> = {}
  for (const p of ordenados) for (const d of parseDeportes(p.description)) out[d.slug] ??= p.images[0]
  return out
}

const PROPIA_WEBP = /^\/storage\/tenants\/\d+\/[a-z_]+\/[\w-]+\.webp$/
const ANCHO_CHICO = 480

/**
 * srcset con una variante de 480 px junto al original, para que el teléfono no baje la foto grande.
 * No se usa next/image: en producción /storage lo sirve nginx y el optimizador no ve las subidas nuevas.
 */
async function conVariante(src: string): Promise<DeporteFoto> {
  if (!PROPIA_WEBP.test(src)) return { src }
  const chica = src.replace(/\.webp$/, `_w${ANCHO_CHICO}.webp`)
  const archivo = (ruta: string): string => join(process.cwd(), ruta.slice(1))
  try {
    // Se lee a memoria: con la ruta, la caché de sharp deja el archivo abierto (bloqueado en Windows).
    const original = await readFile(archivo(src))
    const { width } = await sharp(original).metadata()
    if (!width || width <= ANCHO_CHICO) return { src }
    await access(archivo(chica)).catch(async () => {
      // Temporal y rename: otra visita nunca encuentra el archivo a medio escribir.
      const temporal = `${archivo(chica)}.${randomUUID()}.tmp`
      await writeFile(temporal, await sharp(original).resize({ width: ANCHO_CHICO }).webp({ quality: 80 }).toBuffer())
      await rename(temporal, archivo(chica))
    })
    return { src, srcSet: `${chica} ${ANCHO_CHICO}w, ${src} ${width}w` }
  } catch (error: unknown) {
    console.error('[deportes] no se pudo preparar la variante, se usa el original', { src, error })
    return { src }
  }
}

export async function prepararFotos(rutas: Record<string, string>): Promise<Record<string, DeporteFoto>> {
  const pares = await Promise.all(Object.entries(rutas).map(async ([slug, src]) => [slug, await conVariante(src)] as const))
  return Object.fromEntries(pares)
}
