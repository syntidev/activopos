/**
 * Modo Caja (Café) — jerarquía visual + "+ Nueva" sin estados colgados (rama feat/modocaja-visual).
 * Observación de Carlos (2026-12-16, Café ConBike, 1862 px): "se ve muy flat, las imágenes no se ven… prioridad visual a las mesas".
 * Corre en el tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Nunca toca los negocios 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/modocaja-visual.spec.ts
 * Capturas: MODOCAJA_CAPTURA=antes|despues (por defecto "despues") → tests/__capturas__/modocaja-visual-<tag>-<ancho>.png
 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, setModo, type CajaTenant, type Menu } from './helpers/modo-caja'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let t: CajaTenant
let menu: Menu
let abriCaja = false
const CAPTURAS = path.join(__dirname, '__capturas__')
const TAG = process.env.MODOCAJA_CAPTURA ?? 'despues'
/** Foto de prueba servida desde /public (no sube nada): el producto con foto debe pintarla como <img>. */
const FOTO = '/segments/panaderia-hero.webp'

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  purgeCajaTenant(t.businessId)
  setModo(t.businessId, true)
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  sql(`UPDATE products SET images='["${FOTO}"]' WHERE business_id=${t.businessId} AND id IN (${menu.smash}, ${menu.coca})`)
  abriCaja = await openOwnCashRegister(api)
  await api.get('/api/products/search?q=smash&fuzzy=1')
  await api.get('/api/pos/cuentas')
  await api.dispose()
})

test.afterAll(async () => {
  if (abriCaja) {
    const api = await apiCaja(t)
    await closeOwnCashRegister(api)
    await api.dispose()
  }
  purgeCajaTenant(t.businessId)
  setModo(t.businessId, false)
})

test.beforeEach(async ({ page }) => { await loginCaja(page, t) })

/* ── helpers ── */

const buscar = (page: Page) => page.getByTestId('caja-buscar')
const filas = (page: Page) => page.getByTestId('cuenta-fila')
const campo = (page: Page) => page.getByTestId('nueva-cuenta-etiqueta')
const nueva = (page: Page) => page.getByTestId('cuentas-nueva')
const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const borradores = (): number => Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft'`))
const conEtiqueta = (etiqueta: string): number =>
  Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='${etiqueta.replace(/'/g, "''")}'`))

function limpiarBorradores(): void {
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
  if (ids.length === 0) return
  sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
  sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
}

async function borrador(api: APIRequestContext, etiqueta: string, items: { product_id: number; quantity: number }[]): Promise<number> {
  const r = await api.post('/api/pos/drafts', { data: { items } })
  if (!r.ok()) throw new Error(`draft: ${r.status()} ${await r.text()}`)
  const body = await r.json() as { draft?: { id: number }; id?: number }
  const id = body.draft?.id ?? body.id
  if (!id) throw new Error(`draft sin id: ${JSON.stringify(body)}`)
  const p = await api.patch(`/api/pos/drafts/${id}`, { data: { items, label: etiqueta } })
  if (!p.ok()) throw new Error(`draft label: ${p.status()} ${await p.text()}`)
  return id
}

async function abrirCaja(page: Page): Promise<void> {
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
  await expect(buscar(page)).toBeVisible()
  await expect(page.getByText('Cargando el menú…')).toHaveCount(0, { timeout: 30_000 })
}

/* ── "+ Nueva" sin estados colgados ── */

test('N01 — Cancelar cierra el campo y no crea nada', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  await abrirCaja(page)
  await expect.poll(borradores).toBeGreaterThan(0)
  const antes = borradores()
  await nueva(page).click()
  await expect(campo(page)).toBeFocused()
  await expect(nueva(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(nueva(page)).toHaveAttribute('data-activo', '1')
  await campo(page).fill('ZZ Nunca Cancelar')
  await page.getByTestId('nueva-cuenta-cancelar').click()
  await expect(campo(page)).toHaveCount(0)
  await expect(nueva(page)).toHaveAttribute('aria-expanded', 'false')
  await page.waitForTimeout(800)
  expect(borradores()).toBe(antes)
  expect(conEtiqueta('ZZ Nunca Cancelar')).toBe(0)
})

test('N02 — blur con el campo vacío lo cierra solo y no crea nada', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  await abrirCaja(page)
  await expect.poll(borradores).toBeGreaterThan(0)
  const antes = borradores()
  await nueva(page).click()
  await expect(campo(page)).toBeFocused()
  await buscar(page).click() // el foco se va a otro lado
  await expect(campo(page)).toHaveCount(0)
  await page.waitForTimeout(800)
  expect(borradores()).toBe(antes)
})

test('N03 — con texto, el blur NO lo cierra y el texto se conserva; Crear lo usa', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  await abrirCaja(page)
  await nueva(page).click()
  await campo(page).fill('ZZ Mesa Blur')
  await buscar(page).click()
  await page.waitForTimeout(300)
  await expect(campo(page)).toBeVisible()
  await expect(campo(page)).toHaveValue('ZZ Mesa Blur')
  // "+ Nueva" abierto no abre un segundo campo: vuelve al que ya está, con su texto.
  await nueva(page).click()
  await expect(page.getByTestId('nueva-cuenta')).toHaveCount(1)
  await expect(campo(page)).toBeFocused()
  await expect(campo(page)).toHaveValue('ZZ Mesa Blur')
  await page.getByTestId('nueva-cuenta-crear').click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('ZZ Mesa Blur')
  await expect.poll(() => conEtiqueta('ZZ Mesa Blur')).toBe(1)
})

test('N04 — los atajos del campo vacío funcionan (el blur no se come el toque): «Sin nombre» y «Para llevar»', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  await abrirCaja(page)
  await nueva(page).click()
  await page.getByTestId('nueva-cuenta').getByRole('button', { name: 'Para llevar' }).click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('Para llevar')
  await expect.poll(() => conEtiqueta('Para llevar')).toBe(1)
})

/* ── Jerarquía visual ── */

test('V01 — la cuenta seleccionada tiene el estado destacado (acento de marca, no solo borde)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  const api = await apiCaja(t)
  await borrador(api, 'ZZ Mesa 1', [{ product_id: menu.smash, quantity: 2 }])
  await borrador(api, 'ZZ Mesa 2', [{ product_id: menu.coca, quantity: 1 }])
  await api.dispose()
  await abrirCaja(page)
  const f1 = filas(page).filter({ hasText: 'ZZ Mesa 1' })
  const f2 = filas(page).filter({ hasText: 'ZZ Mesa 2' })
  await expect(f1).toHaveCount(1, { timeout: 20_000 })
  await f1.click()
  await expect(f1).toHaveAttribute('aria-current', 'true')
  const fondo = async (l: typeof f1): Promise<string> => l.evaluate(el => getComputedStyle(el).backgroundColor)
  // Seleccionada: fondo de acento distinto al de una fila normal (y no blanco).
  const sel = await fondo(f1)
  const normal = await fondo(f2)
  expect(sel).not.toBe(normal)
  expect(sel).not.toBe('rgb(255, 255, 255)')
  // El nombre de la mesa domina: más grande que el detalle.
  const tam = async (sel: string): Promise<number> => f1.locator(sel).evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  expect(await tam('[data-parte="nombre"]')).toBeGreaterThan(await tam('[data-parte="detalle"]'))
})

test('V02 — una cuenta de más de 1 h lleva la etiqueta (badge), sin pintar toda la fila de rojo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  const api = await apiCaja(t)
  const vieja = await borrador(api, 'ZZ Mesa Vieja', [{ product_id: menu.beef, quantity: 1 }])
  await borrador(api, 'ZZ Mesa Fresca', [{ product_id: menu.beef, quantity: 1 }])
  await api.dispose()
  sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 70 MINUTE WHERE business_id=${t.businessId} AND id=${vieja}`)
  await abrirCaja(page)
  const fv = filas(page).filter({ hasText: 'ZZ Mesa Vieja' })
  const ff = filas(page).filter({ hasText: 'ZZ Mesa Fresca' })
  await expect(fv).toHaveCount(1, { timeout: 20_000 })
  await expect(fv.getByTestId('cuenta-alerta')).toHaveText(/más de 1 h/)
  // Mismo fondo que una fila sin alerta: la alerta vive en el badge.
  const bg = async (l: typeof fv): Promise<string> => l.evaluate(el => getComputedStyle(el).backgroundColor)
  // La seleccionada es la cuenta activa del cajero, no estas dos.
  if ((await fv.getAttribute('aria-current')) !== 'true' && (await ff.getAttribute('aria-current')) !== 'true') {
    expect(await bg(fv)).toBe(await bg(ff))
  }
})

test('V03 — producto con foto muestra <img>; sin foto no lleva ícono de relleno', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  await abrirCaja(page)
  await page.getByRole('group', { name: 'Categorías' }).getByRole('button', { name: 'Todo' }).click()
  const conFoto = page.getByTestId('caja-producto').filter({ hasText: 'Smash Burger' })
  const sinFoto = page.getByTestId('caja-producto').filter({ hasText: 'Papas Rústicas' })
  await expect(conFoto).toHaveCount(1, { timeout: 15_000 })
  const img = conFoto.locator('img')
  await expect(img).toHaveCount(1)
  await expect(img).toHaveAttribute('src', FOTO)
  await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await expect(sinFoto.locator('img')).toHaveCount(0)
  await expect(sinFoto.locator('svg')).toHaveCount(0) // ni ícono de relleno
  await expect(sinFoto).toHaveAttribute('data-foto', '0')
  await expect(conFoto).toHaveAttribute('data-foto', '1')
})

test('V04 — chip de categoría activo con color de marca; contadores de cuentas como segmentos', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  const cats = page.getByRole('group', { name: 'Categorías' })
  const todo = cats.getByRole('button', { name: 'Todo' })
  await todo.click()
  await expect(todo).toHaveAttribute('aria-pressed', 'true')
  const otro = cats.getByRole('button', { name: 'Bebidas' })
  const bg = async (l: typeof todo): Promise<string> => l.evaluate(el => getComputedStyle(el).backgroundColor)
  expect(await bg(todo)).not.toBe(await bg(otro))
  const seg = page.getByRole('group', { name: 'Filtrar cuentas' }).getByRole('button')
  await expect(seg).toHaveCount(3)
})

/* ── Responsivo y capturas ── */

for (const [ancho, alto] of [[1862, 1000], [1440, 900], [1280, 800], [768, 1024], [390, 844]] as const) {
  test(`C${ancho} — captura ${TAG} a ${ancho}px sin desborde horizontal`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    limpiarBorradores()
    const api = await apiCaja(t)
    const m1 = await borrador(api, 'ZZ Mesa 1', [{ product_id: menu.smash, quantity: 2 }, { product_id: menu.coca, quantity: 2 }])
    await borrador(api, 'ZZ Mesa 3', [{ product_id: menu.beef, quantity: 1 }])
    await borrador(api, 'ZZ Terraza', [{ product_id: menu.papas, quantity: 3 }])
    await borrador(api, 'ZZ Ana', [{ product_id: menu.coca, quantity: 1 }])
    await api.dispose()
    sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 72 MINUTE WHERE business_id=${t.businessId} AND id=${m1}`)
    await abrirCaja(page)
    if (ancho >= 1280) {
      await filas(page).filter({ hasText: 'ZZ Mesa 3' }).click()
      await page.getByRole('group', { name: 'Categorías' }).getByRole('button', { name: 'Todo' }).click()
    }
    await page.waitForTimeout(600)
    const ancho2 = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(ancho2).toBeLessThanOrEqual(ancho)
    await page.screenshot({ path: path.join(CAPTURAS, `modocaja-visual-${TAG}-${ancho}.png`) })
    if (ancho < 1280) {
      if (ancho < 768) await page.getByTestId('tab-cuentas').click()
      else await page.getByTestId('boton-cuentas').click()
      await page.waitForTimeout(500)
      await page.screenshot({ path: path.join(CAPTURAS, `modocaja-visual-${TAG}-${ancho}-cuentas.png`) })
    }
  })
}

test(`C-extra — captura ${TAG}: "+ Nueva" abierto (estado activo + Cancelar) y modo oscuro a 1440px`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  limpiarBorradores()
  const api = await apiCaja(t)
  await borrador(api, 'ZZ Mesa 1', [{ product_id: menu.smash, quantity: 1 }])
  await borrador(api, 'ZZ Mesa 2', [{ product_id: menu.coca, quantity: 2 }])
  await api.dispose()
  await abrirCaja(page)
  await filas(page).filter({ hasText: 'ZZ Mesa 1' }).click()
  await nueva(page).click()
  await campo(page).fill('ZZ Mesa 9')
  await page.screenshot({ path: path.join(CAPTURAS, `modocaja-visual-${TAG}-1440-nueva.png`) })
  await page.getByTestId('nueva-cuenta-cancelar').click()
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(CAPTURAS, `modocaja-visual-${TAG}-1440-oscuro.png`) })
})
