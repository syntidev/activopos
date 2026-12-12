import { test, expect, type Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { sql } from './alta-helpers'

/**
 * Lote 1 de conversión (catálogo premium): carrito con doble precio, pedido honesto, eventos de Pulso, botón flotante y ficha.
 * SOLO contra base temporal (TEST_DB=..._tmp) con el negocio de pruebas zzb-pruebas en plantilla premium.
 * Producto 1 = Garmin (divisa $500 / Full $620); producto 2 = Oakley con variantes (valor "PRIZM 24K", sku "80010452").
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3110'
const HOME = '/catalogo-premium/zzb-pruebas'
const OUT = path.join(__dirname, '..', '.doc', 'capturas', 'conversion-lote1')
const MOVIL = { width: 390, height: 844 }

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] }, viewport: MOVIL, locale: 'es-VE' })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

const rect = (page: Page, sel: string) => page.locator(sel).first().evaluate(el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right } })
const cruza = (a: { x: number; y: number; r: number; b: number }, b: { x: number; y: number; r: number; b: number }): boolean => a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y

test.beforeAll(() => {
  if (!process.env.TEST_DB?.endsWith('_tmp')) throw new Error('Este spec solo corre contra una base temporal (TEST_DB=..._tmp)')
  fs.mkdirSync(OUT, { recursive: true })
  sql("UPDATE businesses SET settings=JSON_REMOVE(settings,'$.ficha_confianza') WHERE catalog_slug='zzb-pruebas'")
  sql("DELETE FROM catalog_events")
})

test('ficha 390×844: nombre, precios y Agregar sin scroll; la barra fija aparece al bajar', async ({ page }) => {
  await page.goto(`${HOME}/p/1`, { waitUntil: 'networkidle' })
  const agregar = await rect(page, '[data-testid="ficha-agregar"]')
  const tabbar = await rect(page, 'nav[class*="mobileTabBar"]')
  expect(agregar.b, 'Agregar entra sobre la barra inferior').toBeLessThanOrEqual(tabbar.y)
  const galeria = await rect(page, '[class*="galleryMain"]')
  expect(galeria.h).toBeLessThanOrEqual(MOVIL.height * 0.5)
  await expect(page.getByText('$500.00').first()).toBeInViewport()
  await expect(page.getByText('$620.00').first()).toBeInViewport()
  await expect(page.getByTestId('ficha-barra-fija')).toHaveCount(0)
  await page.screenshot({ path: path.join(OUT, 'despues-ficha-390.png') })

  await page.evaluate(() => window.scrollTo(0, 800))
  await expect(page.getByTestId('ficha-barra-fija')).toBeVisible()
  await expect(page.getByTestId('ficha-barra-fija')).toContainText('$500.00')
  await page.screenshot({ path: path.join(OUT, 'despues-ficha-barra-fija-390.png') })
  const barra = await rect(page, '[data-testid="ficha-barra-fija"]')
  expect(barra.b).toBeLessThanOrEqual((await rect(page, 'nav[class*="mobileTabBar"]')).y)
  await page.getByTestId('ficha-barra-fija').getByRole('button', { name: 'Agregar' }).click()
  await expect(page.getByRole('dialog', { name: 'Mi Pedido' })).toBeVisible()
})

test('ficha 1280: se mantiene en dos columnas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${HOME}/p/1`, { waitUntil: 'networkidle' })
  const g = await rect(page, '[class*="gallery"]'); const i = await rect(page, '[class*="info"]')
  expect(i.x).toBeGreaterThan(g.r - 1)
  await expect(page.getByTestId('ficha-barra-fija')).toHaveCount(0)
  await page.screenshot({ path: path.join(OUT, 'despues-ficha-1280.png') })
})

test('variante sin código interno visible (el dato guardado no se toca)', async ({ page }) => {
  await page.goto(`${HOME}/p/2`, { waitUntil: 'networkidle' })
  const chip = page.getByRole('button', { name: /PRIZM 24K/ })
  await expect(chip).toBeVisible()
  await expect(chip).toHaveText('PRIZM 24K')
  await expect(page.locator('main, body')).not.toContainText('80010452')
  expect(sql("SELECT sku FROM product_variants WHERE product_id=2 AND valor='PRIZM 24K'")).toBe('80010452')
  await page.screenshot({ path: path.join(OUT, 'despues-variantes-390.png'), fullPage: true })
})

test('bloque de confianza: vacío no se muestra; con textos del negocio sí', async ({ page }) => {
  await page.goto(`${HOME}/p/1`, { waitUntil: 'networkidle' })
  await expect(page.getByTestId('ficha-confianza')).toHaveCount(0)
  sql(`UPDATE businesses SET settings=JSON_SET(settings,'$.ficha_confianza',JSON_ARRAY('Retiro en tienda de prueba','Producto original de prueba')) WHERE catalog_slug='zzb-pruebas'`)
  await page.waitForTimeout(500)
  await page.goto(`${HOME}/p/1`, { waitUntil: 'networkidle' })
  await expect(page.getByTestId('ficha-confianza')).toContainText('Retiro en tienda de prueba')
  await page.screenshot({ path: path.join(OUT, 'despues-ficha-confianza-390.png') })
  sql("UPDATE businesses SET settings=JSON_REMOVE(settings,'$.ficha_confianza') WHERE catalog_slug='zzb-pruebas'")
})

test('carrito: ambos precios; pedido honesto; total en pantalla = total guardado; eventos checkout_*', async ({ page }) => {
  const eventos: string[] = []
  page.on('request', r => { if (r.url().includes('/api/public/events') && r.method() === 'POST') eventos.push(r.postData() ?? '') })
  await page.goto(`${HOME}/p/1`, { waitUntil: 'networkidle' })
  await page.getByTestId('ficha-agregar').click()
  const drawer = page.getByRole('dialog', { name: 'Mi Pedido' })
  await expect(drawer).toBeVisible()
  await expect(drawer).not.toContainText('Shopping Bag')
  await expect(drawer.getByTestId('cart-line-prices')).toHaveText('$500.00 en divisas · $620.00 en Bs o Cashea')
  await expect(drawer.getByTestId('cart-total-divisa')).toContainText('$500.00')
  await expect(drawer.getByTestId('cart-total-full')).toContainText('$620.00')
  await page.screenshot({ path: path.join(OUT, 'despues-carrito-390.png') })

  await page.getByRole('button', { name: 'Continuar con el pedido' }).click()
  await expect(page.getByRole('button', { name: /Finalizar por WhatsApp/ })).toHaveCount(0)
  // Paso 1: botón deshabilitado hasta que lo obligatorio es válido; atributos de autocompletado.
  const next1 = page.getByTestId('checkout-next-1')
  await expect(page.getByTestId('checkout-name')).toHaveAttribute('autocomplete', 'name')
  await expect(page.getByTestId('checkout-phone')).toHaveAttribute('autocomplete', 'tel')
  await expect(page.getByTestId('checkout-phone')).toHaveAttribute('inputmode', 'tel')
  await page.getByTestId('checkout-name').fill('ZZB Prueba')
  await page.getByTestId('checkout-phone').fill('0414')
  await page.getByTestId('checkout-phone').blur()
  await expect(next1).toBeDisabled()
  await expect(page.getByText(/10 u 11 dígitos/)).toBeVisible()
  await page.getByTestId('checkout-phone').fill('04141234567')
  await expect(next1).toBeEnabled()
  await page.screenshot({ path: path.join(OUT, 'despues-pedido-paso1-390.png') })
  await next1.click()
  await page.getByTestId('checkout-next-2').click()

  // Paso 3: Divisa → total divisa; Bs → total Full (el que guarda el servidor).
  await page.getByTestId('pay-kind-divisa').click()
  await expect(page.getByTestId('checkout-total-label')).toHaveText('Total en divisas')
  await expect(page.getByTestId('checkout-confirm-note')).toContainText('abrimos WhatsApp con el resumen')
  const totalDivisaPantalla = await page.locator('[data-testid="checkout-total-label"] + span').innerText()
  expect(totalDivisaPantalla).toContain('$500.00')
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(OUT, 'despues-pedido-paso3-divisa-390.png') })
  await page.getByTestId('pay-kind-bs').click()
  await expect(page.getByTestId('checkout-total-label')).toHaveText('Total en Bs')
  const totalBsPantalla = await page.locator('[data-testid="checkout-total-label"] + span').innerText()
  expect(totalBsPantalla).toContain('$620.00')
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(OUT, 'despues-pedido-paso3-bs-390.png') })

  await page.route('https://wa.me/**', r => r.fulfill({ status: 200, body: 'ok' }))
  await page.context().route('https://wa.me/**', r => r.fulfill({ status: 200, body: 'ok' }))
  await page.getByTestId('checkout-submit').click()
  await expect.poll(() => sql("SELECT total_usd FROM orders WHERE client_name='ZZB Prueba' ORDER BY id DESC LIMIT 1"), { timeout: 20_000 }).toBe('620.00')
  // Lo que mostró la pantalla para Bs/Cashea ($620.00) es exactamente lo guardado.
  expect(Number(totalBsPantalla.match(/\$([\d.,]+)/)![1].replace(/,/g, ''))).toBe(Number(sql("SELECT total_usd FROM orders WHERE client_name='ZZB Prueba' ORDER BY id DESC LIMIT 1")))

  // Pulso: un evento por paso y checkout_error con el nombre del campo (sin su valor).
  await expect.poll(() => sql("SELECT GROUP_CONCAT(DISTINCT type ORDER BY type) FROM catalog_events"), { timeout: 20_000 }).toContain('checkout_pago')
  const tipos = sql("SELECT GROUP_CONCAT(DISTINCT type ORDER BY type) FROM catalog_events").split(',')
  for (const t of ['checkout_contacto', 'checkout_entrega', 'checkout_pago', 'checkout_error']) expect(tipos).toContain(t)
  expect(sql("SELECT query FROM catalog_events WHERE type='checkout_error' LIMIT 1")).toBe('customer_phone')
  expect(eventos.length).toBeGreaterThan(0)
})

test('API: pedido en divisa guarda el precio Full; checkout_error rechaza texto libre', async ({ request }) => {
  const res = await request.post('/api/catalog/zzb-pruebas/order', {
    data: { items: [{ product_id: 1, qty: 1 }], customer_name: 'ZZB Divisa', customer_phone: '04141234568', customer_reference: 'Prueba', payment_method: 'Zelle', payment_kind: 'divisa', delivery_type: 'pickup' },
  })
  expect(res.status()).toBe(201)
  // Hoy el servidor guarda SIEMPRE el precio Full; el precio en divisas lo aplica el negocio al cobrar. Pendiente de decisión (ver reporte).
  expect(sql("SELECT total_usd FROM orders WHERE client_name='ZZB Divisa' ORDER BY id DESC LIMIT 1")).toBe('620.00')

  const sid = '7d6f6c0e-6e0a-4c2a-9a2a-0d3a6f6c0e11'
  const ev = (query: string) => request.post('/api/public/events', { data: { slug: 'zzb-pruebas', session_id: sid, events: [{ type: 'checkout_error', path: '/catalogo-premium/zzb-pruebas/p/1', query }] } })
  expect((await ev('Juan Perez 04141234567')).status()).toBe(400)
  expect((await ev('customer_phone')).status()).toBeLessThan(300)
})

test('botón flotante: compacto, no tapa tarjetas, se esconde con el pie; crédito visible y centrado', async ({ page }) => {
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /Agregar .* al carrito/ }).first().click()
  const fab = page.getByRole('link', { name: 'Contactar por WhatsApp' })
  await expect(fab).toBeVisible()
  await expect(fab.locator('span')).toBeHidden()
  const f = await rect(page, 'a[aria-label="Contactar por WhatsApp"]')
  expect(f.w).toBeLessThanOrEqual(56)
  const tabbar = await rect(page, 'nav[class*="mobileTabBar"]')
  expect(cruza(f, tabbar)).toBe(false)
  await page.screenshot({ path: path.join(OUT, 'despues-listado-390.png') })

  // Con el carrito abierto el botón desaparece.
  await page.getByRole('button', { name: /carrito|Carrito/ }).first().click()
  await expect(fab).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Al llegar al pie: el botón se esconde y el crédito se ve completo, centrado y sobre la barra inferior.
  for (let i = 0; i < 40 && !(await page.getByTestId('platform-credit').isVisible().then(v => v && page.getByTestId('platform-credit').evaluate(el => el.getBoundingClientRect().top < innerHeight))); i++) {
    await page.mouse.wheel(0, 900); await page.waitForTimeout(150)
  }
  await page.waitForTimeout(400)
  await expect(page.getByTestId('platform-credit')).toBeInViewport()
  await expect(fab).toHaveCount(0)
  const c = await rect(page, '[data-testid="platform-credit"]')
  const t2 = await rect(page, 'nav[class*="mobileTabBar"]')
  expect(c.b, 'crédito no queda detrás de la barra').toBeLessThanOrEqual(t2.y)
  expect(Math.abs((c.x + c.w / 2) - MOVIL.width / 2)).toBeLessThanOrEqual(12)
  await page.screenshot({ path: path.join(OUT, 'despues-pie-credito-390.png') })
})
