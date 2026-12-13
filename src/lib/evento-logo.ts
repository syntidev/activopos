/** Logo de patrocinante (ADR-6): lo usan el panel y el formulario público. */
import { randomUUID } from 'crypto'
import { mkdir, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import sharp from 'sharp'

export const MAX_LOGO_BYTES = 2 * 1024 * 1024
/** Sin SVG: puede traer script. El formato se lee de los bytes, no del nombre. */
const FORMATOS = new Set(['jpeg', 'png', 'webp'])

/**
 * WebP de máximo 800 px, o null si no es un PNG/JPG/WebP legible. El tamaño lo valida quien llama.
 * `extra`: formatos adicionales para cargas del equipo (sharp llama 'heif' al AVIF).
 */
export async function convertirLogo(file: Blob, extra: readonly string[] = []): Promise<Buffer | null> {
  const buffer = Buffer.from(await file.arrayBuffer())
  try {
    // Tope de píxeles: un PNG de 2 MB puede descomprimir a cientos de megapíxeles.
    const opciones = { limitInputPixels: 40_000_000 }
    const meta = await sharp(buffer, opciones).metadata()
    if (!meta.format || !(FORMATOS.has(meta.format) || extra.includes(meta.format))) return null
    return await sharp(buffer, opciones).rotate().resize(800, 800, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 90 }).toBuffer()
  } catch {
    return null
  }
}

export const MAX_IMAGEN_SITIO_BYTES = 6 * 1024 * 1024

/** Foto del sitio (portada, kit): WebP de máximo 1920 px de ancho. Mismas validaciones que el logo; null si no se puede leer. */
export async function convertirImagenSitio(file: Blob): Promise<Buffer | null> {
  const buffer = Buffer.from(await file.arrayBuffer())
  try {
    const opciones = { limitInputPixels: 40_000_000 }
    const meta = await sharp(buffer, opciones).metadata()
    if (!meta.format || !FORMATOS.has(meta.format)) return null
    return await sharp(buffer, opciones).rotate().resize(1920, 1920, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()
  } catch {
    return null
  }
}

/** Guarda con nombre aleatorio y devuelve la ruta pública. */
export async function guardarLogo(businessId: number, webp: Buffer): Promise<string> {
  const nombre = `${randomUUID()}.webp`
  const carpeta = join(process.cwd(), 'storage', 'tenants', String(businessId), 'evento')
  await mkdir(carpeta, { recursive: true, mode: 0o755 })
  await writeFile(join(carpeta, nombre), webp)
  return `/storage/tenants/${businessId}/evento/${nombre}`
}

export const borrarLogo = (logoPath: string): Promise<void> => unlink(join(process.cwd(), logoPath))

/** Anchos extra de las fotos del sitio (srcset). El archivo base es el de 1920 px. */
export const ANCHOS_IMAGEN_SITIO = [768, 1280] as const

/** Guarda la foto base (1920) y sus variantes <uuid>-768.webp y <uuid>-1280.webp junto a ella. Devuelve la ruta base. */
export async function guardarImagenSitio(businessId: number, webp1920: Buffer): Promise<string> {
  const ruta = await guardarLogo(businessId, webp1920)
  const base = ruta.replace(/.webp$/, '')
  await Promise.all(ANCHOS_IMAGEN_SITIO.map(async ancho => {
    const variante = await sharp(webp1920).resize(ancho, null, { withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
    await writeFile(join(process.cwd(), `${base}-${ancho}.webp`), variante)
  }))
  return ruta
}

/** Borra la foto base y sus variantes; lo que ya no exista se ignora. */
export async function borrarImagenSitio(ruta: string): Promise<void> {
  const base = ruta.replace(/.webp$/, '')
  await Promise.all([ruta, ...ANCHOS_IMAGEN_SITIO.map(a => `${base}-${a}.webp`)].map(r => borrarLogo(r).catch(() => undefined)))
}
