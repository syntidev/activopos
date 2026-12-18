/**
 * Servicio inteligente F1 (rama feat/servicio-tips): motor de tips por eventos de la cuenta, rituales del negocio y "Antonio".
 * Corre en el tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts) con un mesero ZZ. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-tips.spec.ts
 * Capturas "antes" (sin el motor): CAPTURA_ETAPA=antes npx playwright test tests/servicio-tips.spec.ts -g "C00"
 */
import { test, expect, request as pwRequest, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const ETAPA = process.env.CAPTURA_ETAPA === 'antes' ? 'antes' : 'despues'
const MESERO_EMAIL = 'zzcaja-mesero-servicio@example.test'
const FOTO = '/segments/comida-rapida-hero.webp'

let t: CajaTenant
let meseroId = 0
let menu: Menu
let postreId = 0
let postreAgotadoId = 0

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
/** Las tablas del servicio no existen en las capturas "antes" (rama sin la migración): ahí se omite. */
const sqlServicio = (q: string): void => { try { sql(q) } catch (e) { if (ETAPA !== 'antes') throw e } }

/** Ajustes del tenant ZZ: Modo Caja + Modo mesero y, si se pasa, el bloque `servicio_tips`. */
function settings(servicio?: Record<string, unknown>): void {
  assertCajaTenant(t.businessId)
  const s = { pos_modo_cuentas: true, pos_modo_mesero: true, ...(servicio ? { servicio_tips: servicio } : {}) }
  sql(`UPDATE businesses SET settings='${JSON.stringify(s)}' WHERE id=${t.businessId}`)
}

async function tokenMesero(): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId: meseroId, businessId: t.businessId, role: 'mesero', name: 'ZZ Mesera Ana' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function tableta(browser: Browser, viewport: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport, hasTouch: true })
  await ctx.addCookies([{ name: 'activopos_session', value: await tokenMesero(), url: BASE }])
  return { ctx, page: await ctx.newPage() }
}

function limpiarCuentas(): void {
  assertCajaTenant(t.businessId)
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
  if (ids.length > 0) {
    sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
    sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
  }
  sqlServicio(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
  sqlServicio(`DELETE FROM servicio_sugerencias WHERE business_id=${t.businessId}`) // F2: el postre sugerido también se mide
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  purgeCajaTenant(t.businessId)
  settings()
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${t.businessId}, 'ZZ Mesera Ana', '${MESERO_EMAIL}', '!no-login', 'mesero', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${MESERO_EMAIL}')`)
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${t.businessId} AND name IN ('Hamburguesas','Acompañantes')`)
  sql(`INSERT INTO categories (business_id, name, sort_order, active) VALUES (${t.businessId}, 'Postres', 5, 1)`)
  const postres = Number(one(`SELECT MAX(id) FROM categories WHERE business_id=${t.businessId} AND name='Postres'`))
  const crear = async (data: Record<string, unknown>): Promise<number> => {
    const r = await api.post('/api/products', { data: { cost_per_unit_usd: 1, ...data } })
    if (r.status() !== 201) throw new Error(`No se creó ${String(data.name)}: ${r.status()} ${await r.text()}`)
    return ((await r.json()) as { product: { id: number } }).product.id
  }
  // La Torta se crea PRIMERO (id menor: ganaría el desempate) pero está agotada: nunca debe sugerirse.
  postreAgotadoId = await crear({ name: 'Torta ZZ', price_per_unit_usd: 4, category_id: postres, stock_quantity: 0 })
  postreId = await crear({ name: 'Quesillo ZZ', price_per_unit_usd: 3, category_id: postres, stock_quantity: 20 })
  // Fotos en dos productos: la grilla mezcla tarjetas con y sin foto (mismo alto por fila).
  sql(`UPDATE products SET images='${JSON.stringify([FOTO])}' WHERE business_id=${t.businessId} AND id IN (${menu.smash}, ${menu.coca})`)
  await api.dispose()
})

test.afterAll(async () => {
  if (!t) return
  limpiarCuentas()
  sqlServicio(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`)
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='{}' WHERE id=${t.businessId}`)
})

/* ── helpers de pantalla ── */

async function abrirMesero(page: Page): Promise<void> {
  await page.goto('/mesero')
  await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
}

async function nuevaCuenta(page: Page, etiqueta: string): Promise<void> {
  const boton = page.getByTestId('mesero-nueva')
  if (!(await boton.isVisible())) {
    const cuentas = page.getByTestId('mesero-boton-cuentas')
    if (await cuentas.isVisible()) await cuentas.click()
    else await page.getByRole('button', { name: /^Cuentas/ }).last().click()
  }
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
}

/* ── Capturas 1194 / 820 / 390: sin cuenta y con cuenta ── */

test('C00 — capturas de /mesero en 1194×834, 820×1180 y 390×844 (sin cuenta y con cuenta)', async ({ browser }) => {
  limpiarCuentas()
  if (ETAPA === 'antes') settings()
  else ajustesServicio({ activo: true })
  const vistas = [
    { nombre: '1194', viewport: { width: 1194, height: 834 } },
    { nombre: '820', viewport: { width: 820, height: 1180 } },
    { nombre: '390', viewport: { width: 390, height: 844 } },
  ]
  for (const v of vistas) {
    const { ctx, page } = await tableta(browser, v.viewport)
    try {
      await abrirMesero(page)
      if (v.nombre === '390') await page.getByRole('button', { name: /^Productos/ }).click()
      await expect(page.getByTestId('caja-producto').first()).toBeVisible({ timeout: 20_000 })
      await page.screenshot({ path: path.join(CAPTURAS, `servicio-${ETAPA}-${v.nombre}-sin-cuenta.png`) })
      await nuevaCuenta(page, `ZZ Mesa ${v.nombre}`)
      await agregar(page, 'smash', 'Smash Burger')
      await agregar(page, 'coca', 'Coca Cola')
      await page.getByTestId('caja-buscar').fill('')
      if (v.nombre === '390') await page.getByRole('button', { name: /^ZZ Mesa 390 ·/ }).click()
      await page.waitForTimeout(900)
      await page.screenshot({ path: path.join(CAPTURAS, `servicio-${ETAPA}-${v.nombre}-con-cuenta.png`) })
    } finally {
      await ctx.close()
    }
  }
})

/* ── Configuración › Servicio y motor de tips ── */

const PLANTILLA = ['Ofrece algo de tomar mientras deciden', 'Lleva agua y servilletas', 'Lleva salsas y cubiertos', 'Pasa a preguntar cómo está todo', 'Ofrece postre o café', 'Limpia la mesa', 'Despídete e invítalos a volver']

const MOMENTOS_PLANTILLA = ['abrir', 'abrir', 'marchar', 'chequeo', 'plato_fuerte', 'pedir_cuenta', 'cobrada']

/** Ajustes del motor (cada test parte de los mismos) y la plantilla de comida en la DB si falta (S01 la crea por la UI). */
function ajustesServicio(cambios: Record<string, unknown> = {}): void {
  settings({ activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 5, usuarios_off: [], tipos_categoria: {}, ...cambios })
  if (one(`SELECT COUNT(*) FROM servicio_rituales WHERE business_id=${t.businessId}`) !== '0') return
  PLANTILLA.forEach((texto, i) => sql(`INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, updated_at)
    VALUES (${t.businessId}, '${texto}', '${MOMENTOS_PLANTILLA[i]}', 1, ${i}, NOW(3))`))
}

const tarjeta = (page: Page) => page.getByTestId('antonio')
async function esperaTarjeta(page: Page, texto: string): Promise<void> {
  await expect(tarjeta(page)).toHaveCount(1, { timeout: 15_000 })
  await expect(page.getByTestId('antonio-texto')).toHaveText(texto)
}
/** Nunca más de 1 tarjeta, y los botones de la cuenta siguen tocables con la tarjeta abierta (nada encima). */
async function nadaTapado(page: Page, botones: string[]): Promise<void> {
  expect(await tarjeta(page).count()).toBeLessThanOrEqual(1)
  for (const id of botones) {
    const b = page.getByTestId(id)
    if (!(await b.isEnabled())) continue
    await b.click({ trial: true, timeout: 3_000 })
    const libre = await b.evaluate(el => {
      const r = el.getBoundingClientRect()
      const arriba = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !!arriba && (arriba === el || el.contains(arriba))
    })
    expect(libre, `${id} no debe quedar tapado por la tarjeta`).toBe(true)
  }
}
const check = (etiqueta: string, ritual: string): string => one(
  `SELECT CONCAT(c.estado, '|', c.user_id, '|', c.created_at IS NOT NULL) FROM servicio_checks c
   JOIN servicio_rituales r ON r.id = c.ritual_id
   WHERE c.business_id=${t.businessId} AND c.cuenta_etiqueta='${etiqueta}' AND r.texto='${ritual}' LIMIT 1`)

async function marchar(page: Page): Promise<void> {
  const popup = page.waitForEvent('popup', { timeout: 20_000 })
  await page.getByTestId('mesero-marchar').click()
  const w = await popup
  await w.close()
  await expect(page.getByTestId('mesero-marchado')).toContainText('Marchado 1 vez', { timeout: 15_000 })
}

test('S01 — Configuración › Servicio: el dueño enciende a Antonio, aplica la plantilla de comida y guarda (DB)', async ({ page }) => {
  limpiarCuentas()
  sqlServicio(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  settings()
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  await page.goto('/configuracion?tab=servicio')
  await expect(page.getByTestId('tab-servicio')).toBeVisible({ timeout: 30_000 })
  const sw = page.getByRole('button', { name: 'Encender a Antonio' })
  await expect(sw).toHaveAttribute('aria-pressed', 'false')
  await sw.click()
  await page.getByTestId('servicio-plantilla').click()
  await expect(page.getByTestId('servicio-rituales').locator('li')).toHaveCount(7)
  await expect(page.getByTestId('servicio-plantilla')).toBeDisabled()
  // Postres se deduce del nombre; Bebidas también.
  await expect(page.getByLabel('Postres')).toHaveValue('postre')
  await expect(page.getByLabel('Bebidas')).toHaveValue('bebida')
  await page.screenshot({ path: path.join(CAPTURAS, `servicio-${ETAPA}-config-1440.png`), fullPage: true })
  await page.getByRole('button', { name: 'Guardar servicio' }).click()
  await expect(page.getByText('Servicio guardado')).toBeVisible({ timeout: 10_000 })
  expect(one(`SELECT JSON_EXTRACT(settings, '$.servicio_tips.activo') FROM businesses WHERE id=${t.businessId}`)).toBe('true')
  expect(one(`SELECT JSON_EXTRACT(settings, '$.servicio_tips.chequeo_min') FROM businesses WHERE id=${t.businessId}`)).toBe('5')
  expect(sql(`SELECT texto FROM servicio_rituales WHERE business_id=${t.businessId} AND activo=1 ORDER BY orden`).split('\n')).toEqual(PLANTILLA)
  // El mesero no entra a la configuración del servicio.
  const api = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await tokenMesero()}` } })
  expect((await api.get('/api/servicio/config')).status()).toBe(403)
  const r = await api.get('/api/servicio/contexto')
  expect(r.status()).toBe(200)
  const ctxJson = await r.json() as { activo: boolean; sugerencias: { postre: Array<{ id: number; cost_per_unit_usd: number | null }> } }
  expect(ctxJson.activo).toBe(true)
  // Sugerencias reales: el postre con stock sí, el agotado nunca; y sin costo para el mesero.
  expect(ctxJson.sugerencias.postre.map(p => p.id)).toContain(postreId)
  expect(ctxJson.sugerencias.postre.map(p => p.id)).not.toContain(postreAgotadoId)
  expect(ctxJson.sugerencias.postre.every(p => p.cost_per_unit_usd === null)).toBe(true)
  await api.dispose()
})

test('S02 — la mesa completa en la tableta: abrir, marchar, +5 min, postre real con Agregar, pedir cuenta y despedida', async ({ browser }) => {
  limpiarCuentas()
  ajustesServicio({ activo: true, max_por_cuenta: 10, usuarios_off: [] })
  const { ctx, page } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await page.clock.install()
    await abrirMesero(page)
    await nuevaCuenta(page, 'ZZ Mesa 3')
    // Abrir → saludar (y la tarjeta no tapa nada).
    await esperaTarjeta(page, 'Ofrece algo de tomar mientras deciden')
    await expect(page.getByTestId('antonio-contexto')).toHaveText('ZZ Mesa 3 acaba de abrir.')
    await page.waitForTimeout(450) // la tarjeta termina de entrar
    await page.screenshot({ path: path.join(CAPTURAS, `servicio-${ETAPA}-antonio-1194.png`) })
    await page.getByTestId('antonio-hecho').click()
    await expect.poll(() => check('ZZ Mesa 3', 'Ofrece algo de tomar mientras deciden')).toBe(`hecho|${meseroId}|1`)
    // Siguiente ritual del mismo momento: agua y servilletas. "Ahora no" queda como omitido.
    await esperaTarjeta(page, 'Lleva agua y servilletas')
    await page.getByTestId('antonio-ahora-no').click()
    await expect.poll(() => check('ZZ Mesa 3', 'Lleva agua y servilletas')).toBe(`omitido|${meseroId}|1`)

    await agregar(page, 'smash', 'Smash Burger')
    await agregar(page, 'coca', 'Coca Cola')
    await page.getByTestId('caja-buscar').fill('')
    await expect(tarjeta(page)).toHaveCount(0)
    await marchar(page)
    // Marchar → salsas y cubiertos. Marchar y Pedir la cuenta siguen tocables.
    await esperaTarjeta(page, 'Lleva salsas y cubiertos')
    await nadaTapado(page, ['mesero-pedir-cuenta', 'mesero-marchar'])
    await page.getByTestId('antonio-hecho').click()

    // Reloj +5 min → "¿cómo está todo?".
    await page.clock.fastForward('05:10')
    await esperaTarjeta(page, 'Pasa a preguntar cómo está todo')
    await expect(page.getByTestId('antonio-contexto')).toContainText('lleva 5 min con su pedido')
    await page.getByTestId('antonio-hecho').click()

    // Plato fuerte sin postre → sugiere el postre REAL con stock (Quesillo), nunca el agotado (Torta), y "Agregar" lo suma.
    await esperaTarjeta(page, 'Ofrece postre o café')
    const sug = page.getByTestId('antonio-sugerencia')
    await expect(sug).toContainText('Quesillo ZZ')
    await expect(sug).not.toContainText('Torta ZZ')
    await expect(sug).toContainText('$3.00')
    await expect(sug).toContainText('Bs.')
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(CAPTURAS, `servicio-${ETAPA}-postre-1194.png`) })
    await page.getByTestId('antonio-agregar').click()
    await expect(page.getByTestId('mesero-lineas')).toContainText('Quesillo ZZ')
    await expect.poll(() => one(`SELECT COUNT(*) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${t.businessId} AND s.draft_label='ZZ Mesa 3' AND si.product_id=${postreId}`), { timeout: 10_000 }).toBe('1')
    await expect.poll(() => check('ZZ Mesa 3', 'Ofrece postre o café')).toBe(`hecho|${meseroId}|1`)

    // Checklist de la cuenta: lo marcado con su estado.
    await page.getByTestId('servicio-checklist-abrir').click()
    await expect(page.getByTestId('servicio-checklist')).toContainText('4 de 7')
    await page.screenshot({ path: path.join(CAPTURAS, `servicio-${ETAPA}-checklist-1194.png`) })
    await page.getByTestId('servicio-checklist-abrir').click()

    // Pedir la cuenta → limpiar la mesa.
    await page.getByTestId('mesero-pedir-cuenta').click()
    await esperaTarjeta(page, 'Limpia la mesa')
    await nadaTapado(page, ['mesero-pedir-cuenta', 'mesero-marchar'])
    await page.getByTestId('antonio-hecho').click()

    // La caja cobra (el borrador sale del salón) → despedida.
    const id = Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='ZZ Mesa 3'`))
    sql(`DELETE FROM sale_items WHERE sale_id=${id}`)
    sql(`DELETE FROM sales WHERE id=${id} AND business_id=${t.businessId}`)
    await page.clock.fastForward('00:20')
    await esperaTarjeta(page, 'Despídete e invítalos a volver')
    await expect(page.getByTestId('antonio-contexto')).toHaveText('ZZ Mesa 3 ya pagó.')
    await page.getByTestId('antonio-hecho').click()
    await expect.poll(() => check('ZZ Mesa 3', 'Despídete e invítalos a volver')).toBe(`hecho|${meseroId}|1`)
  } finally {
    await ctx.close()
  }
})

test('S03 — tope por cuenta y cooldown por regla: con tope 2 la mesa A no da más; la mesa B espera el cooldown del saludo', async ({ browser }) => {
  limpiarCuentas()
  ajustesServicio({ activo: true, max_por_cuenta: 2, usuarios_off: [] })
  const { ctx, page } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await page.clock.install()
    await abrirMesero(page)
    await nuevaCuenta(page, 'ZZ Mesa A')
    await esperaTarjeta(page, 'Ofrece algo de tomar mientras deciden')
    await page.getByTestId('antonio-ahora-no').click()
    await esperaTarjeta(page, 'Lleva agua y servilletas')
    await page.getByTestId('antonio-ahora-no').click()
    // Mesa B, recién abierta: el saludo salió hace segundos (cooldown) y la mesa A llegó a su tope → nada.
    await nuevaCuenta(page, 'ZZ Mesa B')
    await page.clock.fastForward('00:10')
    await expect(tarjeta(page)).toHaveCount(0)
    // Pasado el cooldown (45 s), el saludo sale para la mesa B; la A sigue sin tarjetas (tope).
    await page.clock.fastForward('00:40')
    await esperaTarjeta(page, 'Ofrece algo de tomar mientras deciden')
    await expect(page.getByTestId('antonio-contexto')).toHaveText('ZZ Mesa B acaba de abrir.')
    await page.getByTestId('antonio-hecho').click()
    await esperaTarjeta(page, 'Lleva agua y servilletas')
    await expect(page.getByTestId('antonio-contexto')).toHaveText('ZZ Mesa B acaba de abrir.')
    await page.getByTestId('antonio-hecho').click()
    // Las dos mesas en su tope: ya no sale nada, ni pasando los minutos.
    await page.clock.fastForward('02:00')
    await expect(tarjeta(page)).toHaveCount(0)
  } finally {
    await ctx.close()
  }
})

test('S04 — apagado: por negocio no sale nada; por usuario tampoco, y el mesero lo vuelve a encender desde la barra', async ({ browser }) => {
  limpiarCuentas()
  ajustesServicio({ activo: false, max_por_cuenta: 5, usuarios_off: [] })
  let { ctx, page } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await abrirMesero(page)
    await nuevaCuenta(page, 'ZZ Mesa 7')
    await page.waitForTimeout(6_000)
    await expect(tarjeta(page)).toHaveCount(0)
    await expect(page.getByTestId('servicio-checklist')).toHaveCount(0)
  } finally {
    await ctx.close()
  }
  ajustesServicio({ activo: true, usuarios_off: [meseroId] })
  ;({ ctx, page } = await tableta(browser, { width: 1194, height: 834 }))
  try {
    await abrirMesero(page)
    await page.getByTestId('mesero-filtro-todas').click()
    await page.getByTestId('mesero-cuenta-fila').filter({ hasText: 'ZZ Mesa 7' }).click()
    await page.waitForTimeout(6_000)
    await expect(tarjeta(page)).toHaveCount(0)
    // El propio mesero lo enciende desde la barra → sale el saludo de la mesa recién abierta.
    await page.getByTestId('antonio-encender').click()
    await esperaTarjeta(page, 'Ofrece algo de tomar mientras deciden')
    await expect.poll(() => one(`SELECT JSON_LENGTH(settings, '$.servicio_tips.usuarios_off') FROM businesses WHERE id=${t.businessId}`)).toBe('0')
    // Y lo apaga desde la tarjeta.
    await page.getByTestId('antonio-apagar').click()
    await expect(tarjeta(page)).toHaveCount(0)
    await expect.poll(() => one(`SELECT JSON_EXTRACT(settings, '$.servicio_tips.usuarios_off[0]') FROM businesses WHERE id=${t.businessId}`)).toBe(String(meseroId))
    await expect(page.getByTestId('antonio-encender')).toBeVisible()
  } finally {
    await ctx.close()
  }
})

test('S05 — Modo Caja: Antonio sale en la caja sobre la columna de productos y Cobrar sigue tocable', async ({ page }) => {
  limpiarCuentas()
  ajustesServicio({ activo: true, max_por_cuenta: 5, usuarios_off: [] })
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  const api = await apiCaja(t)
  const abri = await openOwnCashRegister(api)
  try {
    expect((await api.post('/api/pos/drafts', { data: { label: 'ZZ Barra 1', items: [{ product_id: menu.coca, quantity: 1 }] } })).status()).toBe(201)
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('cuenta-fila').filter({ hasText: 'ZZ Barra 1' }).click()
    await esperaTarjeta(page, 'Ofrece algo de tomar mientras deciden')
    await expect(page.getByTestId('servicio-checklist')).toBeVisible()
    await nadaTapado(page, ['cuenta-cobrar'])
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(CAPTURAS, `servicio-${ETAPA}-caja-1440.png`) })
    await page.getByTestId('antonio-hecho').click()
    await expect.poll(() => one(`SELECT COUNT(*) FROM servicio_checks WHERE business_id=${t.businessId} AND cuenta_etiqueta='ZZ Barra 1' AND estado='hecho'`)).toBe('1')
  } finally {
    if (abri) await closeOwnCashRegister(api)
    await api.dispose()
  }
})
