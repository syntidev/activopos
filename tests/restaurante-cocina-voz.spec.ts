import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type APIResponse, type Page } from '@playwright/test'
import sharp from 'sharp'
import { BASE, CAPTURAS, ensureBusiness, ensureUser, login, seedCarta, sql, type CartaSeed } from './helpers/restaurante-kds'
import { pickSpanishVoice, spokenQuantity, spokenTicket } from '../src/lib/voz'

/**
 * Restaurante · Lote 3 — cocina visual y con voz: opciones por punto de preparación, comanda visual, voz (speechSynthesis simulado),
 * despacho de caja ("Listo" y "Entregado") y capturas en 4 viewports. Solo activopos_kds / activopos_rest_tmp.
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

const SHOTS = path.join(CAPTURAS, '..', 'restaurante-operable', 'lote-3')
const VIEWPORTS = [{ w: 375, h: 812 }, { w: 768, h: 1024 }, { w: 1024, h: 768 }, { w: 1280, h: 800 }] as const
const PHOTO_FILE = 'zz-lote3-hamburguesa.webp'

let A = 0
let PHOTO = ''
let admin = 0, cashier = 0, waiter = 0, cook = 0
let carta: CartaSeed
let cocina = 0

type Json = Record<string, unknown>
type Spoken = { __spoken: string[] }
const call = (page: Page, method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, data?: Json): Promise<APIResponse> => page.request.fetch(`${BASE}${url}`, { method, data })
const body = async <T>(r: APIResponse): Promise<T> => (await r.json()) as T
const as = (page: Page, role: 'admin' | 'cashier' | 'waiter' | 'kitchen', uid: number): ReturnType<typeof login> => login(page.context(), A, role, uid)
const spokenNow = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as Spoken).__spoken)
const statusOf = (label: string): string => sql(`SELECT GROUP_CONCAT(DISTINCT oi.kds_status) FROM order_items oi JOIN orders o ON o.id=oi.order_id JOIN dining_tables t ON t.id=o.table_id WHERE t.label='${label}' AND t.business_id=${A}`)

/** Voz simulada: guarda lo que se dice en window.__spoken y ofrece una voz es-VE. */
const FAKE_SPEECH = `
  window.__spoken = [];
  window.SpeechSynthesisUtterance = function (t) { this.text = t; this.lang = ''; };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    speak: function (u) { window.__spoken.push(u.text) },
    getVoices: function () { return [{ lang: 'en-US', name: 'En' }, { lang: 'es-VE', name: 'Es VE' }] },
    addEventListener: function () {}, removeEventListener: function () {}, cancel: function () {},
  } });
`

/** En producción nginx sirve /storage/…; en local no: se responde con el archivo real del disco, igual que haría nginx. */
async function serveStorage(page: Page): Promise<void> {
  await page.route('**/storage/tenants/**', route => route.fulfill({ path: path.join(process.cwd(), decodeURIComponent(new URL(route.request().url()).pathname)) }))
}

/** Mesa nueva con una cuenta enviada a cocina (mesonero). El plato sale "Sin cebolla" si mods. */
async function newOrder(page: Page, label: string, qty: number, product = carta.pasta): Promise<number> {
  await as(page, 'admin', admin)
  const areaId = Number(sql(`SELECT id FROM service_areas WHERE business_id=${A} LIMIT 1`))
  const tid = (await body<{ tables: Array<{ id: number }> }>(await call(page, 'POST', '/api/restaurante/mesas', { area_id: areaId, label, capacity: 4 }))).tables[0].id
  await as(page, 'waiter', waiter)
  const acc = (await body<{ account: { id: number } }>(await call(page, 'POST', '/api/restaurante/cuentas', { table_id: tid, guests: 2 }))).account.id
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${acc}/items`, { product_id: product, quantity: qty })).status()).toBe(201)
  sql(`UPDATE order_items SET modifiers='[{"group":"Cebolla","option":"Sin cebolla","price_usd":0}]' WHERE order_id=${acc}`)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${acc}/enviar`, {})).status()).toBe(200)
  return acc
}

test.beforeAll(async () => {
  A = ensureBusiness('zzkds-e', true)
  admin = ensureUser(A, 'admin', 'Admin Voz')
  cashier = ensureUser(A, 'cashier', 'Caja Voz')
  waiter = ensureUser(A, 'waiter', 'Mesonero Voz')
  cook = ensureUser(A, 'kitchen', 'Cocina Voz')
  sql(`UPDATE users SET is_active=1 WHERE business_id=${A}`) // otros specs de este negocio dejan usuarios apagados
  carta = seedCarta(A)
  // Foto real (archivo de verdad) en storage/tenants/<negocio>/products, donde la guarda la subida de imágenes.
  PHOTO = `/storage/tenants/${A}/products/${PHOTO_FILE}`
  const dir = path.join(process.cwd(), 'storage', 'tenants', String(A), 'products')
  fs.mkdirSync(dir, { recursive: true })
  await sharp({ create: { width: 320, height: 320, channels: 3, background: { r: 196, g: 112, b: 36 } } })
    .composite([{ input: Buffer.from('<svg width="320" height="320"><circle cx="160" cy="160" r="110" fill="#f4d58d"/><circle cx="160" cy="160" r="60" fill="#8c3b12"/></svg>') }])
    .webp().toFile(path.join(dir, PHOTO_FILE))
  sql(`UPDATE products SET images='["${PHOTO}"]' WHERE id=${carta.pasta}`)
  fs.mkdirSync(SHOTS, { recursive: true })
})

test('la voz arma la frase en español, elige la voz es-VE y las cantidades concuerdan', () => {
  expect(spokenQuantity(1, 'Hamburguesa clásica')).toBe('una')
  expect(spokenQuantity(1, 'Perro caliente')).toBe('un')
  expect(spokenQuantity(2, 'Pasta')).toBe('dos')
  expect(spokenQuantity(25, 'Pasta')).toBe('25')
  const items = [
    { quantity: 2, product_name: 'Hamburguesa clásica', modifiers: [], note: null, status: 'sent' as const },
    { quantity: 1, product_name: 'Hamburguesa clásica', modifiers: [{ group: 'g', option: 'Sin cebolla', price_usd: 0 }], note: null, status: 'sent' as const },
    { quantity: 9, product_name: 'Anulado', modifiers: [], note: null, status: 'void' as const },
  ]
  expect(spokenTicket({ table_label: '5', order_number: 'X-1' }, items)).toBe('Mesa 5. Dos hamburguesa clásica, una hamburguesa clásica sin cebolla.')
  const v = (lang: string): SpeechSynthesisVoice => ({ lang, name: lang } as SpeechSynthesisVoice)
  expect(pickSpanishVoice([v('en-US'), v('es-ES'), v('es-VE')])?.lang).toBe('es-VE')
  expect(pickSpanishVoice([v('es-MX'), v('es-ES')])?.lang).toBe('es-ES')
  expect(pickSpanishVoice([v('en-US')])).toBeNull()
})

test('punto de preparación: modo y voz se guardan, validan y vienen en el listado', async ({ page }) => {
  await as(page, 'admin', admin)
  const created = await body<{ station: { id: number; display_mode: string; voice_enabled: boolean } }>(await call(page, 'POST', '/api/restaurante/estaciones', { name: 'Cocina', warn_min: 1, critical_min: 2 }))
  cocina = created.station.id
  expect(created.station).toMatchObject({ display_mode: 'texto', voice_enabled: false }) // por defecto: como siempre
  expect((await call(page, 'PATCH', `/api/restaurante/estaciones/${cocina}`, { display_mode: 'gigante' })).status()).toBe(400)
  expect((await call(page, 'PATCH', `/api/restaurante/estaciones/${cocina}`, { display_mode: 'visual', voice_enabled: true })).status()).toBe(200)
  const list = await body<{ stations: Array<{ id: number; display_mode: string; voice_enabled: boolean }> }>(await call(page, 'GET', '/api/restaurante/estaciones'))
  expect(list.stations.find(s => s.id === cocina)).toMatchObject({ display_mode: 'visual', voice_enabled: true })
  expect((await call(page, 'PUT', '/api/restaurante/ruteo', { category_id: carta.categoryId, station_id: null, requires_preparation: true })).status()).toBe(200)
  expect((await call(page, 'POST', '/api/restaurante/areas', { name: 'Salón' })).status()).toBe(201)
})

test('el tablero lleva la foto del negocio y la categoría; rechaza fotos externas o de otro negocio; sin precios; caja entra y el mesonero no', async ({ page }) => {
  await newOrder(page, 'V1', 2)
  await as(page, 'cashier', cashier)
  const raw = await call(page, 'GET', '/api/restaurante/kds?station=todas')
  expect(raw.status()).toBe(200)
  const imageOf = async (): Promise<{ image: string | null; category_name: string | null }> => {
    const raw = await call(page, 'GET', '/api/restaurante/kds?station=todas')
    expect(raw.status()).toBe(200)
    const b = await body<{ tickets: Array<{ items: Array<{ product_name: string; image: string | null; category_name: string | null }> }> }>(raw)
    expect(JSON.stringify(b)).not.toMatch(/total|subtotal/i)
    return b.tickets.flatMap(t => t.items).find(i => i.product_name === 'ZZ Pasta carbonara') as { image: string | null; category_name: string | null }
  }
  expect(await imageOf()).toMatchObject({ image: PHOTO, category_name: 'ZZ Platos' }) // foto real del negocio
  const cases: Array<[string, string | null]> = [
    ['/uploads/zz-propia.webp', '/uploads/zz-propia.webp'],
    [`/storage/tenants/${A}/products/otra.webp`, `/storage/tenants/${A}/products/otra.webp`],
    [`/storage/tenants/${A + 1}/products/ajena.webp`, null], // ruta de otro negocio
    [`/storage/tenants/${A}0/products/ajena.webp`, null], // prefijo parecido (21 vs 217)
    [`/storage/tenants/${A}/../${A + 1}/products/x.webp`, null], // intento de salir de la carpeta
    ['http://externo.test/x.jpg', null],
    ['//externo.test/x.jpg', null],
    ['/otra/ruta.webp', null],
  ]
  for (const [images, expected] of cases) {
    sql(`UPDATE products SET images='${JSON.stringify([images])}' WHERE id=${carta.pasta}`)
    expect((await imageOf()).image, images).toBe(expected)
  }
  sql(`UPDATE products SET images='["${PHOTO}"]' WHERE id=${carta.pasta}`)
  await as(page, 'waiter', waiter)
  expect((await call(page, 'GET', '/api/restaurante/kds?station=todas')).status()).toBe(403)
  await as(page, 'kitchen', cook)
  expect((await call(page, 'GET', '/api/restaurante/kds?station=todas')).status()).toBe(200)
})

test('visual y voz: pantalla de activar, dice la comanda nueva una sola vez, Listo de un toque y Repetir', async ({ page, browser }) => {
  await page.addInitScript(FAKE_SPEECH)
  await serveStorage(page)
  await as(page, 'admin', admin)
  await page.goto('/kds')
  await page.getByRole('button', { name: 'Toca para activar el sonido y la voz' }).click()
  const v1 = page.getByRole('article', { name: 'Comanda V1' })
  await expect(v1).toBeVisible({ timeout: 15_000 })
  await expect(v1.getByText('×2')).toBeVisible()
  await expect(v1.getByText('Sin cebolla')).toBeVisible()
  await expect(v1.locator('img')).toHaveAttribute('src', PHOTO)
  await expect.poll(() => v1.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0) // la foto real carga

  // Llega una comanda nueva con la pantalla abierta: se dice completa y una sola vez.
  const other = await browser.newContext()
  await newOrder(await other.newPage(), 'V2', 3)
  await other.close()
  await expect.poll(async () => (await spokenNow(page)).filter(t => t.startsWith('Mesa V2')).length, { timeout: 15_000 }).toBe(1)
  expect(await spokenNow(page)).toContain('Mesa V2. Tres zz pasta carbonara sin cebolla.')
  await page.waitForTimeout(7_000)
  expect((await spokenNow(page)).filter(t => t.startsWith('Mesa V2'))).toHaveLength(1)

  // "Listo" de un solo toque: de nueva a lista sin pasar por "Empezar".
  await v1.getByRole('button', { name: 'Listo' }).click()
  await expect.poll(() => statusOf('V1'), { timeout: 10_000 }).toBe('ready')

  // Repetir vuelve a decir la comanda.
  await page.getByRole('article', { name: 'Comanda V2' }).getByRole('button', { name: 'Repetir' }).click()
  expect((await spokenNow(page)).filter(t => t.startsWith('Mesa V2'))).toHaveLength(2)
})

test('despacho: caja ve todas las comandas, marca Listo y Entregado, y la pantalla no habla', async ({ page }) => {
  await page.addInitScript(FAKE_SPEECH)
  await as(page, 'cashier', cashier)
  await page.goto('/kds')
  await expect(page.getByRole('heading', { name: 'Despacho' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Toca para activar el sonido y la voz' })).toHaveCount(0)
  const v1 = page.getByRole('article', { name: 'Comanda V1' })
  await expect(v1.getByRole('button', { name: 'Entregado' })).toBeVisible({ timeout: 15_000 })
  await v1.getByRole('button', { name: 'Entregado' }).click()
  await expect.poll(() => statusOf('V1'), { timeout: 10_000 }).toBe('served')
  await page.getByRole('article', { name: 'Comanda V2' }).getByRole('button', { name: 'Listo' }).click()
  await expect(page.getByRole('article', { name: 'Comanda V2' }).getByRole('button', { name: 'Entregado' })).toBeVisible({ timeout: 10_000 })
  expect(await spokenNow(page)).toEqual([])
})

test('sin voz en español en el equipo: avisa en pantalla y la cocina sigue funcionando', async ({ page }) => {
  await page.addInitScript(`
    window.SpeechSynthesisUtterance = function (t) { this.text = t };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speak: function () {}, getVoices: function () { return [{ lang: 'en-US', name: 'En' }] }, addEventListener: function () {}, removeEventListener: function () {} } });
  `)
  await as(page, 'admin', admin)
  await page.goto('/kds')
  await expect(page.getByText('Este equipo no tiene voz en español').first()).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Toca para activar el sonido y la voz' }).click()
  await expect(page.getByRole('article', { name: 'Comanda V2' })).toBeVisible({ timeout: 15_000 })
})

test('capturas: cocina visual, despacho y configuración en 375, 768, 1024 y 1280, sin desborde', async ({ page, browser }) => {
  await page.addInitScript(FAKE_SPEECH)
  await serveStorage(page)
  const other = await browser.newContext()
  await newOrder(await other.newPage(), 'V3', 2)
  await other.close()
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.w, height: vp.h })
    await as(page, 'admin', admin)
    await page.goto('/kds')
    await page.getByRole('button', { name: 'Toca para activar el sonido y la voz' }).click()
    await expect(page.getByRole('article', { name: 'Comanda V3' })).toBeVisible({ timeout: 15_000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: path.join(SHOTS, `kds-visual-${vp.w}.png`) })
    await page.goto('/kds?vista=despacho')
    await expect(page.getByRole('heading', { name: 'Despacho' })).toBeVisible({ timeout: 15_000 })
    await page.screenshot({ path: path.join(SHOTS, `despacho-${vp.w}.png`) })
    await page.goto('/configuracion?tab=restaurante&sec=puntos')
    await expect(page.getByText('Decir los pedidos nuevos en voz alta').first()).toBeVisible({ timeout: 20_000 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: path.join(SHOTS, `configuracion-${vp.w}.png`) })
  }
})

test('captura a 1024: una comanda con foto real y otra sin foto (inicial en círculo)', async ({ page, browser }) => {
  await page.addInitScript(FAKE_SPEECH)
  await serveStorage(page)
  sql(`UPDATE products SET images=NULL WHERE id=${carta.cerveza}`)
  const other = await browser.newContext()
  const p2 = await other.newPage()
  await newOrder(p2, 'V4', 2, carta.pasta)
  await newOrder(p2, 'V5', 1, carta.cerveza)
  await other.close()
  await page.setViewportSize({ width: 1024, height: 768 })
  await as(page, 'admin', admin)
  await page.goto('/kds')
  await page.getByRole('button', { name: 'Toca para activar el sonido y la voz' }).click()
  const conFoto = page.getByRole('article', { name: 'Comanda V4' })
  const sinFoto = page.getByRole('article', { name: 'Comanda V5' })
  await expect(conFoto).toBeVisible({ timeout: 15_000 })
  await expect(sinFoto).toBeVisible()
  await expect.poll(() => conFoto.locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
  await expect(sinFoto.locator('img')).toHaveCount(0)
  await expect(sinFoto.getByText('Z', { exact: true })).toBeVisible() // inicial de "ZZ Cerveza Polar"
  await conFoto.screenshot({ path: path.join(SHOTS, 'comanda-foto-real-1024.png') })
  await sinFoto.screenshot({ path: path.join(SHOTS, 'comanda-sin-foto-1024.png') })
  await page.screenshot({ path: path.join(SHOTS, 'kds-foto-y-sin-foto-1024.png') })
})
