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
