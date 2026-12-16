import { test, expect } from '@playwright/test'
import { sql } from './alta-helpers'
import { zzbId } from './helpers/own-business-carta'

/**
 * Hotfix: en escritorio el overlay de búsqueda (montado pero oculto) devolvía su texto vacío y borraba lo tecleado en la barra.
 * Tenant 217 en plantilla premium (se restaura); siembra y borra solo "ZZB H %".
 */
const BASE = process.env.E2E_BASE_URL ?? ''
if (!BASE) throw new Error('catalogo-buscador-overlay.spec: falta E2E_BASE_URL (servidor de ESTA carpeta).')
const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
const HOME = '/catalogo-premium/zzb-pruebas'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let plantilla = ''
const limpiar = (): void => { sql(`DELETE FROM products WHERE business_id=${BIZ} AND name LIKE 'ZZB H %'`) }

test.beforeAll(() => {
  limpiar()
  plantilla = sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)
  sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${BIZ}`)
  sql(`INSERT INTO products (business_id, name, price_per_unit_usd, sale_mode, has_variants, show_in_catalog, catalog_visibility, updated_at)
       VALUES (${BIZ}, 'ZZB H Cloud Uno', 50, 'service', 0, 1, 'visible', NOW(3)), (${BIZ}, 'ZZB H Cloud Dos', 60, 'service', 0, 1, 'visible', NOW(3))`)
})

test.afterAll(() => {
  limpiar()
  sql(`UPDATE businesses SET catalog_template='${plantilla}' WHERE id=${BIZ}`)
})

test('1280 portada: lupa del encabezado y teclear lento conserva "cloud" y hay resultados', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(HOME)
  await page.waitForLoadState('networkidle')
  await page.locator('header').getByRole('button', { name: /buscar/i }).filter({ visible: true }).first().click()
  const input = page.getByRole('searchbox', { name: 'Buscar productos' }).filter({ visible: true }).first()
  await input.pressSequentially('cloud', { delay: 300 })
  await page.waitForTimeout(800) // más que el debounce: si algo lo borra, ya lo hizo
  await expect(input).toHaveValue('cloud')
  await expect(page.getByText('ZZB H Cloud Uno').filter({ visible: true }).first()).toBeVisible()
})

test('375 overlay: teclear lento conserva "cloud" y muestra resultados', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(HOME)
  await page.waitForLoadState('networkidle')
  await page.getByTestId('catalog-search-fab').click()
  const capa = page.getByTestId('catalog-search-overlay')
  const input = capa.locator('input')
  await input.pressSequentially('cloud', { delay: 300 })
  await page.waitForTimeout(800)
  await expect(input).toHaveValue('cloud')
  await expect(capa.locator('a[data-catalog-card]').filter({ hasText: 'ZZB H Cloud' })).toHaveCount(2)
})

test('1280 /productos: la barra conserva lo tecleado y filtra', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${HOME}/productos`)
  await page.waitForLoadState('networkidle')
  const input = page.getByTestId('catalog-search-desktop').locator('input')
  await input.pressSequentially('cloud', { delay: 300 })
  await page.waitForTimeout(800)
  await expect(input).toHaveValue('cloud')
  await expect(page).toHaveURL(/buscar=cloud/)
  await expect(page.getByText('ZZB H Cloud Uno').filter({ visible: true }).first()).toBeVisible()
})
