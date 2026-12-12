import { test, expect } from '@playwright/test'
import { sql } from './alta-helpers'

/**
 * Búsqueda inteligente (parte B, interfaz) + aviso de cookies + textos legales. SOLO contra base temporal (TEST_DB=..._tmp):
 * negocio de pruebas 217 (zzb-pruebas) en plantilla premium; siembra y borra solo "ZZB B %".
 */
const BASE = process.env.E2E_BASE_URL ?? ''
const BIZ = 217
const HOME = '/catalogo-premium/zzb-pruebas'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let plantilla = ''
const limpiar = (): void => { sql(`DELETE FROM products WHERE business_id=${BIZ} AND name LIKE 'ZZB B %'`) }

test.beforeAll(() => {
  if (!BASE || !process.env.TEST_DB?.endsWith('_tmp')) throw new Error('catalogo-busqueda-b.spec: requiere E2E_BASE_URL y TEST_DB=..._tmp')
  limpiar()
  plantilla = sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)
  sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${BIZ}`)
  sql(`INSERT INTO products (business_id, name, price_per_unit_usd, sale_mode, has_variants, show_in_catalog, catalog_visibility, updated_at)
       VALUES (${BIZ}, 'ZZB B Zapatos Trail', 50, 'service', 0, 1, 'visible', NOW(3)), (${BIZ}, 'ZZB B Zapatillas Ruta', 60, 'service', 0, 1, 'visible', NOW(3))`)
})

test.afterAll(() => {
  limpiar()
  sql(`UPDATE businesses SET catalog_template='${plantilla}' WHERE id=${BIZ}`)
})

test('1280: "sapatos" muestra la corrección y "Buscar exactamente" la quita', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await page.getByTestId('catalog-search-desktop').locator('input').fill('sapatos')
  const aviso = page.getByTestId('search-corrected')
  await expect(aviso).toContainText('zapatos')
  await expect(page.getByText('ZZB B Zapatos Trail').first()).toBeVisible()
  await aviso.getByRole('button', { name: /Buscar exactamente/ }).click()
  await expect(aviso).toHaveCount(0)
})

test('1280: "gomas" encuentra zapatillas en el filtro instantáneo (sinónimos de base)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await page.route('**/api/catalog/**/search**', r => r.abort()) // sin servidor: solo el filtro del cliente
  await page.getByTestId('catalog-search-desktop').locator('input').fill('gomas')
  await expect(page.getByText('ZZB B Zapatillas Ruta').first()).toBeVisible()
})

test('375: búsqueda imposible nunca queda vacía: sugerencias, categorías y WhatsApp', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await page.getByTestId('catalog-search-fab').click()
  await page.getByTestId('catalog-search-overlay').locator('input').fill('qxzwvk')
  await page.waitForTimeout(600)
  await page.getByTestId('catalog-search-overlay').getByRole('button', { name: 'Cerrar búsqueda' }).click()
  const vacio = page.getByTestId('catalog-no-results')
  await expect(vacio).toContainText('No encontramos')
  await expect(page.getByTestId('search-suggested')).toContainText('Quizás te interese')
  await expect(vacio.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', /qxzwvk/)
})

test('375: recientes aparecen con la casilla vacía y "Borrar" los quita', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await page.getByTestId('catalog-search-fab').click()
  const capa = page.getByTestId('catalog-search-overlay')
  await capa.locator('input').fill('zapatos')
  await page.waitForTimeout(400)
  await capa.getByRole('button', { name: 'Cerrar búsqueda' }).click()
  await page.getByTestId('catalog-search-fab').click()
  await capa.locator('input').fill('')
  await expect(capa.getByRole('list', { name: 'Búsquedas recientes' })).toContainText('zapatos')
  await capa.getByTestId('search-clear-recent').click()
  await expect(capa.getByRole('list', { name: 'Búsquedas recientes' })).toHaveCount(0)
})

test('375: aviso de cookies sale una vez y la barra inferior dice Info', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(HOME, { waitUntil: 'networkidle' })
  await expect(page.getByTestId('cookie-notice')).toBeVisible()
  await expect(page.locator('nav[class*="mobileTabBar"]').getByText('Info')).toBeVisible()
  await expect(page.locator('nav[class*="mobileTabBar"]').getByText('Cuenta')).toHaveCount(0)
  await page.getByRole('button', { name: 'Entendido' }).click()
  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.getByTestId('cookie-notice')).toHaveCount(0)
})

test('legal: Términos con propiedad intelectual y Privacidad con Cookies', async ({ page }) => {
  await page.goto(`${HOME}/terminos`)
  await expect(page.getByRole('heading', { name: 'Propiedad intelectual y marcas' })).toBeVisible()
  await page.goto(`${HOME}/privacidad`)
  await expect(page.locator('#cookies')).toContainText('cookies propias')
})
