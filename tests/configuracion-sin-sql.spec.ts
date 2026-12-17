import { test, expect, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { PLATOS, limpiarCarta, sembrarCarta } from './carta-helpers'

/**
 * Regla de Carlos (2026-12-15): ningún ajuste del negocio solo por SQL. `pedido_vence_horas` ya tiene su control en
 * Configuración › Cobro y precios; `garmin_guide` en Configuración › Tema. Negocio ZZ propio (zz-config-sin-sql); nada toca 33, 55 ni 87.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3101'
const SLUG = 'zz-config-sin-sql'
const PLATO = PLATOS.find(p => !p.tamanos)!

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let bid = 0
let adminId = 0
const q = (s: string): string => s.replace(/'/g, "''")
const productoId = (): number => Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${q(PLATO.nombre)}'`))
const ip = (): string => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(1 + Math.random() * 250)}`
const estado = (id: number): string => sql(`SELECT status FROM orders WHERE id=${id}`)
const envejecer = (id: number, horas: number): void => { sql(`UPDATE orders SET created_at = UTC_TIMESTAMP(3) - INTERVAL ${horas} HOUR WHERE id=${id}`) }
const ajuste = (ruta: string): string => sql(`SELECT JSON_EXTRACT(settings,'$.${ruta}') FROM businesses WHERE id=${bid}`)

function limpiar(): void {
  const id = sql(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`)
  if (!id) return
  sql(`DELETE FROM activity_logs WHERE business_id=${id}`)
  sql(`DELETE FROM catalog_events WHERE business_id=${id}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${id}`)
  sql(`DELETE FROM orders WHERE business_id=${id}`)
  limpiarCarta(SLUG)
}

async function sesion(page: Page, role: 'admin' | 'cashier'): Promise<void> {
  const token = await new SignJWT({ userId: adminId, businessId: bid, role, name: 'ZZ Config' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().clearCookies()
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
}

async function pedir(page: Page): Promise<number> {
  const res = await page.request.post(`/api/catalog/${SLUG}/order`, {
    headers: { 'x-real-ip': ip() },
    data: { items: [{ product_id: productoId(), qty: 1 }], customer_name: 'Pedro Gomez', customer_phone: `0414${Math.floor(1e6 + Math.random() * 9e6)}`, customer_reference: 'Para llevar', payment_method: 'Pago móvil', customer_cedula: `V${Math.floor(1e6 + Math.random() * 9e6)}` },
  })
  expect(res.status(), await res.text()).toBe(201)
  return (await res.json() as { order_id: number }).order_id
}

async function abrirCobroPrecios(page: Page): Promise<void> {
  await page.goto('/configuracion')
  await page.locator('[data-tab="precios"]').first().click()
  await expect(page.getByTestId('cp-pedido-vence-horas')).toBeVisible({ timeout: 30_000 })
}

async function guardarHoras(page: Page, horas: string): Promise<void> {
  await page.getByTestId('cp-pedido-vence-horas').fill(horas)
  const guardado = page.waitForResponse(r => r.url().includes('/api/config/cobro-precios') && r.request().method() === 'PATCH')
  await page.getByTestId('config-barra-guardar').getByRole('button', { name: 'Guardar cambios' }).click()
  expect((await guardado).status()).toBe(200)
}

test.beforeAll(() => {
  limpiar()
  bid = sembrarCarta({ slug: SLUG })
  adminId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' LIMIT 1`))
  // Claves ajenas que el PATCH no debe tocar.
  sql(`UPDATE businesses SET settings=JSON_OBJECT('cobro_precios', JSON_OBJECT('collect_in','both'), 'search_synonyms', JSON_ARRAY(JSON_ARRAY('bici','bicicleta')), 'pos_modo_cuentas', true) WHERE id=${bid}`)
})
test.afterAll(() => { limpiar() })

test('1 · desde la UI: 2 h → GET lo devuelve y un pedido de hace 3 h vence; 0 → no vence', async ({ page }) => {
  await sesion(page, 'admin')
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCobroPrecios(page)
  await expect(page.getByTestId('cp-pedido-vence-horas')).toHaveValue('24')

  await guardarHoras(page, '2')
  const get = await page.request.get('/api/config/cobro-precios')
  expect((await get.json() as { config: { pedido_vence_horas: number } }).config.pedido_vence_horas).toBe(2)
  expect(ajuste('pedido_vence_horas')).toBe('2')
  expect(sql(`SELECT JSON_EXTRACT(new_values,'$.pedido_vence_horas') FROM activity_logs WHERE business_id=${bid} AND action='cobro_precios_updated' ORDER BY id DESC LIMIT 1`)).toBe('2')

  const p = await pedir(page)
  envejecer(p, 3)
  expect((await page.request.get('/api/orders?limit=50')).status()).toBe(200)
  expect(estado(p)).toBe('cancelled')

  await page.reload()
  await page.locator('[data-tab="precios"]').first().click()
  await expect(page.getByTestId('cp-pedido-vence-horas')).toHaveValue('2')
  await guardarHoras(page, '0')
  expect(ajuste('pedido_vence_horas')).toBe('0')
  const eterno = await pedir(page)
  envejecer(eterno, 500)
  await page.request.get('/api/orders?limit=50')
  expect(estado(eterno)).toBe('received')
})

test('2 · sin admin → 403; fuera de rango → 400 con issues; texto inválido deshabilita Guardar', async ({ page }) => {
  await sesion(page, 'cashier')
  expect((await page.request.patch('/api/config/cobro-precios', { data: { pedido_vence_horas: 5 } })).status()).toBe(403)

  await sesion(page, 'admin')
  for (const malo of [-1, 721, 2.5]) {
    const r = await page.request.patch('/api/config/cobro-precios', { data: { pedido_vence_horas: malo } })
    expect(r.status()).toBe(400)
    expect(Array.isArray((await r.json() as { issues?: unknown[] }).issues)).toBe(true)
  }
  expect(ajuste('pedido_vence_horas')).toBe('0')

  await abrirCobroPrecios(page)
  await page.getByTestId('cp-pedido-vence-horas').fill('900')
  await expect(page.getByTestId('config-barra-guardar').getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
})

test('3 · el PATCH fusiona: no borra cobro_precios, search_synonyms ni pos_modo_cuentas', async ({ page }) => {
  await sesion(page, 'admin')
  const r = await page.request.patch('/api/config/cobro-precios', { data: { pedido_vence_horas: 48 } })
  expect(r.status()).toBe(200)
  expect(ajuste('pedido_vence_horas')).toBe('48')
  expect(ajuste('cobro_precios.collect_in')).toBe('"both"')
  expect(ajuste('search_synonyms')).toBe('[["bici", "bicicleta"]]')
  expect(ajuste('pos_modo_cuentas')).toBe('true')
  // No vive dentro de cobro_precios.
  expect(ajuste('cobro_precios.pedido_vence_horas')).toBe('NULL')
})

test('4 · guía Garmin: se activa y desactiva por /api/config/catalog sin tocar otras claves; cajero 403', async ({ page }) => {
  await sesion(page, 'admin')
  const on = await page.request.patch('/api/config/catalog', { data: { garmin_guide: true } })
  expect(on.status()).toBe(200)
  expect(ajuste('garmin_guide')).toBe('true')
  expect((await (await page.request.get('/api/config/catalog')).json() as { catalog: { garmin_guide: boolean } }).catalog.garmin_guide).toBe(true)
  expect((await page.request.patch('/api/config/catalog', { data: { garmin_guide: false } })).status()).toBe(200)
  expect(ajuste('garmin_guide')).toBe('false')
  expect(ajuste('pedido_vence_horas')).toBe('48')
  expect((await page.request.patch('/api/config/catalog', { data: { garmin_guide: 'si' } })).status()).toBe(400)

  await sesion(page, 'cashier')
  expect((await page.request.patch('/api/config/catalog', { data: { garmin_guide: true } })).status()).toBe(403)
})

test('5 · capturas de la sección 1440 y 390', async ({ page }) => {
  await sesion(page, 'admin')
  for (const [w, h] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h })
    await abrirCobroPrecios(page)
    const campo = page.getByTestId('cp-pedido-vence-horas')
    await campo.scrollIntoViewIfNeeded()
    const card = page.locator('section', { has: campo })
    await card.screenshot({ path: `test-results/config-sin-sql-vence-${w}.png` })
    const sinScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(sinScroll).toBe(true)
  }
})
