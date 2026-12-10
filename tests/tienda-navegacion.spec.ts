import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { BIZ, SLUG, sembrarTienda } from './tienda-seed'

/**
 * Tienda y navegación del catálogo premium. Negocio 217, SOLO en base temporal (TEST_DB=..._tmp) y con el servidor
 * apuntando a la misma. Capturas en .doc/tienda-navegacion/.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3106'
const HOME = `/catalogo-premium/${SLUG}`
const TIENDA = `${HOME}/productos`
const OUT = path.join(__dirname, '..', '.doc', 'tienda-navegacion')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

test.beforeAll(() => { sembrarTienda() })
test.beforeEach(async ({ page }) => { await page.route('**/api/public/events', route => route.fulfill({ status: 204 })) })

const titulo = (page: Page) => page.getByRole('heading', { level: 1 })
const deportes = (page: Page) => page.getByRole('group', { name: '¿Qué practicas?' })
const panel = (page: Page) => page.getByRole('dialog', { name: 'Filtros' })
const principal = (page: Page) => page.getByRole('navigation', { name: 'Navegación principal' })
const foto = (page: Page, nombre: string) => page.screenshot({ path: path.join(OUT, `${nombre}.png`), animations: 'disabled' })
const ancho = (page: Page, width: number) => page.setViewportSize({ width, height: width < 1024 ? 760 : 800 })

test('facetas: los contadores siguen a los demás filtros y lo que da cero se oculta', async ({ page }) => {
  await ancho(page, 1280)
  await page.goto(TIENDA)
  await expect(titulo(page)).toHaveText('Tienda — 38 productos')
  // Ecuestre tiene 2 productos: menos de 3, no sale.
  await expect(deportes(page).getByRole('button')).toHaveText([/^Running\s*16$/, /^Ciclismo\s*12$/, /^Natación\s*8$/])

  await deportes(page).getByRole('button', { name: /^Running/ }).click()
  await page.getByRole('button', { name: 'Filtros', exact: true }).click()
  // Dentro de Running solo hay Hombre y Mujer: Niños y Unisex se ocultan.
  await expect(panel(page).getByRole('button', { name: /^Mujer/ })).toContainText('8')
  await expect(panel(page).getByRole('button', { name: /^Niños/ })).toHaveCount(0)
  await panel(page).getByRole('button', { name: /^Mujer/ }).click()
  await panel(page).getByRole('button', { name: 'Ver 8 productos' }).click()

  await expect(titulo(page)).toHaveText('Running · Mujer — 8 productos')
  await expect(deportes(page).getByRole('button', { name: /^Running/ })).toHaveText(/8$/)
  await expect(page.getByRole('button', { name: 'Quitar filtro: Mujer' })).toBeVisible()
  await page.getByRole('button', { name: 'Limpiar todo' }).click()
  await expect(titulo(page)).toHaveText('Tienda — 38 productos')
  await expect(page).toHaveURL(new RegExp(`${TIENDA}$`))
})

test('capturas de la Tienda y sin desborde a 375, 768, 1024 y 1280', async ({ page }) => {
  for (const width of [375, 768, 1024, 1280]) {
    await ancho(page, width)
    for (const [nombre, url] of [['tienda', TIENDA], ['tienda-filtrada', `${TIENDA}?deporte=running&genero=mujer`], ['marcas', `${HOME}/marcas`]]) {
      await page.goto(url)
      await expect(titulo(page)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${nombre} ${width}`).toBeLessThanOrEqual(0)
      if (width !== 1024) await foto(page, `${nombre}-${width}`)
    }
    await page.goto(TIENDA)
    await page.getByRole('button', { name: 'Filtros', exact: true }).click()
    await expect(panel(page)).toBeVisible()
    if (width !== 1024) await foto(page, `filtros-abiertos-${width}`)
  }
})

test('header: buscador con foco visible y menú Deportes', async ({ page }) => {
  for (const width of [375, 1280]) {
    await ancho(page, width)
    await page.goto(TIENDA)
    if (width === 375) await page.getByTestId('catalog-search-fab').click()
    const caja = width === 375 ? page.getByRole('dialog', { name: 'Buscar productos' }) : page.locator('body')
    const buscador = caja.getByPlaceholder('Buscar productos, marcas o modelos').locator('visible=true').first()
    await buscador.focus()
    await expect(buscador).toBeFocused()
    await foto(page, `buscador-enfocado-${width}`)
  }
  await ancho(page, 1280)
  await page.goto(TIENDA)
  await principal(page).getByRole('button', { name: 'Deportes' }).click()
  await foto(page, 'menu-deportes-1280')
  await principal(page).getByRole('link', { name: 'Ciclismo' }).click()
  await expect(titulo(page)).toHaveText('Ciclismo — 12 productos')

  await ancho(page, 375)
  await page.goto(TIENDA)
  await page.getByRole('button', { name: 'Abrir menú' }).click()
  await expect(page.getByRole('menuitem', { name: 'Running' })).toBeVisible()
  await foto(page, 'menu-deportes-375')
})

test('Marcas: solo las que tienen productos, de más a menos; el logo abre la Tienda filtrada', async ({ page }) => {
  await ancho(page, 1280)
  await page.goto(`${HOME}/marcas`)
  await expect(page).toHaveTitle(/^Marcas — /)
  const marcas = page.locator('main a')
  await expect(marcas).toHaveCount(13)
  await expect(marcas.first()).toContainText('Garmin')
  await expect(page.getByText('Vacía', { exact: true })).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Buscar marca' }).fill('gir')
  await expect(marcas).toHaveCount(1)

  const total = /(\d+) productos?/.exec(await marcas.first().innerText())?.[1]
  await marcas.first().click()
  await expect(page).toHaveURL(/\/productos\?marca=\d+/)
  await expect(titulo(page)).toHaveText(new RegExp(`— ${total} productos?$`))
})

test('"Inicio" limpia filtros y búsqueda; atrás vuelve a lo filtrado', async ({ page }) => {
  await ancho(page, 1280)
  for (const origen of [`${TIENDA}?deporte=running`, `${TIENDA}?buscar=Producto`, `${HOME}?buscar=Producto`]) {
    await page.goto(origen)
    await principal(page).getByRole('link', { name: 'Inicio' }).click()
    await expect(page, origen).toHaveURL(new RegExp(`${HOME}$`))
    const escritos = await page.locator('input[type="search"]').evaluateAll(els => els.map(e => (e as HTMLInputElement).value).filter(Boolean))
    expect(escritos, origen).toEqual([])
  }

  await page.goto(`${TIENDA}?deporte=running`)
  await principal(page).getByRole('link', { name: 'Tienda' }).click()
  await expect(titulo(page)).toHaveText('Tienda — 38 productos')
  await page.goBack()
  await expect(titulo(page)).toHaveText('Running — 16 productos')

  await ancho(page, 375)
  await page.goto(`${TIENDA}?deporte=running`)
  await page.getByRole('navigation', { name: 'Navegación móvil' }).getByRole('button', { name: 'Tienda' }).click()
  await expect(titulo(page)).toHaveText('Tienda — 38 productos')
})

test('un deporte por debajo de 3 productos tampoco sale en la portada', async ({ page }) => {
  await page.goto(HOME)
  await expect(page.getByRole('region', { name: '¿Qué practicas?' })).toBeVisible()
  await expect(page.getByRole('region', { name: '¿Qué practicas?' }).getByText('Ecuestre')).toHaveCount(0)
  expect(Number(sql(`SELECT COUNT(*) FROM products WHERE business_id=${BIZ} AND active=1`))).toBe(38)
})
