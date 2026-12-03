import { test, expect } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, BUSINESS_ID, SLUG, apiAs, cleanupTestProducts, setCatalogTemplate } from './d-tenant'

/**
 * P0 precios del catálogo público (tenant propio 267). Datos que reproducen los de OnBike: venta 492, mayorista 400 y
 * precio_divisa 400. El servidor cobra siempre 492 (price_usd de la API) y NUNCA se pinta tachado ("~~$492~~ $400").
 * Catálogo normal: solo el precio de venta. Catálogo premium: desde el commit 873665e el precio Divisa es el principal
 * ($400.00) y el de venta ($492.00) va como precio Cashea, ambos sin tachar.
 */
const NAME = 'ZZ Precio Kask Elemento'
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })
let pid = 0

let restoreTemplate: () => void = () => undefined

test.beforeAll(async () => {
  cleanupTestProducts('Precio')
  restoreTemplate = setCatalogTemplate('premium') // sin plantilla premium /catalogo-premium/<slug> responde 404
  const api = await apiAs()
  const r = await api.post('/api/products', {
    data: {
      name: NAME, cost_per_unit_usd: 100, price_per_unit_usd: 492, wholesale_price_usd: 400, stock_quantity: 5,
      show_in_catalog: true, catalog_visibility: 'visible', is_available: true,
    },
  })
  expect(r.status()).toBe(201)
  pid = (await r.json()).product.id as number
  sql(`UPDATE products SET precio_divisa = 400 WHERE id = ${pid} AND business_id = ${BUSINESS_ID}`)
  await api.dispose()
})

test.afterAll(() => { cleanupTestProducts('Precio'); restoreTemplate() })

test('API pública: price_usd es el precio de venta (492), no el mayorista ni el de divisa', async () => {
  const api = await apiAs(null)
  const j = await (await api.get(`/api/catalog/${SLUG}`)).json()
  const p = (j.products as Array<{ id: number; price_usd: number }>).find(x => x.id === pid)
  expect(p?.price_usd).toBe(492)
  await api.dispose()
})

test('catálogo premium, listado: Divisa $400 como principal y $492 de venta, sin tachado', async ({ page }) => {
  await page.goto(`/catalogo-premium/${SLUG}/productos?buscar=${encodeURIComponent('ZZ Precio')}`)
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[class*="priceUsdOld"], [class*="compactPriceOld"]')).toHaveCount(0)
  const body = await page.locator('body').innerText()
  expect(body).toContain('$400.00') // Divisa, precio principal desde 873665e
  expect(body).toContain('$492.00') // precio de venta (Cashea), nunca el mayorista como único precio
})

test('catálogo premium, ficha: Divisa $400 como principal y $492 de venta, sin tachado', async ({ page }) => {
  await page.goto(`/catalogo-premium/${SLUG}/p/${pid}`)
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('[class*="priceUsdOld"]')).toHaveCount(0)
  const body = await page.locator('body').innerText()
  expect(body).toContain('400')
  expect(body).toContain('492')
})

test('catálogo normal, listado y ficha: $492 sin tachado y sin $400', async ({ page }) => {
  await page.goto(`/catalogo/${SLUG}/productos`)
  const box = page.locator('input[type=search]').first()
  await box.waitFor({ state: 'visible', timeout: 60_000 })
  await box.fill('ZZ Precio')
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 30_000 })
  let body = await page.locator('body').innerText()
  expect(body).toContain('492')
  expect(body).not.toMatch(/\$\s?400/)
  await page.goto(`/catalogo/${SLUG}/p/${pid}`)
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible({ timeout: 60_000 })
  body = await page.locator('body').innerText()
  expect(body).toContain('492')
  expect(body).not.toMatch(/\$\s?400/)
})
