import { test, expect, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'

/**
 * Hero en Grilla del catálogo premium. SOLO negocio de pruebas 217.
 * Correr contra una base temporal: TEST_DB=activopos_hero_tmp y el servidor
 * apuntando a la misma. Las fotos se sirven interceptadas, con un círculo al
 * centro: si algo se deforma, el círculo sale ovalado.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3105'
const BIZ = 217
const ADMIN_ID = 162
const HOME = '/catalogo-premium/zzb-pruebas'
const TIENDA = `${HOME}/tienda`
const OUT = path.join(__dirname, '..', '.doc', 'hero-grilla')
const RUTA = '/storage/tenants/217/landing/zzb-'

const FOTOS = {
  vertical:   [900, 1600, '#274c77'],
  cuadrada:   [1000, 1000, '#7a3b2e'],
  panoramica: [2400, 800, '#2f6b3a'],
} as const

const TAMANOS = [
  { nombre: '375x812',  width: 375,  height: 812 },
  { nombre: '768x1024', width: 768,  height: 1024 },
  { nombre: '1024x768', width: 1024, height: 768 },
  { nombre: '1280x800', width: 1280, height: 800 },
]

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

let plantilla = ''
let seccionId = 0
const fotos = new Map<string, Buffer>()

const url = (n: keyof typeof FOTOS): string => `${RUTA}${n}.png`

const base = {
  title: 'Rueda sin límites', subtitle: 'Bicicletas, cascos y repuestos en Margarita',
  cta_text: 'Ver la tienda', cta_link: `${TIENDA}?t=grande`, image_url: url('panoramica'),
}
const grilla = {
  ...base, layout: 'grilla',
  tiles: [
    { image_url: url('vertical'), title: 'Cascos y protección', cta_link: `${TIENDA}?t=arriba` },
    { image_url: url('cuadrada'), title: 'Repuestos', cta_link: `${TIENDA}?t=abajo` },
  ],
}

const limpiar = (): void => { sql(`DELETE FROM landing_sections WHERE business_id=${BIZ} AND type='hero'`) }

async function sesion(page: Page): Promise<void> {
  const token = await new SignJWT({ userId: ADMIN_ID, businessId: BIZ, role: 'admin', name: 'Admin pruebas' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  await page.route(`**${RUTA}**`, route => {
    const nombre = /zzb-(\w+)\.png/.exec(route.request().url())?.[1] ?? ''
    return route.fulfill({ body: fotos.get(nombre), contentType: 'image/png' })
  })
}

async function guardar(page: Page, config: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch(`/api/landing-sections/${seccionId}`, { data: { config } })
  expect(res.status(), await res.text()).toBe(200)
}

async function sinDesborde(page: Page): Promise<void> {
  const sobra = await page.evaluate(() => Array.from(document.querySelectorAll('html, body, body > div'))
    .map(el => el.scrollWidth - el.clientWidth).filter(d => d > 0))
  expect(sobra).toEqual([])
}

/** Cajas de las tarjetas del hero en Grilla: la sección que contiene el h1. */
async function cajas(page: Page): Promise<{ w: number; h: number; y: number }[]> {
  return page.locator('section:has(h1) :is(a, div):has(> img)').evaluateAll(els => els.map(el => {
    const r = el.getBoundingClientRect()
    return { w: r.width, h: r.height, y: r.y }
  }))
}

async function abrir(page: Page): Promise<void> {
  await page.goto(HOME)
  await expect(page.getByRole('heading', { level: 1, name: base.title })).toBeVisible()
  await page.waitForFunction(() => Array.from(document.images).filter(i => i.src.includes('zzb-')).every(i => i.complete && i.naturalWidth > 0))
}

async function recorrer(page: Page, caso: string): Promise<void> {
  for (const t of TAMANOS) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await abrir(page)
    await sinDesborde(page)
    await page.screenshot({ path: path.join(OUT, `${caso}-${t.nombre}.png`) })
  }
}

test.beforeAll(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  for (const [nombre, [w, h, color]] of Object.entries(FOTOS)) {
    const r = Math.min(w, h) * 0.28
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${color}"/>
      <circle cx="${w / 2}" cy="${h / 2}" r="${r}" fill="#f2c14e"/>
      <circle cx="${w / 2}" cy="${h / 2}" r="${r * 0.5}" fill="#fff"/>
      <rect x="12" y="12" width="${w - 24}" height="${h - 24}" fill="none" stroke="#fff" stroke-width="12"/></svg>`
    fotos.set(nombre, await sharp(Buffer.from(svg)).png().toBuffer())
  }
  limpiar()
  plantilla = sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)
  sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${BIZ}`)
})

test.afterAll(() => {
  limpiar()
  sql(`UPDATE businesses SET catalog_template='${plantilla}' WHERE id=${BIZ}`)
})

test('un hero guardado sin layout se ve en Clásico, como siempre', async ({ page }) => {
  await sesion(page)
  const crear = await page.request.post('/api/landing-sections', { data: { type: 'hero', config: base } })
  expect(crear.status(), await crear.text()).toBe(201)
  seccionId = ((await crear.json()) as { section: { id: number } }).section.id
  expect(sql(`SELECT JSON_CONTAINS_PATH(config,'one','$.layout','$.tiles') FROM landing_sections WHERE id=${seccionId}`)).toBe('0')

  await recorrer(page, 'clasico')
  // Alturas fijas del Clásico intactas.
  for (const [width, alto] of [[375, 520], [1280, 720]]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(() => page.locator('section:has(h1)').evaluate(el => el.getBoundingClientRect().height)).toBe(alto)
  }
})

test('Grilla con 3 imágenes: sin desborde, proporciones correctas y cada tarjeta navega', async ({ page }) => {
  await sesion(page)
  await guardar(page, grilla)
  await recorrer(page, 'grilla-3')

  for (const t of [...TAMANOS, { nombre: '320x640', width: 320, height: 640 }]) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await abrir(page)
    await sinDesborde(page)
    const [grande, arriba, abajo, ...resto] = await cajas(page)
    expect(resto).toEqual([])
    for (const c of [grande, arriba, abajo]) expect(c.h, t.nombre).toBeGreaterThanOrEqual(140)
    if (t.width < 768) {
      expect(grande.w / grande.h).toBeCloseTo(4 / 5, 1)
      expect(arriba.w / arriba.h).toBeCloseTo(1, 1)
      expect(arriba.y).toBe(abajo.y)
    } else {
      expect(grande.w / grande.h).toBeCloseTo(4 / 3, 1)
      expect(Math.abs(abajo.y + abajo.h - (grande.y + grande.h))).toBeLessThan(1)
      expect(arriba.w / arriba.h).toBeGreaterThan(1.25)
      expect(arriba.w / arriba.h).toBeLessThan(1.45)
    }
  }

  await page.setViewportSize({ width: 375, height: 812 })
  for (const [nombre, t] of [[/Rueda sin límites/, 'grande'], [/Cascos y protección/, 'arriba'], [/Repuestos/, 'abajo']] as const) {
    await abrir(page)
    await page.getByRole('link', { name: nombre }).click()
    await expect(page).toHaveURL(new RegExp(`/tienda\\?t=${t}`))
  }
})

test('Grilla con 1 pequeña ocupa toda la columna; sin pequeñas queda la grande sola', async ({ page }) => {
  await sesion(page)
  await guardar(page, { ...grilla, tiles: [{ image_url: '' }, grilla.tiles[1]] })
  await recorrer(page, 'grilla-1')
  const [grande, chica, ...resto] = await cajas(page)
  expect(resto).toEqual([])
  expect(Math.abs(chica.h - grande.h)).toBeLessThan(1)

  await guardar(page, { ...grilla, tiles: [] })
  await recorrer(page, 'grilla-sola')
  const sola = await cajas(page)
  expect(sola).toHaveLength(1)
  expect(sola[0].w).toBeGreaterThan(1200)
})

test('video de YouTube en Grilla: el iframe cubre la tarjeta en 16:9, sin barras', async ({ page }) => {
  await sesion(page)
  await page.route('**/www.youtube.com/**', route => route.fulfill({ body: '', contentType: 'text/html' }))
  await guardar(page, { ...grilla, video_url: 'https://youtu.be/dQw4w9WgXcQ' })
  for (const t of TAMANOS) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await page.goto(HOME)
    const m = await page.locator('section:has(h1) iframe').evaluate((el: HTMLIFrameElement) => ({
      w: el.offsetWidth, h: el.offsetHeight, cw: el.parentElement?.clientWidth ?? 0, ch: el.parentElement?.clientHeight ?? 0,
    }))
    expect(m.w / m.h, t.nombre).toBeCloseTo(16 / 9, 1)
    expect(Math.abs(m.h - m.ch), t.nombre).toBeLessThanOrEqual(1)
    expect(m.w, t.nombre).toBeGreaterThanOrEqual(m.cw)
    await sinDesborde(page)
  }
})

test('Configuración: el selector muestra las dos tarjetas y guarda', async ({ page }) => {
  await sesion(page)
  await guardar(page, base)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/configuracion')
  await page.getByRole('button', { name: 'Landing', exact: true }).click()
  await expect(page.getByRole('button', { name: /Clásico/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: /Grilla/ }).click()
  await expect(page.getByText('Tarjeta de arriba a la derecha')).toBeVisible()
  await expect(page.getByText('Tarjeta de abajo a la derecha')).toBeVisible()
  const respuesta = page.waitForResponse(r => r.url().includes(`/api/landing-sections/${seccionId}`) && r.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Guardar' }).last().click()
  expect((await respuesta).status()).toBe(200)
  await page.getByRole('button', { name: /Grilla/ }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(OUT, 'config-1280x800.png') })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: /Grilla/ }).scrollIntoViewIfNeeded()
  await sinDesborde(page)
  await page.screenshot({ path: path.join(OUT, 'config-375x812.png') })
})
