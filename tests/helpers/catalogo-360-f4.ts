import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import sharp from 'sharp'

/**
 * Catálogo estándar 360 · fase 4 (impeccable). Negocio ZZ propio 'zzg-f4-multi' sembrado por scripts/seed-catalogo-360-f4-zz.sql
 * (nunca 33, 55 ni 87). Reproduce multi-demo: nombre largo, 6 categorías, fotos de Farmacia sobre fondo gris de estudio,
 * producto por peso y agotado. Las imágenes se generan aquí (public/uploads/<id>/zzf4/, fuera de git).
 * `raices` permite escribirlas también en otra copia del repo (la de main, para las capturas "antes").
 */
export const SLUG_MULTI = 'zzg-f4-multi'
export const TASA_F4 = 939.754

type Foto = { archivo: string; color: string; fondo: string | null; forma: 'caja' | 'frasco' | 'bolsa' | 'herramienta' }

const GRIS = '#E4E4E4'
const FOTOS: Foto[] = [
  { archivo: 'gris-caja.jpg', color: '#D62828', fondo: GRIS, forma: 'caja' },
  { archivo: 'gris-blister.jpg', color: '#3A86FF', fondo: GRIS, forma: 'caja' },
  { archivo: 'gris-frasco.jpg', color: '#2A9D8F', fondo: GRIS, forma: 'frasco' },
  { archivo: 'gris-cinta.jpg', color: '#FFB703', fondo: GRIS, forma: 'herramienta' },
  { archivo: 'curitas.png', color: '#F4A261', fondo: null, forma: 'caja' },
  { archivo: 'arroz.jpg', color: '#E9D8A6', fondo: '#FFFFFF', forma: 'bolsa' },
  { archivo: 'queso.jpg', color: '#FFF3B0', fondo: '#7F5539', forma: 'caja' },
  { archivo: 'harina.jpg', color: '#F4D35E', fondo: '#FFFFFF', forma: 'bolsa' },
  { archivo: 'refresco.jpg', color: '#9B2226', fondo: '#264653', forma: 'frasco' },
  { archivo: 'martillo.jpg', color: '#6C757D', fondo: '#DDB892', forma: 'herramienta' },
  { archivo: 'cuaderno.jpg', color: '#264653', fondo: '#F8F9FA', forma: 'caja' },
  { archivo: 'lapiz.png', color: '#FFB703', fondo: null, forma: 'herramienta' },
  { archivo: 'detergente.jpg', color: '#4361EE', fondo: '#FFFFFF', forma: 'caja' },
]

function svgFoto(f: Foto): string {
  const w = 800, h = 800
  const fondo = f.fondo ? `<rect width="${w}" height="${h}" fill="${f.fondo}"/>` : ''
  const figura = {
    caja: `<rect x="250" y="170" width="300" height="460" rx="20" fill="${f.color}"/><rect x="290" y="330" width="220" height="110" rx="10" fill="#FFFFFF" fill-opacity="0.9"/>`,
    frasco: `<rect x="350" y="140" width="100" height="90" rx="12" fill="#333"/><rect x="280" y="220" width="240" height="440" rx="60" fill="${f.color}"/><rect x="310" y="380" width="180" height="120" rx="10" fill="#FFFFFF" fill-opacity="0.9"/>`,
    bolsa: `<path d="M260 190 h280 l40 440 q0 40 -40 40 h-280 q-40 0 -40 -40 z" fill="${f.color}" stroke="#00000022" stroke-width="6"/><rect x="300" y="370" width="200" height="120" rx="16" fill="#ffffffcc"/>`,
    herramienta: `<rect x="370" y="200" width="60" height="460" rx="20" fill="#8D6E63"/><rect x="240" y="150" width="320" height="110" rx="24" fill="${f.color}"/>`,
  }[f.forma]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${fondo}${figura}</svg>`
}

/** Portada propia 1600×600: foto de estantería con el nombre (como sube un dueño real). */
const PORTADA = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="600">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#134E4A"/><stop offset="1" stop-color="#0F766E"/></linearGradient></defs>
  <rect width="1600" height="600" fill="url(#g)"/>
  ${Array.from({ length: 3 }, (_, r) => Array.from({ length: 16 }, (_, c) =>
    `<rect x="${40 + c * 96}" y="${70 + r * 170}" width="70" height="${110 - (c % 3) * 12}" rx="8" fill="${['#F4A261', '#E9C46A', '#2A9D8F', '#E76F51', '#8ECAE6'][(c + r) % 5]}" fill-opacity="0.55"/>`).join('')).join('')}
  <rect x="0" y="0" width="1600" height="600" fill="#000" fill-opacity="0.25"/>
  <text x="800" y="290" font-family="sans-serif" font-size="92" font-weight="700" fill="#FFFFFF" text-anchor="middle">ABASTO MULTI DEMO</text>
  <text x="800" y="380" font-family="sans-serif" font-size="48" font-weight="600" fill="#FDE68A" text-anchor="middle">Todo para tu casa, a un mensaje</text>
</svg>`

async function escribir(dir: string, archivo: string, svg: string): Promise<void> {
  const img = sharp(Buffer.from(svg))
  const ext = path.extname(archivo)
  const buf = ext === '.png' ? await img.png().toBuffer() : await img.flatten({ background: '#FFFFFF' }).jpeg({ quality: 84 }).toBuffer()
  writeFileSync(path.join(dir, archivo), buf)
}

/** Siembra 'zzg-f4-multi' y genera sus imágenes en cada raíz del repo indicada. Devuelve el id. */
export async function sembrarF4(raices: string[] = [path.join(__dirname, '..', '..')]): Promise<number> {
  const out = execFileSync('mysql', ['-uroot', '-h127.0.0.1', '--default-character-set=utf8mb4', '-N', process.env.TEST_DB ?? 'activopos'],
    { input: readFileSync(path.join(__dirname, '..', '..', 'scripts', 'seed-catalogo-360-f4-zz.sql')) }).toString().trim()
  const id = Number(out.split('\n').pop())
  for (const raiz of raices) {
    const dir = path.join(raiz, 'public', 'uploads', String(id), 'zzf4')
    mkdirSync(dir, { recursive: true })
    for (const f of FOTOS) await escribir(dir, f.archivo, svgFoto(f))
    await escribir(dir, 'portada.jpg', PORTADA)
  }
  return id
}
