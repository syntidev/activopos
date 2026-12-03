import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { sql } from './alta-helpers'

/**
 * Catálogo premium · estado en la URL, regreso sin perder contexto, búsqueda visible. Tenant 217 (prefijo ZZB U): pasa
 * temporalmente a plantilla premium y se restaura; siembra y limpia solo sus filas. CAPTURAS=antes|despues y CAP_DIR.
 */
const BASE = process.env.E2E_BASE_URL ?? ''
if (!BASE) throw new Error('catalogo-estado-url.spec: falta E2E_BASE_URL (servidor de ESTA carpeta).')
const BIZ = 217
const SLUG = 'zzb-pruebas'
const CAT_A = 'ZZB U Calzado'
const CAT_B = 'ZZB U Ropa'
const FASE = process.env.CAPTURAS ?? 'despues'
const CAP_DIR = process.env.CAP_DIR ?? path.join(__dirname, '..', 'test-results', 'estado-url')
const LISTA = `/catalogo-premium/${SLUG}/productos`

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 150_000 })

let plantilla = ''
let telefono = 'NULL'

function limpiar(): void {
  sql(`DELETE FROM products WHERE business_id=${BIZ} AND name LIKE 'ZZB U %'`)
  sql(`DELETE FROM brands WHERE business_id=${BIZ} AND name LIKE 'ZZB U %'`)
  sql(`DELETE FROM categories WHERE business_id=${BIZ} AND name IN ('${CAT_A}','${CAT_B}')`)
}

test.beforeAll(() => {
  fs.mkdirSync(CAP_DIR, { recursive: true })
  limpiar()
  plantilla = sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)
  telefono = sql(`SELECT IFNULL(phone,'NULL') FROM businesses WHERE id=${BIZ}`)
  sql(`UPDATE businesses SET catalog_template='premium', phone='04140000000' WHERE id=${BIZ}`)
  sql(`INSERT INTO categories (business_id, name) VALUES (${BIZ}, '${CAT_A}'), (${BIZ}, '${CAT_B}')`)
  sql(`INSERT INTO brands (business_id, name, search_term) VALUES (${BIZ}, 'ZZB U Marca A', 'zzb u a'), (${BIZ}, 'ZZB U Marca B', 'zzb u b')`)
  const cat = Number(sql(`SELECT id FROM categories WHERE business_id=${BIZ} AND name='${CAT_A}'`))
  const marca = Number(sql(`SELECT id FROM brands WHERE business_id=${BIZ} AND name='ZZB U Marca A'`))
  const filas = Array.from({ length: 36 }, (_, i) => `(${BIZ}, 'ZZB U Modelo ${String(i + 1).padStart(2, '0')}', ${cat}, ${marca}, ${20 + i}, 0, 1, 'visible', NOW(3))`)
  sql(`INSERT INTO products (business_id, name, category_id, brand_id, price_per_unit_usd, has_variants, show_in_catalog, catalog_visibility, updated_at) VALUES ${filas.join(',')}`)
  sql(`UPDATE products SET sale_mode='service' WHERE business_id=${BIZ} AND name LIKE 'ZZB U %'`) // sin inventario: así se pueden agregar al carrito
})

test.afterAll(() => {
  limpiar()
  sql(`UPDATE businesses SET catalog_template='${plantilla}', phone=${telefono === 'NULL' ? 'NULL' : `'${telefono}'`} WHERE id=${BIZ}`)
  expect(sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)).toBe(plantilla)
})

const cards = (page: Page) => page.locator('a[data-catalog-card]:visible')
const total = (page: Page) => page.getByText(/^\d+ productos?$/).first()
const scrollTop = (page: Page) => page.evaluate(() => {
  const el = Array.from(document.querySelectorAll<HTMLElement>('div')).find(d => d.scrollHeight > d.clientHeight && getComputedStyle(d).overflowY === 'auto' && d.clientHeight >= window.innerHeight - 2)
  return el ? el.scrollTop : window.scrollY
})
const panel = (page: Page) => page.getByRole('dialog', { name: 'Filtros' })

async function listaFiltrada(page: Page): Promise<void> {
  await page.goto(`${LISTA}?buscar=ZZB+U`)
  await expect(total(page)).toHaveText('36 productos', { timeout: 60_000 })
}

for (const [w, h] of [[1280, 900], [375, 812]] as const) {
  test(`capturas ${FASE} @${w}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h })
    await listaFiltrada(page)
    await page.screenshot({ path: path.join(CAP_DIR, `${FASE}-lista-${w}.png`) })
    await page.mouse.move(w / 2, h / 2)
    await page.mouse.wheel(0, h * 2)
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(CAP_DIR, `${FASE}-scroll-${w}.png`) })
  })
}

test.describe('criterios', () => {
  test.skip(FASE === 'antes', 'solo capturas')

  test('P2: ?buscar repetido (array) carga con el primer valor', async ({ page }) => {
    const r = await page.goto(`${LISTA}?buscar=ZZB+U&buscar=otro`)
    expect(r?.status()).toBe(200)
    await expect(total(page)).toHaveText('36 productos', { timeout: 60_000 })
  })

  for (const w of [1280, 375]) {
    test(`card @${w}: el monto en Bs va en una sola línea y no queda bajo el botón "+"`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 })
      await listaFiltrada(page)
      const malas = await cards(page).evaluateAll(links => links.flatMap(a => {
        const card = a.closest('article')!
        const monto = card.querySelector<HTMLElement>('[data-testid="precio-segundo"]')
        const boton = card.querySelector<HTMLElement>('button[aria-label^="Agregar"]')
        if (!monto || !boton) return ['sin monto o sin botón']
        const m = monto.getBoundingClientRect(), b = boton.getBoundingClientRect()
        const unaLinea = monto.getClientRects().length === 1
        const tapado = m.right > b.left + 0.5 && m.bottom > b.top && m.top < b.bottom
        return unaLinea && !tapado && m.right <= card.getBoundingClientRect().right ? [] : [`${monto.textContent} líneas=${monto.getClientRects().length} tapado=${tapado}`]
      }))
      expect(malas).toEqual([])
    })
  }

  test('a) buscar + 2 filtros, abrir producto y volver: mismo estado y scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${LISTA}?buscar=ZZB+U&cat=${encodeURIComponent(CAT_A)}&precio=20-50`)
    await expect(total(page)).toHaveText('30 productos', { timeout: 60_000 })
    await page.getByRole('button', { name: /^Ver \d+ más/ }).first().click()
    await expect(page).toHaveURL(/pagina=2/)
    const objetivo = cards(page).nth(15)
    await objetivo.scrollIntoViewIfNeeded()
    const antes = await scrollTop(page)
    const url = page.url()
    const alto = (await objetivo.locator('xpath=ancestor::article').boundingBox())!.height
    await objetivo.click()
    await expect(page).toHaveURL(/\/p\/\d+/, { timeout: 60_000 })
    await page.goBack()
    await expect(page).toHaveURL(url)
    await expect(total(page)).toHaveText('30 productos')
    await expect(cards(page)).toHaveCount(20)
    await expect.poll(async () => Math.abs((await scrollTop(page)) - antes)).toBeLessThanOrEqual(alto)
  })

  test('b) recargar y abrir en pestaña nueva la URL filtrada: mismo estado', async ({ page, context }) => {
    await page.goto(`${LISTA}?buscar=ZZB+U&precio=20-30&orden=precio-desc`)
    await expect(total(page)).toHaveText('10 productos', { timeout: 60_000 })
    await expect(cards(page).first()).toHaveAttribute('aria-label', /ZZB U Modelo 10/)
    await page.reload()
    await expect(cards(page).first()).toHaveAttribute('aria-label', /ZZB U Modelo 10/)
    const otra = await context.newPage()
    await otra.goto(page.url())
    await expect(total(otra)).toHaveText('10 productos', { timeout: 60_000 })
    await expect(otra.getByTestId('catalog-sort')).toHaveValue('precio-desc')
  })

  test('c) filtrar 5 veces no apila historial', async ({ page }) => {
    await page.goto(`/catalogo-premium/${SLUG}`)
    await listaFiltrada(page)
    const largo = await page.evaluate(() => history.length)
    for (const v of ['precio-asc', 'precio-desc', 'nombre', 'precio-asc', 'precio-desc']) await page.getByTestId('catalog-sort').selectOption(v)
    await expect(page).toHaveURL(/orden=precio-desc/)
    expect(await page.evaluate(() => history.length)).toBe(largo)
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/catalogo-premium/${SLUG}$`))
  })

  test('d) 375: con el panel abierto no está el botón de WhatsApp y la última opción es clicable', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await listaFiltrada(page)
    await page.getByRole('button', { name: /^Agregar ZZB U/ }).first().click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('link', { name: 'Contactar por WhatsApp' })).toBeVisible()
    await page.getByRole('button', { name: /^Filtros/ }).first().click()
    await expect(panel(page)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Contactar por WhatsApp' })).toHaveCount(0)
    const ultima = panel(page).locator('label, button').last()
    await ultima.scrollIntoViewIfNeeded()
    await ultima.click({ trial: true })
  })

  test('e) 1280: la búsqueda sigue visible tras 2 pantallas y "/" la enfoca', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await listaFiltrada(page)
    await page.mouse.move(640, 450)
    await page.mouse.wheel(0, 1800)
    await page.waitForTimeout(500)
    const caja = page.getByTestId('catalog-search-desktop')
    await expect(caja).toBeInViewport()
    await page.keyboard.press('/')
    await expect(caja.locator('input')).toBeFocused()
  })

  test('móvil: lupa abre búsqueda a pantalla completa con resultados en vivo y recientes', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(LISTA)
    await page.getByTestId('catalog-search-fab').click()
    const capa = page.getByTestId('catalog-search-overlay')
    await capa.locator('input').fill('Modelo 07')
    await expect(capa.locator('a[data-catalog-card]')).toHaveCount(1)
    await capa.locator('a[data-catalog-card]').click()
    await expect(page).toHaveURL(/\/p\/\d+/, { timeout: 60_000 })
    await page.goBack()
    await page.getByTestId('catalog-search-fab').click()
    await expect(page.getByTestId('catalog-search-overlay')).toContainText('Modelo 07')
  })
})
