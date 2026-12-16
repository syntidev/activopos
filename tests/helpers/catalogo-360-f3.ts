import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import sharp from 'sharp'

/**
 * Catálogo estándar 360 · fase 3 (pulido). Dos negocios ZZ propios sembrados por scripts/seed-catalogo-360-f3-zz.sql
 * (nunca 33, 55 ni 87): 'zzg-f3-marca' (color, logo, portada con texto en los bordes, fotos mixtas) y 'zzg-f3-simple'
 * (sin portada, logo ni teléfono; color por defecto). Las imágenes se generan aquí (public/uploads/<id>/zzf3/, fuera de git).
 */
export const SLUG_MARCA = 'zzg-f3-marca'
export const SLUG_SIMPLE = 'zzg-f3-simple'
export const COLOR_MARCA = '#7C3AED'

type Foto = { archivo: string; ancho: number; alto: number; color: string; transparente: boolean }

const FOTOS: Foto[] = [
  { archivo: 'pastillas.png', ancho: 800, alto: 800, color: '#E63946', transparente: true },
  { archivo: 'alcohol.jpg', ancho: 900, alto: 600, color: '#457B9D', transparente: false },
  { archivo: 'curitas.webp', ancho: 800, alto: 800, color: '#F4A261', transparente: false },
  { archivo: 'cerveza.jpg', ancho: 600, alto: 900, color: '#B08900', transparente: false },
  { archivo: 'zulia.png', ancho: 700, alto: 900, color: '#2A9D8F', transparente: true },
  { archivo: 'cuaderno.jpg', ancho: 1000, alto: 640, color: '#264653', transparente: false },
  { archivo: 'lapiz.png', ancho: 800, alto: 800, color: '#FFB703', transparente: true },
  { archivo: 'marcador.webp', ancho: 800, alto: 800, color: '#023047', transparente: false },
  { archivo: 'carpeta.jpg', ancho: 800, alto: 800, color: '#DDA15E', transparente: false },
  { archivo: 'borrador.png', ancho: 800, alto: 600, color: '#8338EC', transparente: true },
]

/** Producto genérico: fondo de estudio (opaco) o sin fondo (PNG recortado). */
function svgFoto(f: Foto): string {
  const { ancho: w, alto: h } = f
  const fondo = f.transparente ? '' : `<rect width="${w}" height="${h}" fill="#E9E7E2"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${fondo}
    <rect x="${w * 0.28}" y="${h * 0.18}" width="${w * 0.44}" height="${h * 0.64}" rx="${Math.min(w, h) * 0.06}" fill="${f.color}"/>
    <rect x="${w * 0.34}" y="${h * 0.42}" width="${w * 0.32}" height="${h * 0.16}" rx="12" fill="#FFFFFF" fill-opacity="0.85"/></svg>`
}

/** Portada 1920×800 con texto pegado arriba y abajo: si la banda la recorta, el texto se corta (lo que vio Carlos). */
const PORTADA = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="800">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4C1D95"/><stop offset="1" stop-color="#A78BFA"/></linearGradient></defs>
  <rect width="1920" height="800" fill="url(#g)"/>
  <text x="960" y="120" font-family="sans-serif" font-size="96" font-weight="700" fill="#FFFFFF" text-anchor="middle">BODEGÓN LA MARCA</text>
  <text x="960" y="745" font-family="sans-serif" font-size="72" font-weight="700" fill="#FDE68A" text-anchor="middle">Ofertas de diciembre</text>
</svg>`

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
  <circle cx="128" cy="128" r="120" fill="${COLOR_MARCA}"/>
  <text x="128" y="160" font-family="sans-serif" font-size="110" font-weight="700" fill="#FFFFFF" text-anchor="middle">LM</text></svg>`

async function escribir(dir: string, archivo: string, svg: string): Promise<void> {
  const img = sharp(Buffer.from(svg))
  const ext = path.extname(archivo)
  const buf = ext === '.png' ? await img.png().toBuffer() : ext === '.webp' ? await img.webp({ quality: 80 }).toBuffer() : await img.flatten({ background: '#FFFFFF' }).jpeg({ quality: 82 }).toBuffer()
  writeFileSync(path.join(dir, archivo), buf)
}

/** Siembra los dos negocios ZZ y genera sus imágenes. Devuelve { marca, simple } (ids). */
export async function sembrarF3(): Promise<{ marca: number; simple: number }> {
  const out = execFileSync('mysql', ['-uroot', '-h127.0.0.1', '--default-character-set=utf8mb4', '-N', process.env.TEST_DB ?? 'activopos'],
    { input: readFileSync(path.join(__dirname, '..', '..', 'scripts', 'seed-catalogo-360-f3-zz.sql')) }).toString().trim()
  const [marca, simple] = out.split('\n').pop()!.split(',').map(Number)
  for (const id of [marca, simple]) {
    const dir = path.join(__dirname, '..', '..', 'public', 'uploads', String(id), 'zzf3')
    mkdirSync(dir, { recursive: true })
    for (const f of FOTOS) await escribir(dir, f.archivo, svgFoto(f))
    await escribir(dir, 'portada.jpg', PORTADA)
    await escribir(dir, 'logo.png', LOGO)
  }
  return { marca, simple }
}

export const FOTOS_TRANSPARENTES = FOTOS.filter(f => f.transparente).map(f => f.archivo)
