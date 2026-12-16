/**
 * Modo Caja — "+ Nueva" pide la mesa o el nombre AHÍ MISMO, en la columna de cuentas (rama fix/modocaja-nueva-etiqueta).
 * Observación de Carlos (2026-12-16, uso real): el botón mandaba a productos y el nombre se ponía arriba a la derecha.
 * Corre en el tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Nunca toca los negocios 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/pos-modo-caja-nueva.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, setModo, type CajaTenant } from './helpers/modo-caja'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let t: CajaTenant
let abriCaja = false
const CAPTURAS = path.join(__dirname, '__capturas__')

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  purgeCajaTenant(t.businessId)
  setModo(t.businessId, true)
  const api = await apiCaja(t)
  await seedMenu(api, t.businessId)
  abriCaja = await openOwnCashRegister(api)
  await api.get('/api/products/search?q=smash&fuzzy=1') // calienta la ruta en el servidor de desarrollo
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
const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const borradores = (): number => Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft'`))
const conEtiqueta = (etiqueta: string): number =>
  Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='${etiqueta.replace(/'/g, "''")}'`))

/** Cada prueba arranca de cero: sin cuentas abiertas (las ZZ del tenant de pruebas). */
function limpiarBorradores(): void {
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
  if (ids.length === 0) return
  sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
  sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
}

async function abrirCaja(page: Page): Promise<void> {
  limpiarBorradores()
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
  await expect(buscar(page)).toBeVisible()
}

async function agregar(page: Page, texto: string, producto: string): Promise<void> {
  await buscar(page).fill(texto)
  const card = page.getByTestId('caja-producto').filter({ hasText: producto }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
  await expect(page.getByTestId('cuenta-lineas')).toContainText(producto)
}

async function soltarFoco(page: Page): Promise<void> {
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
}

/* ── Flujo ── */

test('A01 — Nueva → "ZZ Mesa 7" + Enter: existe en la DB con su etiqueta, seleccionada, foco en el buscador; agregar y cobrar igual que hoy', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  await page.getByTestId('cuentas-nueva').click()
  await expect(campo(page)).toBeFocused()
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-nueva-campo-1440.png') })
  await campo(page).fill('ZZ Mesa 7')
  await campo(page).press('Enter')

  await expect(campo(page)).toHaveCount(0)
  await expect(buscar(page)).toBeFocused()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('ZZ Mesa 7')
  const fila = filas(page).filter({ hasText: 'ZZ Mesa 7' })
  await expect(fila).toHaveCount(1)
  await expect(fila).toHaveAttribute('aria-current', 'true')
  await expect(fila).toHaveAttribute('data-nueva', '1')
  // La etiqueta queda en la DB al crear, sin esperar al primer plato.
  await expect.poll(() => conEtiqueta('ZZ Mesa 7'), { timeout: 10_000 }).toBe(1)
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-nueva-creada-1440.png') })

  await agregar(page, 'smash', 'Smash Burger')
  await page.getByTestId('cuenta-cobrar').click()
  const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
  await expect(dialog).toBeVisible({ timeout: 5_000 })
  await dialog.getByText('Efectivo USD').click()
  await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
  await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('cuentas-cobradas')).toContainText('ZZ Mesa 7', { timeout: 15_000 })
  await expect.poll(() => conEtiqueta('ZZ Mesa 7')).toBe(0)
})

test('A02 — Nueva → Enter vacío: cuenta sin etiqueta; al poner en espera pide la etiqueta (regla actual)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  await page.getByTestId('cuentas-nueva').click()
  await campo(page).press('Enter')
  await expect(campo(page)).toHaveCount(0)
  await expect(buscar(page)).toBeFocused()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('Sin etiqueta')
  await agregar(page, 'smash', 'Smash Burger')
  await page.getByRole('button', { name: 'En espera' }).click()
  await expect(page.getByTestId('cuenta-etiqueta')).toBeVisible()
  await expect(page.getByText('Ponle una etiqueta: mesa, nombre o «Para llevar».')).toBeVisible()
  // Y al pulsar Nueva con esa cuenta con platos y sin nombre, también la pide antes (exigirEtiqueta).
  await page.getByTestId('cuenta-etiqueta').fill('ZZ Barra')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(filas(page).filter({ hasText: 'ZZ Barra' })).toHaveCount(1)
})

test('A03 — Nueva → Esc: no se crea nada', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  await expect.poll(borradores).toBeGreaterThan(0)
  const antes = borradores()
  await page.getByTestId('cuentas-nueva').click()
  await campo(page).fill('ZZ Nunca')
  await campo(page).press('Escape')
  await expect(campo(page)).toHaveCount(0)
  await expect(page.getByTestId('modo-caja')).toBeVisible() // Esc no saca de la caja
  await page.waitForTimeout(800)
  expect(borradores()).toBe(antes)
  expect(conEtiqueta('ZZ Nunca')).toBe(0)
})

test('A04 — etiqueta repetida: aviso en línea y abrir la existente, sin duplicado', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  await page.getByTestId('cuentas-nueva').click()
  await campo(page).fill('ZZ Mesa 4')
  await campo(page).press('Enter')
  await agregar(page, 'smash', 'Smash Burger')
  await expect.poll(() => conEtiqueta('ZZ Mesa 4')).toBe(1)

  await page.getByTestId('cuentas-nueva').click()
  await campo(page).fill('zz mesa 4')
  await campo(page).press('Enter')
  const aviso = page.getByTestId('nueva-cuenta-repetida')
  await expect(aviso).toContainText('Ya hay una cuenta abierta «ZZ Mesa 4»')
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-nueva-repetida-1440.png') })
  await page.getByTestId('nueva-cuenta-abrir').click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('ZZ Mesa 4')
  await expect(page.getByTestId('cuenta-lineas')).toContainText('Smash Burger')
  await page.waitForTimeout(800)
  expect(conEtiqueta('ZZ Mesa 4')).toBe(1)
})

test('A05 — la tecla N abre el campo; dentro de un input no', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  await buscar(page).click()
  await page.keyboard.press('n')
  await expect(campo(page)).toHaveCount(0)
  await expect(buscar(page)).toHaveValue('n')
  await buscar(page).fill('')
  await soltarFoco(page)
  await page.keyboard.press('n')
  await expect(campo(page)).toBeFocused()
  await expect(page.getByTestId('cuentas-nueva')).toHaveAttribute('title', 'Nueva cuenta (tecla N)')
  await page.keyboard.press('Escape')
  await expect(campo(page)).toHaveCount(0)
})

test('A06 — «Para llevar» crea la cuenta etiquetada con un toque', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  await page.getByTestId('cuentas-nueva').click()
  await page.getByTestId('nueva-cuenta').getByRole('button', { name: 'Para llevar' }).click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('Para llevar')
  await expect.poll(() => conEtiqueta('Para llevar')).toBe(1)
})

/* ── Tableta y teléfono ── */

for (const [ancho, alto] of [[768, 1024], [390, 844]] as const) {
  test(`M${ancho} — mismo flujo en ${ancho}px: el campo se ve con el teclado y la cuenta nace etiquetada`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await abrirCaja(page)
    if (ancho < 768) await page.getByTestId('tab-cuentas').click()
    else await page.getByTestId('boton-cuentas').click()
    await page.getByTestId('cuentas-nueva').click()
    await expect(campo(page)).toBeFocused()
    await expect(campo(page)).toBeInViewport()
    // Teclado virtual del teléfono: la mitad inferior de la pantalla queda tapada; el campo sigue en la mitad de arriba.
    const caja = await campo(page).boundingBox()
    expect(caja && caja.y + caja.height).toBeLessThan(alto / 2)
    const nombre = `ZZ Mesa ${ancho}`
    await campo(page).fill(nombre)
    await page.screenshot({ path: path.join(CAPTURAS, `modo-caja-nueva-campo-${ancho}.png`) })
    await campo(page).press('Enter')
    await expect(buscar(page)).toBeVisible()
    await expect(buscar(page)).toBeFocused()
    await expect.poll(() => conEtiqueta(nombre), { timeout: 10_000 }).toBe(1)
    if (ancho < 768) await page.getByTestId('tab-cuenta').click()
    await expect(page.getByTestId('cuenta-titulo')).toHaveText(nombre)
    const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(desborde).toBeLessThanOrEqual(0)
    await page.screenshot({ path: path.join(CAPTURAS, `modo-caja-nueva-creada-${ancho}.png`) })
  })
}
