/**
 * Modo Caja restaurante 2.0 — el POS con lista de cuentas en vez de pestañas (rama feat/pos-modo-caja).
 * Corre en su tenant propio "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts): lo crea si falta, siembra un menú de
 * hamburguesería con un producto "Extra" (Huevo, Queso), abre su caja y al final borra todo lo suyo.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/pos-modo-caja.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, seedPedidoWeb, setModo, type CajaTenant } from './helpers/modo-caja'
import {
  agruparExtras, corregirPalabra, distanciaOSA, edadCuenta, maxOpenTicketsFor, tipoServicio, vocabularioDe,
} from '../src/lib/pos-modo-cuentas'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let t: CajaTenant
let abriCaja = false
const CAPTURAS = path.join(__dirname, '__capturas__')

test.beforeAll(async () => {
  t = ensureCajaTenant()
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
  if (process.env.KEEP_CAJA === '1') return // depuración: deja los datos para mirarlos a mano
  purgeCajaTenant(t.businessId)
  setModo(t.businessId, false)
})

test.beforeEach(async ({ page }) => { await loginCaja(page, t) })

/* ── helpers de página ── */

const buscar = (page: Page) => page.getByTestId('caja-buscar')
const filas = (page: Page) => page.getByTestId('cuenta-fila')

async function abrirCaja(page: Page): Promise<void> {
  limpiarSinEtiqueta()
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
  await expect(buscar(page)).toBeVisible()
}

async function agregar(page: Page, texto: string, producto: string): Promise<void> {
  await buscar(page).fill(texto)
  const card = page.getByTestId('caja-producto').filter({ hasText: producto }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
  await expect(page.getByTestId('cuenta-lineas')).toContainText(producto)
}

async function enEspera(page: Page, etiqueta: string): Promise<void> {
  await page.getByRole('button', { name: 'En espera' }).click()
  const input = page.getByTestId('cuenta-etiqueta')
  await expect(input).toBeVisible()
  await input.fill(etiqueta)
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(filas(page).filter({ hasText: etiqueta })).toHaveCount(1, { timeout: 10_000 })
}

/** Deja solo las cuentas con etiqueta: la cuenta en curso de un test anterior no debe pedir etiqueta en el siguiente. */
function limpiarSinEtiqueta(): void {
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label IS NULL`).split('\n').filter(Boolean)
  if (ids.length === 0) return
  sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
  sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
}

const draftsEtiquetados = (): number => Number(sql(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label IS NOT NULL`))

/* ── Lógica pura ── */

test('L01 — reglas puras: tope, envejecimiento, extras, tipeo', () => {
  expect(maxOpenTicketsFor({ max_open_tickets: 5, settings: {} })).toBe(5)
  expect(maxOpenTicketsFor({ max_open_tickets: 5, settings: { pos_modo_cuentas: true } })).toBe(50)
  expect(edadCuenta(29)).toBe('normal')
  expect(edadCuenta(35)).toBe('ambar')
  expect(edadCuenta(65)).toBe('rojo')
  expect(tipoServicio('Para llevar')).toBe('Para llevar')
  expect(tipoServicio('Mesa 4')).toBe('Local')
  expect(distanciaOSA('smahs', 'smash')).toBe(1)
  const vocab = vocabularioDe(['Smash Burger', 'Beef Burger', 'Coca Cola'])
  expect(corregirPalabra('smahs', vocab)).toBe('smash')
  expect(corregirPalabra('smsh', vocab)).toBeNull() // 4 letras: sin tolerancia
  const g = agruparExtras([{ product_name: 'Smash Burger' }, { product_name: 'Extra' }, { product_name: 'Coca Cola' }])
  expect(g.map(x => [x.plato.product_name, x.extras.length])).toEqual([['Smash Burger', 1], ['Coca Cola', 0]])
})

/* ── Regresión: apagado = POS de siempre ── */

test('R01 — con el interruptor apagado el POS sigue con pestañas', async ({ page }) => {
  setModo(t.businessId, false)
  try {
    await page.goto('/pos')
    await expect(page.getByRole('tablist', { name: 'Tickets abiertos' })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('modo-caja')).toHaveCount(0)
    await expect(page.getByPlaceholder('Buscar producto o código...')).toBeVisible()
    const cuentas = await page.request.get('/api/pos/cuentas')
    expect(cuentas.status()).toBe(404)
  } finally {
    setModo(t.businessId, true)
  }
})

/* ── Cuentas en espera ── */

test('C01 — "En espera" sin etiqueta no guarda; 8 cuentas con etiqueta se ven en la lista, sin pestañas', async ({ page }) => {
  await abrirCaja(page)
  await expect(page.getByRole('tablist', { name: 'Tickets abiertos' })).toHaveCount(0)

  await agregar(page, 'smash', 'Smash Burger')
  const antes = draftsEtiquetados()
  await page.getByRole('button', { name: 'En espera' }).click()
  await expect(page.getByText('Ponle una etiqueta: mesa, nombre o «Para llevar».')).toBeVisible()
  await page.getByRole('button', { name: 'Guardar' }).click() // vacío: sigue pidiendo etiqueta
  await expect(page.getByTestId('cuenta-etiqueta')).toBeVisible()
  await expect(filas(page)).toHaveCount(0)
  expect(draftsEtiquetados()).toBe(antes)

  await page.getByTestId('cuenta-etiqueta').fill('Mesa 1')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(filas(page).filter({ hasText: 'Mesa 1' })).toHaveCount(1)

  for (let i = 2; i <= 8; i++) {
    await agregar(page, i % 2 === 0 ? 'coca' : 'papas', i % 2 === 0 ? 'Coca Cola' : 'Papas Rústicas')
    await enEspera(page, `Mesa ${i}`)
  }
  await expect(filas(page)).toHaveCount(8)
  await expect(page.getByRole('tablist', { name: 'Tickets abiertos' })).toHaveCount(0)
  // Persistido: 8 borradores con etiqueta y ninguno "Genérico $0" con etiqueta vacía.
  await expect.poll(draftsEtiquetados, { timeout: 10_000 }).toBe(8)

  await page.reload()
  await expect(filas(page)).toHaveCount(8, { timeout: 20_000 })
})

test('C02 — envejecimiento: 35 min ámbar; 65 min rojo con aviso', async ({ page }) => {
  sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 35 MINUTE WHERE business_id=${t.businessId} AND status='draft' AND draft_label='Mesa 1'`)
  sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 65 MINUTE WHERE business_id=${t.businessId} AND status='draft' AND draft_label='Mesa 2'`)
  await abrirCaja(page)
  const m1 = filas(page).filter({ hasText: 'Mesa 1' })
  const m2 = filas(page).filter({ hasText: 'Mesa 2' })
  await expect(m1).toHaveAttribute('data-edad', 'ambar', { timeout: 20_000 })
  await expect(m2).toHaveAttribute('data-edad', 'rojo')
  await expect(m2).toContainText('Sin cobrar hace más de 1 h')
  await expect(filas(page).filter({ hasText: 'Mesa 3' })).toHaveAttribute('data-edad', 'normal')
  // La más vieja va arriba.
  await expect(filas(page).first()).toContainText('Mesa 2')
})

test('C03 — un pedido web pendiente aparece en "Por cobrar" y se abre en el panel', async ({ page }) => {
  const smash = Number(sql(`SELECT id FROM products WHERE business_id=${t.businessId} AND name='Smash Burger'`))
  const numero = seedPedidoWeb(t.businessId, smash)
  await abrirCaja(page)
  const fila = page.getByTestId('cuentas-por-cobrar').getByRole('button').filter({ hasText: numero })
  await expect(fila).toBeVisible({ timeout: 20_000 })
  await expect(fila).toContainText('Validar pago móvil')
  await fila.click()
  await expect(page.getByTestId('panel-cuenta')).toContainText(`Pedido web #${numero}`)
  await expect(page.getByTestId('validar-pago')).toBeVisible()
})

/* ── Búsqueda ── */

test('B01 — «huevo» es un extra y se agrupa bajo el plato anterior', async ({ page }) => {
  await abrirCaja(page)
  await agregar(page, 'smash', 'Smash Burger')
  await buscar(page).fill('huevo')
  const aviso = page.getByTestId('aviso-extra')
  await expect(aviso).toContainText('«huevo» es un extra · se suma a la línea seleccionada', { timeout: 10_000 })
  await aviso.getByRole('button', { name: /Huevo/ }).click()
  const linea = page.getByTestId('cuenta-linea').filter({ hasText: 'Smash Burger' })
  await expect(linea.getByTestId('cuenta-extra')).toContainText('Huevo')
  await expect(page.getByTestId('cuenta-linea')).toHaveCount(1) // el extra no es una línea propia
  await expect(page.getByTestId('cuenta-total')).toHaveText('$9.00')
})

test('B02 — sinónimo del negocio y error de tipeo', async ({ page }) => {
  await abrirCaja(page)
  await buscar(page).fill('beff')
  await expect(page.getByTestId('caja-producto').filter({ hasText: 'Beef Burger' })).toBeVisible({ timeout: 10_000 })
  await buscar(page).fill('smahs')
  await expect(page.getByTestId('caja-producto').filter({ hasText: 'Smash Burger' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Mostrando resultados para «smash»')).toBeVisible()
})

/* ── Cobro ── */

test('P01 — cobrar una cuenta: pasa a "Cobradas hoy" con su método y el total del día sube', async ({ page }) => {
  await abrirCaja(page)
  const totalAntes = await page.getByTestId('cobradas-total').innerText()
  await filas(page).filter({ hasText: 'Mesa 3' }).click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('Mesa 3')
  await page.getByTestId('cuenta-cobrar').click()
  const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
  await expect(dialog).toBeVisible({ timeout: 5_000 })
  await dialog.getByText('Efectivo USD').click()
  await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
  await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')

  const cobradas = page.getByTestId('cuentas-cobradas')
  await expect(cobradas).toContainText('Mesa 3', { timeout: 15_000 })
  await expect(cobradas).toContainText('Efectivo USD')
  await expect(page.getByTestId('cobradas-total')).not.toHaveText(totalAntes)
  await expect(filas(page).filter({ hasText: 'Mesa 3' })).toHaveCount(0)
  expect(Number(sql(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='paid'`))).toBe(1)
})

/* ── Capturas ── */

for (const [ancho, alto] of [[1920, 1080], [1440, 900], [1024, 768], [768, 1024], [390, 844]] as const) {
  test(`V${ancho} — captura a ${ancho}px sin desborde horizontal`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await abrirCaja(page)
    await agregar(page, 'smash', 'Smash Burger')
    await buscar(page).fill('huevo')
    await page.getByTestId('aviso-extra').getByRole('button', { name: /Huevo/ }).click()
    if (ancho < 768) {
      await expect(page.getByTestId('tab-cuenta')).toContainText('$9.00')
    }
    await buscar(page).fill('')
    await page.getByRole('button', { name: 'Todo', exact: true }).click() // la grilla completa en la captura
    const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(desborde).toBeLessThanOrEqual(0)
    // La barra de modos tampoco se corta: todo su contenido cabe en su ancho.
    const barra = await page.getByTestId('modo-caja').locator('header').evaluate(el => el.scrollWidth - el.clientWidth)
    expect(barra).toBeLessThanOrEqual(0)
    await page.screenshot({ path: path.join(CAPTURAS, `modo-caja-${ancho}.png`) })
    if (ancho >= 768 && ancho < 1280) {
      await page.getByTestId('boton-cuentas').click()
      await expect(page.getByRole('region', { name: 'Cuentas de hoy' })).toBeVisible()
      await page.waitForTimeout(450) // el panel termina de deslizar (300 ms)
      await page.screenshot({ path: path.join(CAPTURAS, `modo-caja-${ancho}-cuentas.png`) })
    }
    if (ancho < 768) {
      // El indicador del servidor de desarrollo (nextjs-portal) tapa la esquina inferior izquierda: se despacha el toque.
      await page.getByTestId('tab-cuenta').dispatchEvent('click')
      await page.screenshot({ path: path.join(CAPTURAS, `modo-caja-${ancho}-cuenta.png`) })
      await page.getByTestId('tab-cuentas').dispatchEvent('click')
      await page.screenshot({ path: path.join(CAPTURAS, `modo-caja-${ancho}-cuentas.png`) })
    }
  })
}
