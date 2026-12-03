import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { sql } from './alta-helpers'

/** Catálogo CLÁSICO (/catalogo) · estado en la URL: criterios a, b y c a 1280 y 375. Solo tenant 267; siembra y limpia "ZZD C %". */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const BIZ = 267
const SLUG = 'zzd-pruebas'
const CAT = 'ZZD C Calzado'
const CAP_DIR = process.env.CAP_DIR ?? path.join(__dirname, '..', 'test-results', 'clasico')
const LISTA = `/catalogo/${SLUG}/productos`
const FILTRADA = `${LISTA}?categoria=${encodeURIComponent(CAT)}&orden=precio-desc`

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ timeout: 150_000 })

let plantilla = ''

function limpiar(): void {
  sql(`DELETE FROM products WHERE business_id=${BIZ} AND name LIKE 'ZZD C %'`)
  sql(`DELETE FROM categories WHERE business_id=${BIZ} AND name='${CAT}'`)
}

test.beforeAll(() => {
  if (!sql(`SELECT name FROM businesses WHERE id=${BIZ}`).startsWith('ZZ D')) throw new Error('el 267 no es ZZ D')
  fs.mkdirSync(CAP_DIR, { recursive: true })
  limpiar()
  plantilla = sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`)
  sql(`UPDATE businesses SET catalog_template='generic' WHERE id=${BIZ}`)
  sql(`INSERT INTO categories (business_id, name) VALUES (${BIZ}, '${CAT}')`)
  const cat = Number(sql(`SELECT id FROM categories WHERE business_id=${BIZ} AND name='${CAT}'`))
  const filas = Array.from({ length: 36 }, (_, i) => `(${BIZ}, 'ZZD C Modelo ${String(i + 1).padStart(2, '0')}', ${cat}, ${20 + i}, 'service', 0, 1, 'visible', NOW(3))`)
  sql(`INSERT INTO products (business_id, name, category_id, price_per_unit_usd, sale_mode, has_variants, show_in_catalog, catalog_visibility, updated_at) VALUES ${filas.join(',')}`)
})

test.afterAll(() => {
  limpiar()
  sql(`UPDATE businesses SET catalog_template='${plantilla}' WHERE id=${BIZ}`)
})

const cards = (page: Page) => page.locator('a[data-catalog-card]:visible')
const primera = (page: Page) => cards(page).first()
const scrollTop = (page: Page) => page.evaluate(() => {
  const el = Array.from(document.querySelectorAll<HTMLElement>('div')).find(d => d.scrollHeight > d.clientHeight && getComputedStyle(d).overflowY === 'auto' && d.clientHeight >= window.innerHeight * 0.8)
  return el ? el.scrollTop : window.scrollY
})

for (const [w, h] of [[1280, 900], [375, 812]] as const) {
  test.describe(`@${w}`, () => {
    test.use({ viewport: { width: w, height: h } })
    const foto = async (page: Page, n: string) => {
      await page.waitForTimeout(2000) // las tarjetas entran con animación: sin esperar, la captura sale transparente
      await page.screenshot({ path: path.join(CAP_DIR, `${n}-${w}.png`) })
    }

    for (const via of ['atrás del navegador', 'enlace "Volver al catálogo"'] as const) {
      test(`a) categoría + orden + página 2, abrir ficha y volver con ${via}: mismo estado y scroll`, async ({ page }) => {
        await page.goto(FILTRADA)
        await expect(primera(page)).toHaveAttribute('aria-label', /ZZD C Modelo 36/, { timeout: 60_000 })
        await page.mouse.move(w / 2, h / 2) // carga automática: bajar hasta que entre la tanda 2
        await expect.poll(async () => { await page.mouse.wheel(0, h / 2); return cards(page).count() }, { timeout: 60_000, intervals: [150] }).toBe(36)
        await expect(page).toHaveURL(/pagina=2/)
        const objetivo = cards(page).nth(25)
        await objetivo.scrollIntoViewIfNeeded()
        const antes = await scrollTop(page)
        const url = page.url()
        const alto = (await objetivo.boundingBox())!.height
        expect(antes).toBeGreaterThan(0)
        if (via === 'atrás del navegador') await foto(page, 'a-antes')
        await objetivo.click()
        await expect(page).toHaveURL(/\/p\/\d+/, { timeout: 60_000 })
        if (via === 'atrás del navegador') await page.goBack()
        else await page.getByRole('link', { name: /Volver al catálogo/ }).first().click()
        await expect(page).toHaveURL(url, { timeout: 30_000 })
        await expect(cards(page)).toHaveCount(36)
        await expect.poll(async () => Math.abs((await scrollTop(page)) - antes)).toBeLessThanOrEqual(Math.max(alto, 80))
        if (via === 'atrás del navegador') await foto(page, 'a-despues')
      })
    }

    test('b) recargar y abrir en pestaña nueva la URL con búsqueda y orden: mismo estado', async ({ page, context }) => {
      await page.goto(`${LISTA}?buscar=ZZD+C&orden=precio-desc`)
      await expect(primera(page)).toHaveAttribute('aria-label', /ZZD C Modelo 36/, { timeout: 60_000 })
      await page.reload()
      await expect(primera(page)).toHaveAttribute('aria-label', /ZZD C Modelo 36/, { timeout: 60_000 })
      await expect(page.getByTestId('catalog-sort')).toHaveValue('precio-desc')
      await foto(page, 'b-recarga')
      const otra = await context.newPage()
      await otra.setViewportSize({ width: w, height: h })
      await otra.goto(page.url())
      await expect(primera(otra)).toHaveAttribute('aria-label', /ZZD C Modelo 36/, { timeout: 60_000 })
      await expect(otra.getByTestId('catalog-sort')).toHaveValue('precio-desc')
      await expect(cards(otra)).toHaveCount(await cards(page).count())
      await foto(otra, 'b-pestana')
    })

    test('c) 5 cambios de filtro no apilan historial y atrás sale del listado', async ({ page }) => {
      await page.goto(`/catalogo/${SLUG}`)
      await page.goto(`${LISTA}?categoria=${encodeURIComponent(CAT)}`)
      await expect(primera(page)).toBeVisible({ timeout: 60_000 })
      await page.waitForLoadState('networkidle')
      const largo = await page.evaluate(() => history.length)
      for (const v of ['precio-asc', 'precio-desc', 'nombre', 'precio-asc', 'precio-desc']) await page.getByTestId('catalog-sort').selectOption(v)
      await expect(page).toHaveURL(/orden=precio-desc/)
      expect(await page.evaluate(() => history.length)).toBe(largo)
      await foto(page, 'c-filtrado')
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(`/catalogo/${SLUG}$`))
      await foto(page, 'c-atras')
    })
  })
}
