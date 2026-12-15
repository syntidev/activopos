import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import sharp from 'sharp'
import { expect as base, type Page } from '@playwright/test'
import { sql } from '../alta-helpers'

/**
 * Ayudas del catálogo estándar 360 (v2). Negocio ZZ propio 'zzg-catalogo-360' sembrado por scripts/seed-catalogo-360-zz.sql
 * (nunca 33, 55 ni 87). Las fotos son ilustraciones generadas aquí (public/uploads/<id>/zzg/, fuera de git).
 * Selectores SOLO por rol y texto accesible.
 */
export const SLUG = 'zzg-catalogo-360'
export const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
export const HOME = `/catalogo/${SLUG}`
export const RATE = 100

export const expect = base.configure({ timeout: 30_000 })

export const usd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const bs = (n: number): string => `Bs. ${(n * RATE).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const FOTOS: Record<string, { color: string; forma: 'bolsa' | 'botella' | 'caja' | 'redondo' | 'franela' }> = {
  arroz: { color: '#E9D8A6', forma: 'bolsa' },
  harina: { color: '#F4D35E', forma: 'bolsa' },
  pasta: { color: '#EE9B00', forma: 'caja' },
  queso: { color: '#FFF3B0', forma: 'redondo' },
  queso2: { color: '#FFE08A', forma: 'caja' },
  queso3: { color: '#FFF8D6', forma: 'bolsa' },
  jamon: { color: '#F4A3A8', forma: 'redondo' },
  torta: { color: '#FCE1E4', forma: 'redondo' },
  refresco: { color: '#9B2226', forma: 'botella' },
  agua: { color: '#8ECAE6', forma: 'botella' },
  detergente: { color: '#4361EE', forma: 'caja' },
  franela: { color: '#2A9D8F', forma: 'franela' },
}

function svgProducto(color: string, forma: string): string {
  const figura = {
    bolsa: `<path d="M260 210 h280 l40 420 q0 40 -40 40 h-280 q-40 0 -40 -40 z" fill="${color}" stroke="#00000022" stroke-width="6"/><rect x="300" y="380" width="200" height="120" rx="16" fill="#ffffffcc"/>`,
    caja: `<rect x="230" y="190" width="340" height="460" rx="24" fill="${color}" stroke="#00000022" stroke-width="6"/><rect x="280" y="360" width="240" height="120" rx="16" fill="#ffffffcc"/>`,
    botella: `<rect x="360" y="120" width="80" height="90" rx="12" fill="#333"/><path d="M330 210 h140 q60 60 60 140 v280 q0 40 -40 40 h-180 q-40 0 -40 -40 v-280 q0 -80 60 -140 z" fill="${color}" stroke="#00000022" stroke-width="6"/><rect x="300" y="420" width="200" height="110" rx="12" fill="#ffffffcc"/>`,
    redondo: `<ellipse cx="400" cy="470" rx="250" ry="130" fill="#00000014"/><ellipse cx="400" cy="400" rx="250" ry="150" fill="${color}" stroke="#00000022" stroke-width="6"/>`,
    franela: `<path d="M260 220 l90 -50 q50 40 100 0 l90 50 l80 110 l-70 50 l-40 -40 v330 h-320 v-330 l-40 40 l-70 -50 z" fill="${color}" stroke="#00000022" stroke-width="6"/>`,
  }[forma]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><rect width="800" height="800" fill="#F7F7F5"/>${figura}</svg>`
}

const PORTADA = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="640">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#14532D"/><stop offset="1" stop-color="#65A30D"/></linearGradient></defs>
  <rect width="1600" height="640" fill="url(#g)"/>
  ${Array.from({ length: 18 }, (_, i) => `<circle cx="${(i * 97) % 1600}" cy="${(i * 173) % 640}" r="${40 + (i % 5) * 22}" fill="#ffffff" fill-opacity="${0.05 + (i % 4) * 0.03}"/>`).join('')}
  <rect x="120" y="230" width="520" height="180" rx="24" fill="#ffffff" fill-opacity="0.14"/>
</svg>`

/** Siembra la base temporal y genera fotos y portada. Devuelve el id del negocio. */
export async function sembrar(): Promise<number> {
  const out = execFileSync('mysql', ['-uroot', '-h127.0.0.1', '--default-character-set=utf8mb4', '-N', process.env.TEST_DB ?? 'activopos'],
    { input: readFileSync(path.join(__dirname, '..', '..', 'scripts', 'seed-catalogo-360-zz.sql')) }).toString().trim()
  const bid = Number(out.split('\n').pop())
  const dir = path.join(__dirname, '..', '..', 'public', 'uploads', String(bid), 'zzg')
  mkdirSync(dir, { recursive: true })
  for (const [nombre, f] of Object.entries(FOTOS)) {
    writeFileSync(path.join(dir, `${nombre}.webp`), await sharp(Buffer.from(svgProducto(f.color, f.forma))).webp({ quality: 80 }).toBuffer())
  }
  writeFileSync(path.join(dir, 'portada.webp'), await sharp(Buffer.from(PORTADA)).webp({ quality: 80 }).toBuffer())
  return bid
}

/** Enciende o apaga el diseño nuevo (lo mismo que hace el interruptor de Configuración › Tema Visual). */
export function v2(bid: number, on: boolean): void {
  sql(`UPDATE businesses SET settings = JSON_SET(COALESCE(settings, JSON_OBJECT()), '$.catalogo_v2', ${on ? 'TRUE' : 'FALSE'}) WHERE id=${bid}`)
}

export const productId = (bid: number, name: string): number =>
  Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${name}'`))

export const telefono = (): string => `0414${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`

/** IP distinta por prueba (la ruta de pedido limita por IP) y WhatsApp capturado en vez de abrirse. */
export async function preparar(page: Page): Promise<void> {
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
  await page.context().setExtraHTTPHeaders({ 'x-real-ip': ip })
  await page.addInitScript(() => {
    const w = window as unknown as { __wa: string[] }
    w.__wa = []
    window.open = (url?: string | URL) => { w.__wa.push(String(url)); return null }
  })
}

export const whatsappAbierto = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __wa: string[] }).__wa)
