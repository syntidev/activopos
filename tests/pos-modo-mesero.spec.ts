/**
 * Modo mesero en tableta (rama feat/modo-mesero). El mesero abre la cuenta, agrega platos, anota y marcha; NO cobra. Usa las
 * MISMAS cuentas del Modo Caja: lo que abre en la tableta aparece en "Cuentas de hoy" de la caja en su ciclo de refresco.
 * Corre en el tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts) con un usuario mesero ZZ. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/pos-modo-mesero.spec.ts
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { request as pwRequest, type APIRequestContext } from '@playwright/test'
import { SignJWT } from 'jose'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 150_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const MESERO_EMAIL = 'zzcaja-mesero@example.test'
/** Ciclo de refresco de la caja (REFRESCO_MS en ModoCaja.tsx) y de la tableta (REFRESCO_MESERO_MS), con margen. */
const CICLO_CAJA_MS = 40_000
const CICLO_TABLETA_MS = 25_000

let t: CajaTenant
let meseroId = 0
let menu: Menu
let abriCaja = false

const one = (q: string): string => sql(q).split('\n')[0] ?? ''

function settings(modoMesero: boolean): void {
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='${JSON.stringify({ pos_modo_cuentas: true, pos_modo_mesero: modoMesero })}' WHERE id=${t.businessId}`)
}

async function tokenMesero(): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId: meseroId, businessId: t.businessId, role: 'mesero', name: 'ZZ Mesero Luis' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function apiMesero(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await tokenMesero()}` } })
}
async function tableta(browser: Browser, viewport: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport, hasTouch: true })
  await ctx.addCookies([{ name: 'activopos_session', value: await tokenMesero(), url: BASE }])
  return { ctx, page: await ctx.newPage() }
}

function limpiarBorradores(): void {
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
  if (ids.length === 0) return
  sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
  sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
}

const draftDe = (etiqueta: string): number => Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='${etiqueta}' LIMIT 1`) || 0)

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  purgeCajaTenant(t.businessId)
  settings(true)
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${t.businessId}, 'ZZ Mesero Luis', '${MESERO_EMAIL}', '!no-login', 'mesero', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${MESERO_EMAIL}')`)
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  // Solo en ZZ: hamburguesas y acompañantes van a cocina.
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${t.businessId} AND name IN ('Hamburguesas','Acompañantes')`)
  abriCaja = await openOwnCashRegister(api)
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
  sql(`DELETE FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`)
  settings(false)
})

/* ── helpers de pantalla ── */

async function abrirMesero(page: Page): Promise<void> {
  await page.goto('/mesero')
  await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
}

async function nuevaCuenta(page: Page, etiqueta: string): Promise<void> {
  const boton = page.getByTestId('mesero-nueva')
  if (!(await boton.isVisible())) await page.getByTestId('mesero-boton-cuentas').click()
  await boton.click()
  await page.getByTestId('nueva-cuenta-etiqueta').fill(etiqueta)
  await page.getByTestId('nueva-cuenta-crear').click()
  await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(etiqueta)
}

async function agregar(page: Page, texto: string, producto: string): Promise<void> {
  await page.getByTestId('caja-buscar').fill(texto)
  const card = page.getByTestId('caja-producto').filter({ hasText: producto }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
  await expect(page.getByTestId('mesero-lineas')).toContainText(producto)
}

/** Marchar abre el respaldo del navegador (sin QZ en la nube): devuelve el texto de cada papel. */
async function marcharYLeer(page: Page): Promise<string[]> {
  const popup = page.waitForEvent('popup', { timeout: 20_000 })
  await page.getByTestId('mesero-marchar').click()
  const w = await popup
  await w.waitForLoadState()
  const papeles = await w.locator('pre[data-papel]').allInnerTexts()
  await w.close()
  return papeles
}

async function abrirCajaPos(page: Page): Promise<void> {
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
}

/* ── Flujo completo: tableta → caja → cobro → la tableta la suelta ── */

test('M01 — el mesero crea "ZZ Mesa 3", agrega 2 platos con nota y marcha; la caja (otra sesión, ya abierta) la ve sola con sus 2 platos', async ({ browser, page }) => {
  limpiarBorradores()
  // La caja ya está abierta ANTES de que el mesero empiece: la cuenta debe aparecer sin recargar a mano.
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  await abrirCajaPos(page)

  const { ctx, page: tab } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await abrirMesero(tab)
    // El rol mesero no ve cobros: ni Cobrar ni Separar en ninguna parte de su pantalla.
    await expect(tab.getByText('Cobrar', { exact: false })).toHaveCount(0)
    await nuevaCuenta(tab, 'ZZ Mesa 3')
    await agregar(tab, 'smash', 'Smash Burger')
    await agregar(tab, 'papas', 'Papas Rústicas')
    // Nota de cocina en la hamburguesa.
    await tab.getByTestId('mesero-linea').filter({ hasText: 'Smash Burger' }).getByTestId('mesero-nota').click()
    await tab.getByTestId('mesero-nota-campo').fill('sin cebolla')
    await tab.getByTestId('mesero-nota-guardar').click()
    await expect(tab.getByTestId('mesero-linea-nota')).toHaveText('sin cebolla')
    await expect(tab.getByTestId('mesero-total')).toHaveText(/11[.,]50/)
    // "Mis cuentas" la cuenta desde el primer momento (el alta devuelve quién la abrió).
    await expect(tab.getByTestId('mesero-filtro-mias')).toContainText('1')
    await tab.waitForTimeout(400)
    await tab.screenshot({ path: path.join(CAPTURAS, 'modo-mesero-cuenta-1194x834.png') })

    const [comanda] = await marcharYLeer(tab)
    expect(comanda).toMatch(/ZZ MESA 3|ZZ Mesa 3/)
    expect(comanda).toContain('SMASH BURGER')
    expect(comanda).toContain('sin cebolla')
    expect(comanda).not.toMatch(/\$\s?\d/) // la comanda no lleva precios
    await expect(tab.getByTestId('mesero-marchado')).toContainText('Marchado 1 vez')
    await expect(tab.getByTestId('mesero-marchar')).toBeDisabled()

    // DB: el mismo borrador del Modo Caja, abierto por el mesero, con sus 2 líneas y la nota.
    const id = draftDe('ZZ Mesa 3')
    expect(id).toBeGreaterThan(0)
    expect(one(`SELECT cashier_id FROM sales WHERE id=${id}`)).toBe(String(meseroId))
    expect(one(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${id}`)).toBe('2')
    expect(one(`SELECT nota FROM sale_items WHERE sale_id=${id} AND product_id=${menu.smash}`)).toBe('sin cebolla')

    // Caja: aparece sola en su ciclo de refresco (≤30 s), con el ícono de tableta, y al abrirla trae los 2 platos y la nota.
    const fila = page.getByTestId('cuenta-fila').filter({ hasText: 'ZZ Mesa 3' })
    await expect(fila).toHaveCount(1, { timeout: CICLO_CAJA_MS })
    await expect(fila.getByTestId('cuenta-tableta')).toBeVisible()
    await expect(fila).toContainText('2 platos')
    await fila.click()
    await expect(page.getByTestId('cuenta-titulo')).toHaveText('ZZ Mesa 3')
    await expect(page.getByTestId('cuenta-meta')).toContainText('ZZ Mesero Luis') // quién la abrió, no quién la mira
    await expect(page.getByTestId('cuenta-linea')).toHaveCount(2)
    await expect(page.getByTestId('cuenta-linea-nota')).toHaveText('sin cebolla')
    await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado 1 vez')
    await page.screenshot({ path: path.join(CAPTURAS, 'modo-mesero-caja-1440.png') })
  } finally {
    await ctx.close()
  }
})

test('M02 — "Pedir la cuenta" en la tableta pone el badge en la caja (arriba); la cajera cobra y la cuenta sale de la tableta', async ({ browser, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  // Otra cuenta de la caja, más vieja, para comprobar que "Pide la cuenta" sube arriba.
  const api = await apiCaja(t)
  expect((await api.post('/api/pos/drafts', { data: { label: 'ZZ Barra', items: [{ product_id: menu.coca, quantity: 1 }] } })).status()).toBe(201)
  await api.dispose()
  sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 20 MINUTE WHERE business_id=${t.businessId} AND draft_label='ZZ Barra'`)
  await abrirCajaPos(page)

  const { ctx, page: tab } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await abrirMesero(tab)
    await tab.getByTestId('mesero-filtro-todas').click()
    await tab.getByTestId('mesero-cuenta-fila').filter({ hasText: 'ZZ Mesa 3' }).click()
    await expect(tab.getByTestId('mesero-cuenta-titulo')).toHaveText('ZZ Mesa 3')
    await tab.getByTestId('mesero-pedir-cuenta').click()
    await expect(tab.getByTestId('mesero-cuenta-pedida')).toBeVisible()
    await expect.poll(() => one(`SELECT pide_cuenta_at IS NOT NULL FROM sales WHERE id=${draftDe('ZZ Mesa 3')}`)).toBe('1')

    // Caja: badge "Pide la cuenta" y la fila primera de la lista, aunque ZZ Barra es más vieja.
    const fila = page.getByTestId('cuenta-fila').filter({ hasText: 'ZZ Mesa 3' })
    await expect(fila.getByTestId('cuenta-pide')).toBeVisible({ timeout: CICLO_CAJA_MS })
    await expect(page.getByTestId('cuenta-fila').first()).toContainText('ZZ Mesa 3')
    await page.screenshot({ path: path.join(CAPTURAS, 'modo-mesero-caja-pide-1440.png') })

    // La cajera cobra.
    await fila.click()
    await expect(page.getByTestId('cuenta-linea')).toHaveCount(2)
    await page.getByTestId('cuenta-cobrar').click()
    const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
    await expect(dialog).toBeVisible({ timeout: 5_000 })
    await dialog.getByText('Efectivo USD').click()
    await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => draftDe('ZZ Mesa 3'), { timeout: 10_000 }).toBe(0)
    // La venta cobrada lleva las 2 líneas del mesero.
    const venta = one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='paid' ORDER BY id DESC LIMIT 1`)
    expect(one(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${venta}`)).toBe('2')

    // Tableta: la cuenta cobrada sale sola en su ciclo de refresco.
    await expect(tab.getByTestId('mesero-cuenta-fila').filter({ hasText: 'ZZ Mesa 3' })).toHaveCount(0, { timeout: CICLO_TABLETA_MS })
    await expect(tab.getByTestId('mesero-cuenta-titulo')).toHaveCount(0)
  } finally {
    await ctx.close()
  }
})

test('M03 — rol mesero: 403 en ventas, caja, reportes y configuración; productos sin costo; no borra ni anula lo marchado', async () => {
  const api = await apiMesero()
  try {
    for (const [metodo, ruta] of [
      ['GET', '/api/sales'], ['POST', '/api/sales'], ['GET', '/api/cash/status'], ['POST', '/api/cash/open'],
      ['GET', '/api/reports/sales'], ['GET', '/api/config/business'], ['PATCH', '/api/config/business'], ['GET', '/api/pos/cuentas'],
      ['GET', '/api/users'], ['GET', '/api/finanzas/resumen'],
    ] as const) {
      const r = metodo === 'GET' ? await api.get(ruta) : metodo === 'POST' ? await api.post(ruta, { data: {} }) : await api.patch(ruta, { data: {} })
      expect(r.status(), `${metodo} ${ruta}`).toBe(403)
    }
    // Productos: le llegan, pero sin costo (ni en la lista ni en la búsqueda ni en las variantes).
    const lista = await (await api.get('/api/products?available=true')).json() as { products: Array<{ cost_per_unit_usd: number | null; profit_usd: number | null }> }
    expect(lista.products.length).toBeGreaterThan(0)
    expect(lista.products.every(p => p.cost_per_unit_usd === null && p.profit_usd === null)).toBe(true)
    const busqueda = await (await api.get('/api/products/search?q=smash')).json() as { products: Array<{ cost_per_unit_usd: number | null }> }
    expect(busqueda.products.length).toBeGreaterThan(0)
    expect(busqueda.products.every(p => p.cost_per_unit_usd === null)).toBe(true)
    const variantes = await (await api.get(`/api/products/${menu.extra}/variants`)).json() as { variants: Array<{ cost_usd: number | null }> }
    expect(variantes.variants.every(v => v.cost_usd === null)).toBe(true)

    // Sin etiqueta no abre (la cuenta no se compartiría con la caja); con etiqueta, sí. Sus borradores no traen costo.
    expect((await api.post('/api/pos/drafts', { data: { items: [] } })).status()).toBe(400)
    const creada = await api.post('/api/pos/drafts', { data: { label: 'ZZ Mesa 9', items: [{ product_id: menu.smash, quantity: 2 }] } })
    expect(creada.status()).toBe(201)
    const draft = (await creada.json() as { draft: { id: number; items: Array<Record<string, unknown>> } }).draft
    expect(draft.items.every(i => !('cost_per_unit_usd' in i))).toBe(true)
    const listaDrafts = await (await api.get('/api/pos/drafts')).json() as { drafts: Array<{ items: Array<Record<string, unknown>> }> }
    expect(listaDrafts.drafts.every(d => d.items.every(i => !('cost_per_unit_usd' in i)))).toBe(true)

    // Dinero: ni precio manual, ni descuento, ni borrar la cuenta, ni imprimir la cuenta, ni anular.
    expect((await api.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [{ product_id: menu.smash, quantity: 2, unit_price_override: 1 }] } })).status()).toBe(403)
    // 400 desde la certificación del POS: el esquema de borradores rechaza todo discount_usd > 0 antes del chequeo de rol (403). Ambos = rechazado.
    expect([400, 403]).toContain((await api.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [{ product_id: menu.smash, quantity: 2, discount_usd: 1 }] } })).status())
    expect((await api.delete(`/api/pos/drafts/${draft.id}`)).status()).toBe(403)
    expect((await api.post(`/api/pos/cuentas/${draft.id}/comanda`, { data: { accion: 'cuenta', items: [] } })).status()).toBe(403)
    expect((await api.post(`/api/pos/cuentas/${draft.id}/comanda`, { data: { accion: 'anular', etiqueta: 'ZZ Mesa 9' } })).status()).toBe(403)

    // Marcha 2 y luego intenta bajar a 1: lo marchado no se baja desde la tableta (ni guardando ni marchando).
    const m = await api.post(`/api/pos/cuentas/${draft.id}/comanda`, { data: { accion: 'marchar', etiqueta: 'ZZ Mesa 9', items: [{ product_id: menu.smash, quantity: 2 }] } })
    expect(m.status()).toBe(200)
    expect((await api.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [{ product_id: menu.smash, quantity: 1 }] } })).status()).toBe(403)
    expect((await api.post(`/api/pos/cuentas/${draft.id}/comanda`, { data: { accion: 'marchar', etiqueta: 'ZZ Mesa 9', items: [{ product_id: menu.smash, quantity: 1 }] } })).status()).toBe(403)
    // Subir sí: 3 platos guardan bien.
    expect((await api.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [{ product_id: menu.smash, quantity: 3, nota: 'bien cocida' }] } })).status()).toBe(200)

    // Pedir la cuenta: sí (y la marca queda en la DB).
    expect((await api.post(`/api/pos/cuentas/${draft.id}/pedir-cuenta`, { data: { pide: true } })).status()).toBe(200)
    expect(one(`SELECT pide_cuenta_at IS NOT NULL FROM sales WHERE id=${draft.id}`)).toBe('1')
  } finally {
    await api.dispose()
  }
})

test('M04 — rol mesero: cualquier pantalla lo lleva a /mesero; su menú no tiene caja, cobro ni configuración', async ({ browser }) => {
  const { ctx, page: tab } = await tableta(browser, { width: 1194, height: 834 })
  try {
    for (const ruta of ['/pos', '/caja', '/reportes', '/configuracion', '/escritorio']) {
      await tab.goto(ruta)
      await expect(tab).toHaveURL(/\/mesero$/)
    }
    await expect(tab.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
    // Shell mínimo: sin barra lateral del negocio ni enlaces a caja, ventas, reportes o configuración.
    await expect(tab.getByRole('navigation', { name: 'Menú principal' })).toHaveCount(0)
    for (const texto of ['Punto de Venta', 'Caja', 'Reportes', 'Configuración', 'Cobrar']) {
      await expect(tab.getByRole('link', { name: texto })).toHaveCount(0)
      await expect(tab.getByRole('button', { name: new RegExp(`^${texto}`) })).toHaveCount(0)
    }
  } finally {
    await ctx.close()
  }
})

test('M05 — capturas en tableta vertical 820×1180: Cuentas desliza y la cuenta se toma igual', async ({ browser }) => {
  const { ctx, page: tab } = await tableta(browser, { width: 820, height: 1180 })
  try {
    await abrirMesero(tab)
    // Sin cuenta abierta: Productos y el panel vacío; las cuentas en el panel deslizable.
    await tab.getByTestId('mesero-boton-cuentas').click()
    await expect(tab.getByTestId('mesero-nueva')).toBeVisible()
    await tab.screenshot({ path: path.join(CAPTURAS, 'modo-mesero-vertical-cuentas-820x1180.png') })
    await tab.getByTestId('mesero-nueva').click()
    await tab.getByTestId('nueva-cuenta-etiqueta').fill('ZZ Terraza 2')
    await tab.getByTestId('nueva-cuenta-crear').click()
    await expect(tab.getByTestId('mesero-cuenta-titulo')).toHaveText('ZZ Terraza 2')
    await agregar(tab, 'beef', 'Beef Burger')
    await agregar(tab, 'coca', 'Coca Cola')
    // Sin desborde horizontal.
    expect(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(tab.getByTestId('mesero-total')).toHaveText(/11[.,]50/)
    await tab.waitForTimeout(400) // la línea nueva y el total terminan de entrar
    await tab.screenshot({ path: path.join(CAPTURAS, 'modo-mesero-vertical-820x1180.png') })
    await expect.poll(() => one(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${draftDe('ZZ Terraza 2')}`), { timeout: 10_000 }).toBe('2')
  } finally {
    await ctx.close()
  }
})

test('M08 — capturas: cajero en /mesero (panel, oscuro) a 1194 y teléfono 390 sin desborde; el rol mesero en 390', async ({ browser, page }) => {
  // Admin/cajero: la misma pantalla dentro del panel (barra lateral plegada), en modo oscuro.
  await page.setViewportSize({ width: 1194, height: 834 })
  await loginCaja(page, t)
  await abrirMesero(page)
  await page.getByTestId('mesero-filtro-todas').click()
  await page.getByTestId('mesero-cuenta-fila').filter({ hasText: 'ZZ Terraza 2' }).click()
  await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText('ZZ Terraza 2')
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  // Abierta desde la caja (otra pantalla): la hamburguesa todavía no se marchó.
  await expect(page.getByTestId('mesero-marchar')).toHaveText(/Marchar 1/)
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-mesero-panel-oscuro-1194x834.png') })

  const { ctx, page: tel } = await tableta(browser, { width: 390, height: 844 })
  try {
    await abrirMesero(tel)
    await tel.getByTestId('mesero-filtro-todas').click()
    await tel.getByTestId('mesero-cuenta-fila').filter({ hasText: 'ZZ Terraza 2' }).click()
    await tel.getByRole('button', { name: /ZZ Terraza 2 ·/ }).click()
    await expect(tel.getByTestId('mesero-cuenta-titulo')).toHaveText('ZZ Terraza 2')
    await expect(tel.getByTestId('mesero-marchar')).toHaveText(/Marchar 1/)
    expect(await tel.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await tel.waitForTimeout(400)
    await tel.screenshot({ path: path.join(CAPTURAS, 'modo-mesero-telefono-390.png') })
    // Controles táctiles de la cuenta: 44 px o más.
    const altos = await tel.getByTestId('mesero-panel-cuenta').locator('button:visible').evaluateAll(bs => bs.map(b => Math.round(b.getBoundingClientRect().height)))
    expect(Math.min(...altos)).toBeGreaterThanOrEqual(44)
  } finally {
    await ctx.close()
  }
})

test('M06 — con el interruptor apagado /mesero da 404 y no está en el menú (admin); la API de pedir la cuenta tampoco existe', async ({ page }) => {
  settings(false)
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await loginCaja(page, t)
    const r = await page.goto('/mesero')
    expect(r?.status()).toBe(404)
    await page.goto('/escritorio')
    await expect(page.getByRole('navigation', { name: 'Menú principal' })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('link', { name: 'Modo mesero' })).toHaveCount(0)
    const api = await apiMesero()
    const id = draftDe('ZZ Mesa 9')
    expect((await api.post(`/api/pos/cuentas/${id}/pedir-cuenta`, { data: { pide: true } })).status()).toBe(404)
    // Y el mesero ya no ve las cuentas del salón (solo las suyas).
    const propias = await (await api.get('/api/pos/drafts')).json() as { drafts: Array<{ draft_label: string | null }> }
    expect(propias.drafts.some(d => d.draft_label === 'ZZ Barra')).toBe(false)
    await api.dispose()
  } finally {
    settings(true)
  }
  // Encendido: el link aparece en el menú del admin.
  await page.goto('/escritorio')
  await expect(page.getByRole('link', { name: 'Modo mesero' })).toBeVisible({ timeout: 30_000 })
})

test('M07 — Configuración › General: el interruptor "Modo mesero en tableta" se ve y se cambia en la UI', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  await page.goto('/configuracion?tab=general')
  const sw = page.getByRole('button', { name: 'Modo mesero en tableta' })
  await expect(sw).toBeVisible({ timeout: 30_000 })
  await expect(sw).toHaveAttribute('aria-pressed', 'true')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => one(`SELECT JSON_EXTRACT(settings, '$.pos_modo_mesero') FROM businesses WHERE id=${t.businessId}`)).toBe('false')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => one(`SELECT JSON_EXTRACT(settings, '$.pos_modo_mesero') FROM businesses WHERE id=${t.businessId}`)).toBe('true')
})
