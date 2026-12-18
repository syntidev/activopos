/**
 * El mesero arma la cuenta (rama feat/mesero-acciones-cuenta, autorizado por Carlos 2026-12-17): separar, partes iguales, mover
 * platos y renombrar desde /mesero, con los MISMOS endpoints del Modo Caja y un interruptor en Configuración (encendido por
 * defecto). Sigue prohibido: cobrar, descontar, cambiar precios y anular lo marchado.
 * Tenant "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts) y, para el aislamiento, "ZZ Caja Ajeno". Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/mesero-acciones-cuenta.spec.ts
 */
import fs from 'fs'
import path from 'path'
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { request as pwRequest, type APIRequestContext } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 150_000 })

const CAPTURAS = path.join(__dirname, '__capturas__', 'mesero-acciones')
const MESERO_EMAIL = 'zzcaja-mesero-acciones@example.test'
const AJENO_SLUG = 'zzcaja-ajeno'
const AJENO_MESERO = 'zzcaja-ajeno-mesero@example.test'

let t: CajaTenant
let meseroId = 0
let ajenoId = 0
let ajenoMeseroId = 0
let menu: Menu
let abriCaja = false

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const num = (q: string): number => Number(one(q) || 0)

function settings(extra: Record<string, unknown> = {}): void {
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='${JSON.stringify({ pos_modo_cuentas: true, pos_modo_mesero: true, ...extra })}' WHERE id=${t.businessId}`)
}

async function token(userId: number, businessId: number, role: 'mesero' | 'admin', name: string): Promise<string> {
  assertCajaTenant(businessId)
  return new SignJWT({ userId, businessId, role, name, onboardingCompleted: true })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function apiMesero(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(meseroId, t.businessId, 'mesero', 'ZZ Mesera Rosa')}` } })
}
async function tableta(browser: Browser, viewport: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport, hasTouch: true })
  await ctx.addCookies([{ name: 'activopos_session', value: await token(meseroId, t.businessId, 'mesero', 'ZZ Mesera Rosa'), url: BASE }])
  return { ctx, page: await ctx.newPage() }
}

function limpiarBorradores(): void {
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
  if (ids.length === 0) return
  sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
  sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
}
const draftDe = (etiqueta: string): number => num(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='${etiqueta}' LIMIT 1`)
/** Total de la cuenta en $ y en Bs, y la suma de sus líneas (lo que la caja cobraría). */
function totales(id: number): { usd: number; bs: number; lineasUsd: number; rate: number } {
  const [usd, bs, rate] = one(`SELECT total_usd, total_bs, rate_used FROM sales WHERE id=${id}`).split('\t').map(Number)
  return { usd, bs, rate, lineasUsd: Number(one(`SELECT COALESCE(SUM(subtotal_usd),0) FROM sale_items WHERE sale_id=${id}`)) }
}

interface Draft { id: number; draft_label: string | null; items: Array<{ id: number; product_id: number; quantity: string | number }> }
async function crearCuenta(api: APIRequestContext, label: string, items: Array<{ product_id: number; quantity: number }>): Promise<Draft> {
  const r = await api.post('/api/pos/drafts', { data: { label, items } })
  expect(r.status(), await r.text()).toBe(201)
  return (await r.json() as { draft: Draft }).draft
}
const itemDe = (d: Draft, productId: number): number => d.items.find(i => i.product_id === productId)!.id

test.beforeAll(async () => {
  fs.mkdirSync(CAPTURAS, { recursive: true })
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  purgeCajaTenant(t.businessId)
  settings()
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${t.businessId}, 'ZZ Mesera Rosa', '${MESERO_EMAIL}', '!no-login', 'mesero', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${MESERO_EMAIL}')`)
  meseroId = num(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`)
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  // La caja (U02) cobra: su turno abierto, solo en ZZ.
  abriCaja = await openOwnCashRegister(api)
  await api.dispose()
  // Solo en ZZ: hamburguesas y acompañantes van a cocina (se marchan).
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${t.businessId} AND name IN ('Hamburguesas','Acompañantes')`)
  // Segundo negocio ZZ, solo para comprobar que un mesero ajeno no ve ni toca estas cuentas.
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT 'ZZ Caja Ajeno', 'zzcaja-ajeno@example.test', '${AJENO_SLUG}', 0, 'ZZ Caja Ajeno', 1, 'pruebas', 'negocio_activo', 'generic',
              '{"pos_modo_cuentas":true,"pos_modo_mesero":true}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${AJENO_SLUG}')`)
  ajenoId = num(`SELECT id FROM businesses WHERE catalog_slug='${AJENO_SLUG}'`)
  assertCajaTenant(ajenoId)
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${ajenoId}, 'ZZ Mesero Ajeno', '${AJENO_MESERO}', '!no-login', 'mesero', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${AJENO_MESERO}')`)
  ajenoMeseroId = num(`SELECT id FROM users WHERE email='${AJENO_MESERO}'`)
})

test.afterAll(async () => {
  if (abriCaja) {
    const api = await apiCaja(t)
    await closeOwnCashRegister(api)
    await api.dispose()
  }
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`)
  if (ajenoId) {
    assertCajaTenant(ajenoId)
    sql(`DELETE FROM activity_logs WHERE business_id=${ajenoId}`)
    sql(`DELETE FROM users WHERE business_id=${ajenoId}`)
    sql(`DELETE FROM businesses WHERE id=${ajenoId}`)
  }
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='{}' WHERE id=${t.businessId}`)
})

/* ── API: las 4 acciones, con la DB y el dinero cuadrando ── */

test('A01 — el mesero separa, mueve un plato, renombra y pide en partes: 200 y los totales $ y Bs cuadran con la cuenta original', async () => {
  limpiarBorradores()
  const api = await apiMesero()
  try {
    // ZZ Mesa 5: 2 smash ($8) + 2 cocas ($2) + 1 papas ($3,50) = $23,50. Se marchan las 2 smash.
    const mesa = await crearCuenta(api, 'ZZ Mesa 5', [{ product_id: menu.smash, quantity: 2 }, { product_id: menu.coca, quantity: 2 }, { product_id: menu.papas, quantity: 1 }])
    const marcha = await api.post(`/api/pos/cuentas/${mesa.id}/comanda`, { data: { accion: 'marchar', etiqueta: 'ZZ Mesa 5', items: [{ product_id: menu.smash, quantity: 2 }] } })
    expect(marcha.status()).toBe(200)
    const antes = totales(mesa.id)
    expect(antes.usd).toBeCloseTo(23.5, 2)

    // 1. Separar: 1 smash + 1 coca salen a "ZZ Mesa 5 · Ana".
    const sep = await api.post(`/api/pos/cuentas/${mesa.id}/separar`, { data: {
      destino: 'nueva', etiqueta: 'ZZ Mesa 5 · Ana',
      lineas: [{ item_id: itemDe(mesa, menu.smash), quantity: 1 }, { item_id: itemDe(mesa, menu.coca), quantity: 1 }],
    } })
    expect(sep.status(), await sep.text()).toBe(200)
    const ana = draftDe('ZZ Mesa 5 · Ana')
    expect(ana).toBeGreaterThan(0)
    expect(one(`SELECT cashier_id FROM sales WHERE id=${ana}`)).toBe(String(meseroId))
    const o1 = totales(mesa.id)
    const d1 = totales(ana)
    expect(o1.usd).toBeCloseTo(13.5, 2)
    expect(d1.usd).toBeCloseTo(10, 2)
    expect(o1.usd + d1.usd).toBeCloseTo(antes.usd, 2)
    for (const x of [o1, d1]) {
      expect(x.lineasUsd).toBeCloseTo(x.usd, 2)
      expect(x.bs).toBeCloseTo(Math.round(x.usd * x.rate * 100) / 100, 2)
    }
    // Lo marchado viajó con la cantidad: 1 smash en cocina en cada cuenta (cocina no lo repite).
    const marchado = (id: number): string => one(`SELECT new_values FROM activity_logs WHERE business_id=${t.businessId} AND model_type='sale' AND model_id=${id} AND action IN ('pos_comanda_marchada','pos_comanda_ajustada') ORDER BY id DESC LIMIT 1`)
    expect(marchado(ana)).toContain(`"${menu.smash}-x"`)
    expect(one(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_cuenta_separada' AND user_id=${meseroId}`)).toBe('1')

    // 2. Mover platos: las papas pasan a ZZ Mesa 5 · Ana (otra cuenta abierta).
    const lista = await (await api.get('/api/pos/drafts')).json() as { drafts: Draft[] }
    const mesaAhora = lista.drafts.find(d => d.id === mesa.id)!
    const mov = await api.post(`/api/pos/cuentas/${mesa.id}/separar`, { data: { destino: { draft_id: ana }, lineas: [{ item_id: itemDe(mesaAhora, menu.papas), quantity: 1 }] } })
    expect(mov.status(), await mov.text()).toBe(200)
    const o2 = totales(mesa.id)
    const d2 = totales(ana)
    expect(o2.usd).toBeCloseTo(10, 2)
    expect(d2.usd).toBeCloseTo(13.5, 2)
    expect(o2.usd + d2.usd).toBeCloseTo(antes.usd, 2)
    expect(num(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${ana} AND product_id=${menu.papas}`)).toBe(1)

    // 3. Renombrar: ZZ Mesa 5 → ZZ Terraza 1 (mismo PATCH de la caja, las líneas no cambian).
    const lineas = (await (await api.get('/api/pos/drafts')).json() as { drafts: Draft[] }).drafts.find(d => d.id === mesa.id)!
    const ren = await api.patch(`/api/pos/drafts/${mesa.id}`, { data: { label: 'ZZ Terraza 1', items: lineas.items.map(i => ({ product_id: i.product_id, quantity: Number(i.quantity) })) } })
    expect(ren.status(), await ren.text()).toBe(200)
    expect(one(`SELECT draft_label FROM sales WHERE id=${mesa.id}`)).toBe('ZZ Terraza 1')
    expect(totales(mesa.id).usd).toBeCloseTo(10, 2)

    // 4. Partes iguales: pide la cuenta de Ana en 3 partes (no cobra: sigue siendo borrador).
    const partes = await api.post(`/api/pos/cuentas/${ana}/pedir-cuenta`, { data: { pide: true, partes: 3 } })
    expect(partes.status()).toBe(200)
    expect(one(`SELECT CONCAT(status, '|', pide_cuenta_partes, '|', pide_cuenta_at IS NOT NULL) FROM sales WHERE id=${ana}`)).toBe('draft|3|1')
    const drafts = await (await api.get('/api/pos/drafts')).json() as { drafts: Array<{ id: number; pide_cuenta_partes?: number | null }> }
    expect(drafts.drafts.find(d => d.id === ana)?.pide_cuenta_partes).toBe(3)
    // Fuera de rango y "partes" sin pedir la cuenta: rechazado.
    expect((await api.post(`/api/pos/cuentas/${ana}/pedir-cuenta`, { data: { pide: true, partes: 11 } })).status()).toBe(400)
    expect((await api.post(`/api/pos/cuentas/${ana}/pedir-cuenta`, { data: { pide: false, partes: 2 } })).status()).toBe(400)
    // Deshacer borra también las partes.
    expect((await api.post(`/api/pos/cuentas/${ana}/pedir-cuenta`, { data: { pide: false } })).status()).toBe(200)
    expect(one(`SELECT CONCAT(IFNULL(pide_cuenta_partes,'null'), '|', pide_cuenta_at IS NULL) FROM sales WHERE id=${ana}`)).toBe('null|1')
    // Total del salón: sigue siendo la cuenta original, ni un céntimo más ni menos.
    expect(totales(mesa.id).usd + totales(ana).usd).toBeCloseTo(antes.usd, 2)
    // Separar a cuenta nueva sin etiqueta: el mesero no (no se compartiría con la caja).
    expect((await api.post(`/api/pos/cuentas/${ana}/separar`, { data: { destino: 'nueva', lineas: [{ item_id: 1, quantity: 1 }] } })).status()).toBe(400)
  } finally {
    await api.dispose()
  }
})

test('A02 — sigue prohibido: cobrar, descontar, cambiar precio y anular un plato marchado (403); moverlo de cuenta no es anularlo', async () => {
  const api = await apiMesero()
  try {
    const id = draftDe('ZZ Terraza 1') // 1 smash marchado + 1 coca
    for (const [metodo, ruta] of [['POST', '/api/sales'], ['PATCH', `/api/sales/${id}/pay`], ['POST', `/api/sales/${id}/pay`]] as const) {
      const r = metodo === 'POST' ? await api.post(ruta, { data: {} }) : await api.patch(ruta, { data: {} })
      expect(r.status(), `${metodo} ${ruta}`).toBe(403)
    }
    expect((await api.patch(`/api/pos/drafts/${id}`, { data: { items: [{ product_id: menu.smash, quantity: 1, unit_price_override: 1 }, { product_id: menu.coca, quantity: 1 }] } })).status()).toBe(403)
    expect([400, 403]).toContain((await api.patch(`/api/pos/drafts/${id}`, { data: { items: [{ product_id: menu.smash, quantity: 1, discount_usd: 1 }, { product_id: menu.coca, quantity: 1 }] } })).status())
    // Anular el plato marchado (quitarlo de la cuenta): 403. Anular la comanda: 403.
    expect((await api.patch(`/api/pos/drafts/${id}`, { data: { items: [{ product_id: menu.coca, quantity: 1 }] } })).status()).toBe(403)
    expect((await api.post(`/api/pos/cuentas/${id}/comanda`, { data: { accion: 'anular', etiqueta: 'ZZ Terraza 1' } })).status()).toBe(403)
    expect((await api.delete(`/api/pos/drafts/${id}`)).status()).toBe(403)
    // La cuenta sigue intacta.
    expect(totales(id).usd).toBeCloseTo(10, 2)
    expect(num(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${id} AND product_id=${menu.smash}`)).toBe(1)
  } finally {
    await api.dispose()
  }
})

test('A03 — interruptor apagado: las 4 acciones dan 403 (pedir la cuenta entera y guardar platos siguen); mesero de otro negocio → 404', async () => {
  settings({ pos_mesero_acciones_cuenta: false })
  const api = await apiMesero()
  try {
    const id = draftDe('ZZ Terraza 1')
    const otra = draftDe('ZZ Mesa 5 · Ana')
    const lista = (await (await api.get('/api/pos/drafts')).json() as { drafts: Draft[] }).drafts.find(d => d.id === id)!
    const coca = itemDe(lista, menu.coca)
    const items = lista.items.map(i => ({ product_id: i.product_id, quantity: Number(i.quantity) }))
    expect((await api.post(`/api/pos/cuentas/${id}/separar`, { data: { destino: 'nueva', etiqueta: 'ZZ X', lineas: [{ item_id: coca, quantity: 1 }] } })).status()).toBe(403)
    expect((await api.post(`/api/pos/cuentas/${id}/separar`, { data: { destino: { draft_id: otra }, lineas: [{ item_id: coca, quantity: 1 }] } })).status()).toBe(403)
    expect((await api.patch(`/api/pos/drafts/${id}`, { data: { label: 'ZZ Otra', items } })).status()).toBe(403)
    expect((await api.post(`/api/pos/cuentas/${id}/pedir-cuenta`, { data: { pide: true, partes: 2 } })).status()).toBe(403)
    expect(one(`SELECT draft_label FROM sales WHERE id=${id}`)).toBe('ZZ Terraza 1')
    // Lo de siempre sigue: guardar platos (sin tocar la etiqueta, o con la misma) y pedir la cuenta entera.
    expect((await api.patch(`/api/pos/drafts/${id}`, { data: { items } })).status()).toBe(200)
    expect((await api.patch(`/api/pos/drafts/${id}`, { data: { label: 'ZZ Terraza 1', items } })).status()).toBe(200)
    expect((await api.post(`/api/pos/cuentas/${id}/pedir-cuenta`, { data: { pide: true } })).status()).toBe(200)
    expect((await api.post(`/api/pos/cuentas/${id}/pedir-cuenta`, { data: { pide: false } })).status()).toBe(200)
    // La caja (admin) no depende del interruptor del mesero.
    const caja = await apiCaja(t)
    const listaCaja = (await (await caja.get('/api/pos/drafts')).json() as { drafts: Draft[] }).drafts.find(d => d.id === otra)!
    expect((await caja.patch(`/api/pos/drafts/${otra}`, { data: { label: 'ZZ Mesa 5 · Ana', items: listaCaja.items.map(i => ({ product_id: i.product_id, quantity: Number(i.quantity) })) } })).status()).toBe(200)
    await caja.dispose()
  } finally {
    await api.dispose()
    settings()
  }

  // Mesero de OTRO negocio (ZZ Caja Ajeno): las cuentas de ZZ Caja Pruebas no existen para él.
  const ajeno = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(ajenoMeseroId, ajenoId, 'mesero', 'ZZ Mesero Ajeno')}` } })
  try {
    const id = draftDe('ZZ Terraza 1')
    const otra = draftDe('ZZ Mesa 5 · Ana')
    const item = num(`SELECT id FROM sale_items WHERE sale_id=${id} LIMIT 1`)
    expect((await ajeno.post(`/api/pos/cuentas/${id}/separar`, { data: { destino: 'nueva', etiqueta: 'ZZ Robo', lineas: [{ item_id: item, quantity: 1 }] } })).status()).toBe(404)
    expect((await ajeno.post(`/api/pos/cuentas/${id}/separar`, { data: { destino: { draft_id: otra }, lineas: [{ item_id: item, quantity: 1 }] } })).status()).toBe(404)
    expect((await ajeno.patch(`/api/pos/drafts/${id}`, { data: { label: 'ZZ Robo', items: [] } })).status()).toBe(404)
    expect((await ajeno.post(`/api/pos/cuentas/${id}/pedir-cuenta`, { data: { pide: true, partes: 2 } })).status()).toBe(404)
    expect(one(`SELECT draft_label FROM sales WHERE id=${id}`)).toBe('ZZ Terraza 1')
    expect(num(`SELECT COUNT(*) FROM sales WHERE business_id=${ajenoId}`)).toBe(0)
  } finally {
    await ajeno.dispose()
  }
})

/* ── UI: menú «Cuenta» en la tableta y el teléfono ── */

async function abrirMesero(page: Page): Promise<void> {
  await page.goto('/mesero')
  await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
}
async function abrirCuenta(page: Page, etiqueta: string): Promise<void> {
  const fila = page.getByTestId('mesero-cuenta-fila').filter({ hasText: etiqueta })
  const todas = page.getByTestId('mesero-filtro-todas')
  // Tableta vertical y teléfono: la lista está en el panel deslizable / la vista «Cuentas».
  if (!(await todas.isVisible())) await page.getByTestId('mesero-boton-cuentas').click()
  await todas.click()
  await fila.first().click()
  await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(etiqueta)
}
const sinDesborde = (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

test('U01 — tableta horizontal 1280×630: Separar y Mover platos desde el menú «Cuenta»; sin botón de cobrar ni descuento', async ({ browser }) => {
  limpiarBorradores()
  const caja = await apiCaja(t)
  await crearCuenta(caja, 'ZZ Mesa 7', [{ product_id: menu.beef, quantity: 2 }, { product_id: menu.coca, quantity: 2 }])
  await crearCuenta(caja, 'ZZ Barra 2', [{ product_id: menu.papas, quantity: 1 }])
  await caja.dispose()
  const original = totales(draftDe('ZZ Mesa 7')).usd + totales(draftDe('ZZ Barra 2')).usd

  const { ctx, page } = await tableta(browser, { width: 1280, height: 630 })
  try {
    await abrirMesero(page)
    await abrirCuenta(page, 'ZZ Mesa 7')
    await expect(page.getByTestId('mesero-total')).toHaveText(/23[.,]00/)
    // Nada de cobro ni descuento en la pantalla del mesero.
    await expect(page.getByText('Cobrar', { exact: false })).toHaveCount(0)
    await expect(page.getByText('Descuento', { exact: false })).toHaveCount(0)

    await page.getByTestId('mesero-menu-cuenta').click()
    const menuCuenta = page.getByRole('menu', { name: 'Acciones de la cuenta' })
    await expect(menuCuenta.getByRole('menuitem')).toHaveText(['Separar cuenta', 'Partes iguales', 'Mover platos', 'Renombrar'])
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(CAPTURAS, 'menu-cuenta-1280x630.png') })

    // Separar: 1 beef sale a una cuenta nueva.
    await menuCuenta.getByRole('menuitem', { name: 'Separar cuenta' }).click()
    const dialogo = page.getByRole('dialog', { name: /Separar cuenta · ZZ Mesa 7/ })
    await expect(dialogo).toBeVisible()
    await expect(dialogo.getByTestId('separar-cobrar')).toHaveCount(0)
    await expect(dialogo.getByTestId('separar-otra')).toHaveCount(0)
    // Sale 1 de las 2 beef (stepper de "Se queda").
    await dialogo.getByTestId('separar-queda').getByRole('button', { name: 'Pasar uno de Beef Burger a Sale' }).click()
    await expect(dialogo.getByTestId('separar-total-sale')).toContainText(/9[.,]50/)
    await expect(dialogo.getByTestId('separar-total-sale')).toContainText(/\$/)
    await expect(dialogo.getByTestId('separar-total-sale')).toContainText('Bs')
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(CAPTURAS, 'separar-1280x630.png') })
    await dialogo.getByTestId('separar-nueva').click()
    await dialogo.getByTestId('separar-etiqueta').fill('ZZ Luis')
    await dialogo.getByRole('button', { name: 'Crear cuenta' }).click()
    await expect(dialogo).toHaveCount(0)
    await expect(page.getByText('Pasado a ZZ Luis')).toBeVisible()
    await expect.poll(() => draftDe('ZZ Luis')).toBeGreaterThan(0)
    const luis = draftDe('ZZ Luis')
    expect(totales(luis).usd).toBeGreaterThan(0)
    // La cuenta abierta muestra lo que se quedó, y en DB los totales siguen cuadrando.
    await expect(page.getByTestId('mesero-total')).toHaveText(new RegExp(totales(draftDe('ZZ Mesa 7')).usd.toFixed(2).replace('.', '[.,]')))

    // Mover platos: 1 coca a ZZ Barra 2.
    await page.getByTestId('mesero-menu-cuenta').click()
    await page.getByRole('menuitem', { name: 'Mover platos' }).click()
    const mover = page.getByRole('dialog', { name: /Mover platos · ZZ Mesa 7/ })
    await expect(mover).toBeVisible()
    await expect(mover.getByTestId('separar-nueva')).toHaveCount(0)
    await mover.getByTestId('separar-queda').getByRole('button', { name: 'Pasar uno de Coca Cola a Sale' }).click()
    await expect(mover.getByTestId('separar-total-sale')).toContainText(/2[.,]00/)
    await mover.getByTestId('separar-otra').click()
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(CAPTURAS, 'mover-1280x630.png') })
    await mover.getByRole('button', { name: 'ZZ Barra 2' }).click()
    await expect(mover).toHaveCount(0)
    await expect(page.getByText('Pasado a ZZ Barra 2')).toBeVisible()
    await expect.poll(() => num(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${draftDe('ZZ Barra 2')} AND product_id=${menu.coca}`)).toBe(1)
    const despues = totales(draftDe('ZZ Mesa 7')).usd + totales(luis).usd + totales(draftDe('ZZ Barra 2')).usd
    expect(despues).toBeCloseTo(original, 2)
    expect(await sinDesborde(page)).toBe(true)
  } finally {
    await ctx.close()
  }
})

test('U02 — tableta vertical 800×1150: Partes iguales ($ y Bs por parte) pide la cuenta en 3 partes; la caja la ve y abre Partes iguales en 3', async ({ browser, page }) => {
  const { ctx, page: tab } = await tableta(browser, { width: 800, height: 1150 })
  try {
    await abrirMesero(tab)
    await abrirCuenta(tab, 'ZZ Mesa 7')
    await tab.getByTestId('mesero-menu-cuenta').click()
    await tab.getByRole('menuitem', { name: 'Partes iguales' }).click()
    const dialogo = tab.getByRole('dialog', { name: /Partes iguales · ZZ Mesa 7/ })
    await expect(dialogo).toBeVisible()
    await dialogo.getByRole('button', { name: 'Una parte más' }).click()
    await expect(dialogo.getByTestId('partes-n')).toHaveText('3')
    const montos = dialogo.getByTestId('parte-monto')
    await expect(montos).toHaveCount(3)
    for (const m of await montos.allInnerTexts()) { expect(m).toMatch(/\$/); expect(m).toMatch(/Bs/) }
    // Sin métodos de pago ni botón de cobro: solo pedir.
    await expect(dialogo.getByTestId('partes-cobrar')).toHaveCount(0)
    await expect(dialogo.getByLabel('Método')).toHaveCount(0)
    // La suma de las partes es el total de la cuenta (en $).
    const id = draftDe('ZZ Mesa 7')
    const suma = (await montos.allInnerTexts()).map(x => Number((x.match(/\$\s?([\d.,]+)/)?.[1] ?? '0').replace(/\./g, '').replace(',', '.'))).reduce((a, b) => a + b, 0)
    const usd = totales(id).usd
    // formatUsd puede usar punto decimal: se compara contra ambos formatos.
    const sumaAlt = (await montos.allInnerTexts()).map(x => Number((x.match(/\$\s?([\d.,]+)/)?.[1] ?? '0').replace(/,/g, ''))).reduce((a, b) => a + b, 0)
    expect(Math.abs(suma - usd) < 0.005 || Math.abs(sumaAlt - usd) < 0.005).toBe(true)
    await tab.waitForTimeout(250)
    await tab.screenshot({ path: path.join(CAPTURAS, 'partes-800x1150.png') })
    await dialogo.getByTestId('partes-pedir').click()
    await expect(dialogo).toHaveCount(0)
    await expect(tab.getByTestId('mesero-cuenta-pedida')).toContainText('3 partes')
    expect(one(`SELECT pide_cuenta_partes FROM sales WHERE id=${id}`)).toBe('3')
    await tab.waitForTimeout(250)
    await tab.screenshot({ path: path.join(CAPTURAS, 'cuenta-pedida-partes-800x1150.png') })
  } finally {
    await ctx.close()
  }

  // Caja: badge "Pide la cuenta · 3 partes" y Dividir cuenta abre directo en Partes iguales con 3.
  await page.setViewportSize({ width: 1280, height: 800 })
  await loginCaja(page, t)
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
  const fila = page.getByTestId('cuenta-fila').filter({ hasText: 'ZZ Mesa 7' })
  await expect(fila.getByTestId('cuenta-pide')).toContainText('3 partes', { timeout: 40_000 })
  await fila.click()
  await page.getByTestId('cuenta-mas').click()
  await page.getByTestId('cuenta-dividir').click()
  const dlg = page.getByRole('dialog', { name: /Separar cuenta · ZZ Mesa 7/ })
  await expect(dlg.getByTestId('partes-n')).toHaveText('3')
  await expect(dlg.getByTestId('partes-cobrar')).toHaveText(/Cobrar en 3 partes/)
  await page.screenshot({ path: path.join(CAPTURAS, 'caja-partes-pedidas-1280.png') })
})

test('U03 — teléfono 390×844: Renombrar en el sitio; con el interruptor apagado no hay menú «Cuenta»', async ({ browser }) => {
  const { ctx, page } = await tableta(browser, { width: 390, height: 844 })
  try {
    await abrirMesero(page)
    await abrirCuenta(page, 'ZZ Barra 2')
    await page.getByRole('button', { name: /ZZ Barra 2 ·/ }).click()
    await page.getByTestId('mesero-menu-cuenta').click()
    await page.getByRole('menuitem', { name: 'Renombrar' }).click()
    const campo = page.getByTestId('mesero-renombrar-campo')
    // Nombre ya usado por otra cuenta abierta: no se guarda.
    await campo.fill('ZZ Mesa 7')
    await page.getByTestId('mesero-renombrar-guardar').click()
    await expect(page.getByText('Ya hay una cuenta «ZZ Mesa 7» abierta')).toBeVisible()
    await campo.fill('ZZ Barra Sur')
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(CAPTURAS, 'renombrar-390x844.png') })
    await page.getByTestId('mesero-renombrar-guardar').click()
    await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText('ZZ Barra Sur')
    await expect.poll(() => draftDe('ZZ Barra Sur')).toBeGreaterThan(0)
    expect(await sinDesborde(page)).toBe(true)
    // Menú abierto en el teléfono: cabe y cada opción es de 44 px o más.
    await page.getByTestId('mesero-menu-cuenta').click()
    const altos = await page.getByRole('menu', { name: 'Acciones de la cuenta' }).getByRole('menuitem').evaluateAll(bs => bs.map(b => (b as HTMLElement).offsetHeight)) // sin la escala de la animación de entrada
    expect(Math.min(...altos)).toBeGreaterThanOrEqual(44)
    expect(await sinDesborde(page)).toBe(true)
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(CAPTURAS, 'menu-cuenta-390x844.png') })
  } finally {
    await ctx.close()
  }

  settings({ pos_mesero_acciones_cuenta: false })
  const { ctx: ctx2, page: p2 } = await tableta(browser, { width: 1280, height: 630 })
  try {
    await abrirMesero(p2)
    await abrirCuenta(p2, 'ZZ Barra Sur')
    await expect(p2.getByTestId('mesero-menu-cuenta')).toHaveCount(0)
    await expect(p2.getByTestId('mesero-marchar')).toBeVisible()
    await p2.screenshot({ path: path.join(CAPTURAS, 'apagado-sin-menu-1280x630.png') })
  } finally {
    await ctx2.close()
    settings()
  }
})

test('C01 — Configuración: «El mesero puede dividir y mover cuentas» viene encendido y se cambia en la UI', async ({ page }) => {
  settings()
  await page.setViewportSize({ width: 1280, height: 900 })
  await loginCaja(page, t)
  await page.goto('/configuracion?tab=general')
  const sw = page.getByRole('button', { name: 'El mesero puede dividir y mover cuentas' })
  await expect(sw).toBeVisible({ timeout: 30_000 })
  // Sin la clave en settings = encendido (default).
  await expect(sw).toHaveAttribute('aria-pressed', 'true')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => one(`SELECT JSON_EXTRACT(settings, '$.pos_mesero_acciones_cuenta') FROM businesses WHERE id=${t.businessId}`)).toBe('false')
  await sw.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(CAPTURAS, 'config-interruptor-1280.png') })
  await sw.click()
  await expect(sw).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => one(`SELECT JSON_EXTRACT(settings, '$.pos_mesero_acciones_cuenta') FROM businesses WHERE id=${t.businessId}`)).toBe('true')
})
