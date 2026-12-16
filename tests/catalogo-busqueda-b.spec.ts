import { test, expect } from '@playwright/test'
import path from 'path'
import fs from 'fs'
import { sql } from './alta-helpers'
import { zzbId } from './helpers/own-business-carta'

/**
 * Búsqueda inteligente (parte B, interfaz) + aviso de cookies + textos legales. SOLO contra base temporal (TEST_DB=..._tmp):
 * negocio de pruebas 217 (zzb-pruebas) en plantilla premium; siembra y borra solo "ZZB B %".
 */
const BASE = process.env.E2E_BASE_URL ?? ''
const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
const HOME = '/catalogo-premium/zzb-pruebas'
const OUT = path.join(__dirname, '..', '.doc', 'capturas', 'busqueda-b-sin-resultados')
const MOVIL = { width: 390, height: 844 }

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let plantilla = ''
const limpiar = (): void => {
  sql(`DELETE FROM products WHERE business_id=${BIZ} AND name LIKE 'ZZB B %'`)
  sql(`DELETE FROM categories WHERE business_id=${BIZ} AND name='ZZB B Calzado'`)
}

test.beforeAll(() => {
  if (!BASE || !process.env.TEST_DB?.endsWith('_tmp')) throw new Error('catalogo-busqueda-b.spec: requiere E2E_BASE_URL y TEST_DB=..._tmp')
  limpiar()
  plantilla = sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)
  sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${BIZ}`)
  fs.mkdirSync(OUT, { recursive: true })
  sql(`INSERT INTO categories (business_id, name) VALUES (${BIZ}, 'ZZB B Calzado')`)
  const cat = sql(`SELECT id FROM categories WHERE business_id=${BIZ} AND name='ZZB B Calzado'`)
  const img = '["/assets/front_movil_asset.png"]'
  const fila = (nombre: string, precio: number, destacado: number, vis: string, sub: string): string =>
    `(${BIZ}, ${cat}, '${nombre}', ${precio}, 'service', 0, 1, '${vis}', ${destacado}, '${sub}', '${img}', NOW(3))`
  sql(`INSERT INTO products (business_id, category_id, name, price_per_unit_usd, sale_mode, has_variants, show_in_catalog, catalog_visibility, is_featured, subcategory, images, updated_at)
       VALUES ${fila('ZZB B Zapatos Trail', 50, 1, 'visible', 'Trail')}, ${fila('ZZB B Zapatillas Ruta', 60, 0, 'visible', 'Ruta')}, ${fila('ZZB B Reloj Consulta', 0, 1, 'on_request', 'Relojes')}`)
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

test('390: búsqueda imposible: tarjeta-mensaje, Categorías, Parecidos y WhatsApp, en overlay y grilla', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('activopos:cookies-ok:zzb-pruebas', '1'))
  await page.setViewportSize(MOVIL)
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await page.getByTestId('catalog-search-fab').click()
  const capa = page.getByTestId('catalog-search-overlay')
  await capa.locator('input').fill('botas de lluvia')
  await expect(capa.getByTestId('catalog-no-results')).toContainText('No tenemos «botas de lluvia».')
  await expect(capa.getByTestId('catalog-no-results')).toContainText('Mira estas opciones:')
  await expect(capa.getByRole('region', { name: 'Categorías' })).toContainText('ZZB B Calzado')
  await expect(capa.getByRole('region', { name: 'Categorías' })).toContainText('3 productos')
  await expect(capa.getByRole('region', { name: 'Parecidos' })).toBeVisible()
  await expect(capa.getByRole('link', { name: /Pregúntanos por WhatsApp/ })).toHaveAttribute('href', /botas%20de%20lluvia/)
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, 'overlay-botas-390.png') })
  await capa.getByRole('button', { name: 'Cerrar búsqueda' }).click()
  const grilla = page.getByTestId('catalog-no-results').filter({ visible: true })
  await expect(grilla).toContainText('No tenemos «botas de lluvia».')
  await expect(grilla.getByRole('region', { name: 'Parecidos' })).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, 'grilla-botas-390.png') })
})

test('390: "sapatos" (corregido): "Mostrando resultados para zapatos" en overlay y grilla', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('activopos:cookies-ok:zzb-pruebas', '1'))
  await page.setViewportSize(MOVIL)
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await page.getByTestId('catalog-search-fab').click()
  const capa = page.getByTestId('catalog-search-overlay')
  await capa.locator('input').fill('sapatos')
  await expect(capa.getByTestId('search-corrected')).toContainText('Mostrando resultados para zapatos')
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, 'overlay-sapatos-390.png') })
  await capa.getByRole('button', { name: 'Cerrar búsqueda' }).click()
  const aviso = page.getByTestId('search-corrected').filter({ visible: true })
  await expect(aviso).toContainText('Buscar exactamente «sapatos»')
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, 'grilla-sapatos-390.png') })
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
