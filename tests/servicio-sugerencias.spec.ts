/**
 * Servicio inteligente F2 (rama feat/servicio-sugerencias): venta sugerida "Combina con…" con pares REALES de sale_items por
 * franja horaria, medición en servicio_sugerencias y Reportes › Venta sugerida (solo el dueño).
 * Corre en el tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts) con un mesero ZZ. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-sugerencias.spec.ts
 *
 * Ventas ZZ sembradas (pagadas, hace 2 días; hora del negocio America/Caracas, UTC-4):
 *  Noche (20:30)  8 × Smash + Papas + Aros · 1 × Smash + Aros · 1 × Smash + Coca · 6 × Coca
 *                 → Smash→Aros 90 % (pero Aros está AGOTADO: nunca se sugiere) · Smash→Papas 80 %, lift 1.8 (el par fuerte)
 *                 → Smash→Coca 1 ticket (débil: no llega al mínimo de 3)
 *  Mañana (08:30) 6 × Smash + Jugo · 2 × Smash + Papas · 4 × Coca
 *                 → Smash→Jugo 75 %, lift 1.5 · Smash→Papas solo 2 tickets (no pasa)
 *  Beef + Coca 2 tickets (noche): débil, Beef no tiene pares.
 */
import { test, expect, request as pwRequest, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const MESERO_EMAIL = 'zzcaja-mesero-sugerencias@example.test'
const CAJERO_EMAIL = 'zzcaja-cajero-sugerencias@example.test'

let t: CajaTenant
let meseroId = 0
let cajeroId = 0
let menu: Menu
let jugoId = 0
let arosId = 0
/** Borrador de la Mesa 7 (V03): al cobrarse, la venta realizada lo guarda en atencion_draft_id (V06). */
let mesa7Id = 0

const one = (q: string): string => sql(q).split('\n')[0] ?? ''

/** Hace 2 días a la hora del negocio (Caracas = UTC-4) → literal SQL UTC. */
function haceDosDias(horaCaracas: string): string {
  const d = new Date(Date.now() - 2 * 86_400_000)
  const [h, m] = horaCaracas.split(':').map(Number)
  const utc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h + 4, m)
  return new Date(utc).toISOString().slice(0, 19).replace('T', ' ')
}
/** Instante de HOY a la hora del negocio, para el reloj de la tableta. */
function hoyALas(horaCaracas: string): Date {
  const d = new Date()
  const [h, m] = horaCaracas.split(':').map(Number)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h + 4, m))
}

const PRECIOS: Record<string, number> = {}
let ticket = 0
/** Venta pagada ZZ con esos productos (1 unidad de cada uno) a la hora dada. */
function venta(at: string, productos: number[], estado = 'paid', draftId: number | null = null): number {
  assertCajaTenant(t.businessId)
  const total = productos.reduce((a, p) => a + PRECIOS[p], 0)
  const n = `ZZS-${++ticket}`
  sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, sold_at, created_at, updated_at, atencion_draft_id)
       VALUES (${t.businessId}, ${t.adminId}, '${n}', '${estado}', 'pos', ${total}, ${total * 40}, 40, '${at}', '${at}', '${at}', ${draftId ?? 'NULL'})`)
  const id = Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND ticket_number='${n}'`))
  sql(productos.map(p => `INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
       SELECT ${id}, id, name, 'unit', 'und', 1, ${PRECIOS[p]}, ${PRECIOS[p]}, ${PRECIOS[p] * 40}, 40 FROM products WHERE id=${p} AND business_id=${t.businessId}`).join(';\n'))
  return id
}
const veces = (n: number, fn: () => void): void => { for (let i = 0; i < n; i++) fn() }

function settings(servicio: Record<string, unknown>): void {
  assertCajaTenant(t.businessId)
  const s = { pos_modo_cuentas: true, pos_modo_mesero: true, servicio_tips: servicio }
  sql(`UPDATE businesses SET settings='${JSON.stringify(s)}' WHERE id=${t.businessId}`)
}
const AJUSTES = {
  activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 10, usuarios_off: [], tipos_categoria: {},
  combina_activo: true, soporte_min: 3, confianza_min: 25,
}

async function token(userId: number, role: string, name: string): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId, businessId: t.businessId, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
const tokenMesero = (): Promise<string> => token(meseroId, 'mesero', 'ZZ Mesero Leo')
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
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  purgeCajaTenant(t.businessId)
  settings(AJUSTES)
  for (const [email, nombre, rol] of [[MESERO_EMAIL, 'ZZ Mesero Leo', 'mesero'], [CAJERO_EMAIL, 'ZZ Cajera Ivi', 'cashier']]) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  }
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))
  cajeroId = Number(one(`SELECT id FROM users WHERE email='${CAJERO_EMAIL}' AND business_id=${t.businessId}`))
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  const cat = (nombre: string): number => Number(one(`SELECT id FROM categories WHERE business_id=${t.businessId} AND name='${nombre}'`))
  const crear = async (data: Record<string, unknown>): Promise<number> => {
    const r = await api.post('/api/products', { data: { cost_per_unit_usd: 1, ...data } })
    if (r.status() !== 201) throw new Error(`No se creó ${String(data.name)}: ${r.status()} ${await r.text()}`)
    return ((await r.json()) as { product: { id: number } }).product.id
  }
  jugoId = await crear({ name: 'Jugo ZZ', price_per_unit_usd: 2.5, category_id: cat('Bebidas'), stock_quantity: 50 })
  // Aros: el par MÁS fuerte de la noche, pero sin existencia. Nunca debe sugerirse.
  arosId = await crear({ name: 'Aros ZZ', price_per_unit_usd: 3, category_id: cat('Acompañantes'), stock_quantity: 0 })
  Object.assign(PRECIOS, { [menu.smash]: 8, [menu.beef]: 9.5, [menu.coca]: 2, [menu.papas]: 3.5, [jugoId]: 2.5, [arosId]: 3 })

  const noche = haceDosDias('20:30')
  const manana = haceDosDias('08:30')
  veces(8, () => venta(noche, [menu.smash, menu.papas, arosId]))
  venta(noche, [menu.smash, arosId])
  venta(noche, [menu.smash, menu.coca])
  veces(6, () => venta(noche, [menu.coca]))
  veces(2, () => venta(noche, [menu.beef, menu.coca]))
  veces(6, () => venta(manana, [menu.smash, jugoId]))
  veces(2, () => venta(manana, [menu.smash, menu.papas]))
  veces(4, () => venta(manana, [menu.coca]))
  // Ruido que NO cuenta: anulada y borrador (solo paid / partial_return arman pares).
  veces(5, () => venta(noche, [menu.beef, menu.papas], 'cancelled'))
  // Ventas recién sembradas: el dueño guarda su configuración y los pares se recalculan (la caché es de 10 min).
  const cfg = await (await api.get('/api/servicio/config')).json() as { ajustes: Record<string, unknown> }
  expect((await api.put('/api/servicio/config', { data: { ajustes: cfg.ajustes, rituales: [] } })).status()).toBe(200)
  await api.dispose()
})

test.afterAll(async () => {
  if (!t) return
  limpiarCuentas()
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${t.businessId}`)
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM users WHERE email IN ('${MESERO_EMAIL}', '${CAJERO_EMAIL}') AND business_id=${t.businessId}`)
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
  await page.getByTestId('caja-buscar').fill('')
}
const tarjeta = (page: Page) => page.getByTestId('antonio')
const draftId = (etiqueta: string): number => Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='${etiqueta}'`))
const fila = (cuenta: number, producto: number): string => one(
  `SELECT CONCAT(tipo,'|',resultado,'|',user_id,'|',IFNULL(origen_id,0),'|',franja,'|',IFNULL(precio_usd,'-')) FROM servicio_sugerencias
   WHERE business_id=${t.businessId} AND cuenta_id=${cuenta} AND producto_id=${producto}`)

interface Ctx { combina: { activo: boolean; pares: Record<string, Record<string, Array<{ id: number; soporte: number; confianza: number; lift: number }>>>; productos: Record<string, { id: number; cost_per_unit_usd: number | null }> } }

/* ── Configuración ── */

test('V01 — Configuración › Servicio: «Combina con…» encendido por defecto, umbrales editables y guardados (DB)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  await page.goto('/configuracion?tab=servicio')
  await expect(page.getByTestId('tab-servicio')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Sugerir lo que combina' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('servicio-soporte')).toHaveValue('3')
  await page.getByTestId('servicio-confianza').fill('30')
  await page.getByRole('button', { name: 'Guardar servicio' }).click()
  await expect(page.getByText('Servicio guardado')).toBeVisible({ timeout: 10_000 })
  expect(one(`SELECT JSON_EXTRACT(settings, '$.servicio_tips.confianza_min') FROM businesses WHERE id=${t.businessId}`)).toBe('30')
  expect(one(`SELECT JSON_EXTRACT(settings, '$.servicio_tips.combina_activo') FROM businesses WHERE id=${t.businessId}`)).toBe('true')
  await page.locator('[data-ajuste="combina"]').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(CAPTURAS, 'sugerencias-config-1440.png') })
  // Vuelta a 25 por la API del dueño (además deja la caché de pares limpia con las ventas sembradas).
  const api = await apiCaja(t)
  const cfg = await (await api.get('/api/servicio/config')).json() as { ajustes: Record<string, unknown> }
  const r = await api.put('/api/servicio/config', { data: { ajustes: { ...cfg.ajustes, confianza_min: 25 }, rituales: [] } })
  expect(r.status()).toBe(200)
  await api.dispose()
  expect(one(`SELECT JSON_EXTRACT(settings, '$.servicio_tips.confianza_min') FROM businesses WHERE id=${t.businessId}`)).toBe('25')
})

/* ── Motor de pares (API) ── */

test('V02 — contexto: par fuerte por franja (noche Smash→Papas, mañana Smash→Jugo), el débil no, el agotado nunca, sin costo', async () => {
  const api = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await tokenMesero()}` } })
  const r = await api.get('/api/servicio/contexto')
  expect(r.status()).toBe(200)
  const c = (await r.json() as Ctx).combina
  await api.dispose()
  expect(c.activo).toBe(true)
  const s = String(menu.smash)
  // Noche (18 tickets): Aros (90 %) va primero en los pares, pero no está entre los ofrecibles (agotado); Papas 80 %, lift 1.8.
  expect(c.pares.noche[s].map(p => p.id)).toEqual([arosId, menu.papas])
  const papas = c.pares.noche[s][1]
  expect(papas).toEqual({ id: menu.papas, soporte: 8, confianza: 0.8, lift: 1.8 })
  expect(c.productos[String(arosId)]).toBeUndefined()
  expect(c.productos[String(menu.papas)]).toBeDefined()
  // Débil: Smash→Coca (1 ticket) no pasa; Beef no tiene pares (2 tickets con Coca, y las anuladas no cuentan).
  expect(c.pares.noche[s].map(p => p.id)).not.toContain(menu.coca)
  expect(c.pares.noche[String(menu.beef)]).toBeUndefined()
  expect(c.pares.todo[String(menu.beef)]).toBeUndefined()
  // Mañana: Smash→Jugo 75 % (lift 1.5); Smash→Papas solo 2 tickets: no pasa.
  expect(c.pares.manana[s]).toEqual([{ id: jugoId, soporte: 6, confianza: 0.75, lift: 1.5 }])
  // Nada de costo en lo que viaja a la tableta.
  expect(Object.values(c.productos).every(p => p.cost_per_unit_usd === null)).toBe(true)
})

/* ── Tableta ── */

test('V03 — noche: la mesa pide Smash → Antonio sugiere Papas (nunca Aros agotado), «Agregar» la suma y queda medido', async ({ browser }) => {
  limpiarCuentas()
  const { ctx, page } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await page.clock.install({ time: hoyALas('20:40') })
    await abrirMesero(page)
    await nuevaCuenta(page, 'ZZ Mesa 7')
    await expect(tarjeta(page)).toHaveCount(0)
    await agregar(page, 'smash', 'Smash Burger')
    await expect(tarjeta(page)).toHaveCount(1, { timeout: 15_000 })
    await expect(tarjeta(page)).toHaveAttribute('data-momento', 'combina')
    await expect(page.getByTestId('antonio-texto')).toHaveText('Ofrece Papas Rústicas')
    await expect(page.getByTestId('antonio-contexto')).toHaveText('ZZ Mesa 7 pidió Smash Burger: el 80 % de quienes lo piden también lleva Papas Rústicas.')
    await expect(page.getByTestId('antonio-sugerencia')).toContainText('Papas Rústicas')
    await expect(page.getByTestId('antonio-sugerencia')).not.toContainText('Aros')
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(CAPTURAS, 'sugerencias-combina-1194.png') })
    const id = draftId('ZZ Mesa 7')
    mesa7Id = id
    await expect.poll(() => fila(id, menu.papas)).toBe(`combina|mostrada|${meseroId}|${menu.smash}|noche|-`)
    await page.getByTestId('antonio-agregar').click()
    await expect(tarjeta(page)).toHaveCount(0)
    // La línea está en la cuenta (DB) y la sugerencia quedó agregada, con usuario, cuenta, producto, origen, franja y precio.
    await expect.poll(() => one(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${id} AND product_id=${menu.papas}`), { timeout: 10_000 }).toBe('1')
    await expect.poll(() => fila(id, menu.papas)).toBe(`combina|agregada|${meseroId}|${menu.smash}|noche|3.5000`)
    // Nunca se registró Aros.
    expect(one(`SELECT COUNT(*) FROM servicio_sugerencias WHERE business_id=${t.businessId} AND producto_id=${arosId}`)).toBe('0')
    // Una sola sugerencia por momento: con Smash y Papas ya en la cuenta no vuelve a salir otra.
    await page.clock.runFor(12_000)
    await expect(tarjeta(page)).toHaveCount(0)
  } finally {
    await ctx.close()
  }
})

test('V04 — la franja horaria cambia la sugerencia: a la mañana Smash → Jugo; «Ahora no» queda como ignorada', async ({ browser }) => {
  limpiarCuentas() // la Mesa 7 de V03 (borrador) también podría sugerir Jugo a esta hora: cada test con su sola cuenta
  const { ctx, page } = await tableta(browser, { width: 390, height: 844 })
  try {
    await page.clock.install({ time: hoyALas('08:40') })
    await abrirMesero(page)
    await nuevaCuenta(page, 'ZZ Mesa 8')
    await page.getByRole('button', { name: /^Productos/ }).click()
    await agregar(page, 'smash', 'Smash Burger')
    await expect(tarjeta(page)).toHaveCount(1, { timeout: 15_000 })
    await expect(page.getByTestId('antonio-texto')).toHaveText('Ofrece Jugo ZZ')
    await expect(page.getByTestId('antonio-contexto')).toContainText('el 75 %')
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(CAPTURAS, 'sugerencias-combina-390.png') })
    // En el teléfono la tarjeta va compacta: "Ahora no" es la X.
    await page.getByTestId('antonio-cerrar').click()
    const id = draftId('ZZ Mesa 8')
    await expect.poll(() => fila(id, jugoId)).toBe(`combina|ignorada|${meseroId}|${menu.smash}|manana|-`)
    expect(one(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${id} AND product_id=${jugoId}`)).toBe('0')
  } finally {
    await ctx.close()
  }
})

test('V05 — el par débil no se sugiere: Beef Burger (2 tickets con Coca) no da tarjeta', async ({ browser }) => {
  limpiarCuentas()
  const { ctx, page } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await page.clock.install({ time: hoyALas('20:45') })
    await abrirMesero(page)
    await nuevaCuenta(page, 'ZZ Mesa 9')
    await agregar(page, 'beef', 'Beef Burger')
    await page.clock.runFor(15_000)
    await expect(tarjeta(page)).toHaveCount(0)
    expect(one(`SELECT COUNT(*) FROM servicio_sugerencias WHERE business_id=${t.businessId} AND cuenta_id=${draftId('ZZ Mesa 9')}`)).toBe('0')
  } finally {
    await ctx.close()
  }
})

/* ── Panel del dueño ── */

test('V06 — Reportes › Venta sugerida: tasa, $ cobrados de lo agregado, top pares; 403 para el mesero y sin acceso del cajero', async ({ page }) => {
  const admin = await apiCaja(t)
  let d = await (await admin.get('/api/reports/venta-sugerida')).json() as {
    mostradas: number; agregadas: number; tasa: number; generado: { usd: number; bs: number; cobradas: number }
    top: Array<{ origen: string | null; producto: string; agregadas: number; usd: number }>
    detectados: Array<{ origen: string; producto: string; confianza: number }>
  }
  expect([d.mostradas, d.agregadas, d.tasa]).toEqual([2, 1, 0.5])
  // Agregada pero la cuenta aún no se cobra: no hay "generado".
  expect(d.generado).toEqual({ usd: 0, bs: 0, cobradas: 0 })
  // Pares de todo el día (30 tickets): Smash→Papas 10 de 18 = 0.556.
  expect(d.detectados).toContainEqual(expect.objectContaining({ origen: 'Smash Burger', producto: 'Papas Rústicas', confianza: 0.556 }))

  // Se cobra la Mesa 7 (venta realizada que nace del borrador: atencion_draft_id) → cuenta 1 unidad de Papas a su precio.
  venta(new Date().toISOString().slice(0, 19).replace('T', ' '), [menu.smash, menu.papas], 'paid', mesa7Id)
  d = await (await admin.get('/api/reports/venta-sugerida')).json() as typeof d
  expect(d.generado).toEqual({ usd: 3.5, bs: 140, cobradas: 1 })
  expect(d.top[0]).toMatchObject({ origen: 'Smash Burger', producto: 'Papas Rústicas', agregadas: 1, usd: 3.5 })
  await admin.dispose()

  // Mesero: 403. Cajero: /api/reports no es suyo (el middleware lo manda al POS) y la página lo devuelve al POS.
  const mesero = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await tokenMesero()}` } })
  expect((await mesero.get('/api/reports/venta-sugerida')).status()).toBe(403)
  await mesero.dispose()
  const cajero = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(cajeroId, 'cashier', 'ZZ Cajera Ivi')}` } })
  const rc = await cajero.get('/api/reports/venta-sugerida', { maxRedirects: 0 })
  expect(rc.status()).not.toBe(200)
  await cajero.dispose()

  // La pantalla del dueño muestra lo mismo.
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  await page.goto('/reportes/venta-sugerida')
  const resumen = page.getByTestId('vs-resumen')
  await expect(resumen).toHaveAttribute('data-agregadas', '1', { timeout: 30_000 })
  await expect(resumen).toHaveAttribute('data-usd', '3.5')
  await expect(page.getByTestId('vs-top')).toContainText('Papas Rústicas')
  await expect(page.getByText('$3.50').first()).toBeVisible()
  await expect(page.getByText('Bs. 140.00').first()).toBeVisible()
  await expect(page.getByTestId('vs-detectados')).toContainText('Smash Burger')
  await page.screenshot({ path: path.join(CAPTURAS, 'sugerencias-panel-1440.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: path.join(CAPTURAS, 'sugerencias-panel-390.png'), fullPage: true })
})
