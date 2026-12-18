/**
 * F6 — Certificación del servicio inteligente (CLI-C, rama chore/certificacion-servicio).
 * Punto 1: "Nunca bloquea el cobro ni el marchar". Con el asistente encendido y su tarjeta VISIBLE, la API de servicio
 * se cae (500, o cuelga sin responder) y aun así: Cobrar (POS clásico y Modo Caja), Marchar y Pedir la cuenta (/mesero,
 * Modo Caja) y Enviar a cocina (Pedidos) funcionan, con el resultado verificado en la DB. Cobrar no queda tapado por la
 * tarjeta (elementFromPoint) en 1280, 1194 y 390.
 * Corre SOLO en el tenant "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/certificacion-servicio.spec.ts
 */
import { test, expect, request as pwRequest, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { mkdirSync, writeFileSync } from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'
import { PLANTILLA_CATALOGO, PLANTILLA_COMIDA } from '../src/lib/servicio/momentos'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const CAPTURAS = path.join(__dirname, '__capturas__', 'certificacion-servicio')
const CAJERO_EMAIL = 'zzcaja-cajero-cert@example.test'
const MESERO_EMAIL = 'zzcaja-mesero-cert@example.test'
type Falla = '500' | 'cuelga'

let t: CajaTenant
let menu: Menu
let cajeroId = 0
let meseroId = 0
let negocioOriginal = ''
const errores: Array<{ escenario: string; error: string }> = []
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

function settings(cuentas: boolean): void {
  assertCajaTenant(t.businessId)
  const servicio = { activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 10, usuarios_off: [], tipos_categoria: {}, combina_activo: true }
  sql(`UPDATE businesses SET settings='${JSON.stringify({ pos_modo_cuentas: cuentas, pos_modo_mesero: cuentas, servicio_tips: servicio })}' WHERE id=${t.businessId}`)
}
async function token(userId: number, role: string, name: string): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId, businessId: t.businessId, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function contexto(browser: Browser, userId: number, role: string, name: string, viewport: { width: number; height: number }, escenario: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport, hasTouch: role === 'mesero' })
  await ctx.addCookies([{ name: 'activopos_session', value: await token(userId, role, name), url: BASE }])
  const page = await ctx.newPage()
  ctx.on('page', p => { if (p !== page) void p.close().catch(() => undefined) }) // ventanas de impresión (comanda)
  page.on('pageerror', e => errores.push({ escenario, error: e.message }))
  return { ctx, page }
}
/** La API de servicio se cae: 500, o la petición queda colgada sin respuesta (timeout del lado del cliente). */
async function caerServicio(page: Page, falla: Falla): Promise<void> {
  await page.route('**/api/servicio/**', route => {
    if (falla === '500') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"caída simulada"}' })
    return new Promise<void>(() => undefined) // nunca responde
  })
}
/** El botón está libre: el punto central lo recibe él (o un hijo), no la tarjeta del asistente. */
async function libre(page: Page, testIdORol: ReturnType<Page['getByTestId']>): Promise<void> {
  await expect(testIdORol).toBeVisible()
  const ok = await testIdORol.evaluate(el => {
    const r = el.getBoundingClientRect()
    const arriba = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!arriba && (arriba === el || el.contains(arriba))
  })
  expect(ok, 'el botón no debe quedar tapado').toBe(true)
}
const tarjeta = (page: Page) => page.getByTestId('antonio')

function limpiar(): void {
  assertCajaTenant(t.businessId)
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
  if (ids.length > 0) {
    sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
    sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
  }
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${t.businessId}`)
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  negocioOriginal = one(`SELECT CONCAT_WS('|', catalog_plan, subscription_active, COALESCE(modules_enabled,''), catalog_template) FROM businesses WHERE id=${t.businessId}`)
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  settings(false)
  for (const [email, nombre, rol] of [[CAJERO_EMAIL, 'ZZ Cajera Cert', 'cashier'], [MESERO_EMAIL, 'ZZ Mesero Cert', 'mesero']]) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  }
  cajeroId = Number(one(`SELECT id FROM users WHERE email='${CAJERO_EMAIL}' AND business_id=${t.businessId}`))
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  await api.dispose()
  const rituales = [...PLANTILLA_COMIDA, ...PLANTILLA_CATALOGO]
  rituales.forEach((r, i) => sql(`INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, updated_at)
    VALUES (${t.businessId}, '${r.texto}', '${r.momento}', 1, ${i}, NOW(3))`))
  // Pedidos → cocina: plantilla Carta + módulo KDS (se restaura en afterAll).
  sql(`UPDATE businesses SET catalog_template='carta', catalog_plan='operacion', subscription_active=1, modules_enabled=CONCAT(COALESCE(NULLIF(modules_enabled,''),'pos'),',kds') WHERE id=${t.businessId}`)
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${t.businessId}`)
  mkdirSync(CAPTURAS, { recursive: true })
})

test.afterAll(async () => {
  if (!t) return
  limpiar()
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM users WHERE email IN ('${CAJERO_EMAIL}', '${MESERO_EMAIL}') AND business_id=${t.businessId}`)
  assertCajaTenant(t.businessId)
  const [plan, activo, modulos, plantilla] = negocioOriginal.split('|')
  sql(`UPDATE businesses SET settings='{}', catalog_template='${plantilla || 'generic'}', catalog_plan='${plan}', subscription_active=${Number(activo) || 0}, modules_enabled=${modulos ? `'${modulos}'` : 'NULL'} WHERE id=${t.businessId}`)
  writeFileSync(path.join(CAPTURAS, 'errores-pagina.json'), JSON.stringify(errores, null, 2))
})

/* ── POS clásico: Cobrar con la API caída (1280 · 1194 · 390) ── */

for (const v of [
  { w: 1280, h: 800, falla: '500' as Falla, boton: 'Procesar Pago' },
  { w: 1194, h: 834, falla: 'cuelga' as Falla, boton: 'Procesar Pago' },
  { w: 390, h: 844, falla: '500' as Falla, boton: 'Cobrar' },
]) {
  test(`N1 POS clásico ${v.w} · API ${v.falla}: Cobrar libre y la venta se registra`, async ({ browser }) => {
    limpiar()
    settings(false)
    const { ctx, page } = await contexto(browser, cajeroId, 'cashier', 'ZZ Cajera Cert', { width: v.w, height: v.h }, `pos-${v.w}-${v.falla}`)
    const apiCajera = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(cajeroId, 'cashier', 'ZZ Cajera Cert')}` } })
    const abri = await openOwnCashRegister(apiCajera)
    try {
      const pagadasAntes = Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='paid'`))
      await page.goto('/pos')
      const box = page.getByPlaceholder('Buscar producto o código...')
      await expect(box).toBeVisible({ timeout: 30_000 })
      await box.fill('Coca')
      await page.getByTestId('product-card').filter({ hasText: 'Coca Cola' }).first().click()
      await expect(page.getByTestId('ticket-line')).toHaveCount(1, { timeout: 10_000 })
      await box.fill('')
      await expect(tarjeta(page)).toBeVisible({ timeout: 20_000 })
      await caerServicio(page, v.falla)
      const cobrar = page.getByRole('button', { name: v.boton, exact: true })
      await expect(cobrar).toBeEnabled()
      await libre(page, cobrar)
      await page.screenshot({ path: path.join(CAPTURAS, `n1-pos-${v.w}-${v.falla}.png`) })
      // Tocar la tarjeta con la API caída no rompe nada.
      await page.getByTestId('antonio-hecho').click()
      await cobrar.click()
      const dlg = page.getByRole('dialog', { name: 'Procesar Pago' })
      await dlg.getByRole('button', { name: /^Efectivo USD$/ }).click()
      await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
      await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 20_000 })
      await expect.poll(() => Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='paid'`))).toBe(pagadasAntes + 1)
    } finally {
      if (abri) await closeOwnCashRegister(apiCajera)
      await apiCajera.dispose()
      await ctx.close()
    }
  })
}

/* ── Modo Caja: Marchar y Cobrar con la API caída (1280 · 1194) ── */

for (const v of [
  { w: 1280, h: 800, falla: 'cuelga' as Falla },
  { w: 1194, h: 834, falla: '500' as Falla },
]) {
  test(`N2 Modo Caja ${v.w} · API ${v.falla}: Marchar y Cobrar funcionan`, async ({ browser }) => {
    limpiar()
    settings(true)
    const api = await apiCaja(t)
    const abri = await openOwnCashRegister(api)
    const etiqueta = `ZZ Barra ${v.w}`
    const { ctx, page } = await contexto(browser, t.adminId, 'admin', 'ZZ Caja Admin', { width: v.w, height: v.h }, `caja-${v.w}-${v.falla}`)
    try {
      expect((await api.post('/api/pos/drafts', { data: { label: etiqueta, items: [{ product_id: menu.smash, quantity: 1 }] } })).status()).toBe(201)
      await page.goto('/pos')
      await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
      if (!(await page.getByTestId('cuenta-fila').first().isVisible())) await page.getByRole('button', { name: /^Cuentas/ }).first().click()
      await page.getByTestId('cuenta-fila').filter({ hasText: etiqueta }).click()
      await expect(tarjeta(page)).toHaveCount(1, { timeout: 20_000 })
      await caerServicio(page, v.falla)
      await libre(page, page.getByTestId('cuenta-cobrar'))
      await libre(page, page.getByTestId('cuenta-marchar'))
      await page.screenshot({ path: path.join(CAPTURAS, `n2-caja-${v.w}-${v.falla}.png`) })
      await page.getByTestId('cuenta-marchar').click()
      await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado', { timeout: 15_000 })
      await page.getByTestId('cuenta-cobrar').click()
      const dlg = page.getByRole('dialog', { name: 'Procesar Pago' })
      await dlg.getByRole('button', { name: /^Efectivo USD$/ }).click()
      await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
      await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 20_000 })
      await expect.poll(() => one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='${etiqueta}'`)).toBe('0')
      expect(Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='paid' AND total_usd > 0`))).toBeGreaterThan(0)
    } finally {
      if (abri) await closeOwnCashRegister(api)
      await api.dispose()
      await ctx.close()
    }
  })
}

/* ── /mesero: Marchar y Pedir la cuenta con la API caída (1194 · 820) ── */

for (const v of [
  { w: 1194, h: 834, falla: '500' as Falla },
  { w: 820, h: 1180, falla: 'cuelga' as Falla },
]) {
  test(`N3 /mesero ${v.w} · API ${v.falla}: Marchar y Pedir la cuenta funcionan`, async ({ browser }) => {
    limpiar()
    settings(true)
    const etiqueta = `ZZ Mesa ${v.w}`
    const { ctx, page } = await contexto(browser, meseroId, 'mesero', 'ZZ Mesero Cert', { width: v.w, height: v.h }, `mesero-${v.w}-${v.falla}`)
    try {
      await page.goto('/mesero')
      await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
      const nueva = page.getByTestId('mesero-nueva')
      if (!(await nueva.isVisible())) await page.getByTestId('mesero-boton-cuentas').click()
      await nueva.click()
      await page.getByTestId('nueva-cuenta-etiqueta').fill(etiqueta)
      await page.getByTestId('nueva-cuenta-crear').click()
      await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(etiqueta)
      await expect(tarjeta(page)).toHaveCount(1, { timeout: 20_000 })
      await caerServicio(page, v.falla)
      await page.getByTestId('caja-buscar').fill('smash')
      await page.getByTestId('caja-producto').filter({ hasText: 'Smash Burger' }).first().click()
      await page.getByTestId('caja-buscar').fill('')
      await expect.poll(() => one(`SELECT COUNT(*) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${t.businessId} AND s.draft_label='${etiqueta}'`), { timeout: 15_000 }).toBe('1')
      await libre(page, page.getByTestId('mesero-marchar'))
      await page.screenshot({ path: path.join(CAPTURAS, `n3-mesero-${v.w}-${v.falla}.png`) })
      await page.getByTestId('mesero-marchar').click()
      await expect(page.getByTestId('mesero-marchado')).toContainText('Marchado 1 vez', { timeout: 15_000 })
      await libre(page, page.getByTestId('mesero-pedir-cuenta'))
      await page.getByTestId('mesero-pedir-cuenta').click()
      await expect(page.getByTestId('mesero-pedir-cuenta')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
    } finally {
      await ctx.close()
    }
  })
}

/* ── Pedidos: Enviar a cocina con la API caída (1440) ── */

test('N4 Pedidos 1440 · API 500: «Enviar a cocina» envía el pedido cobrado', async ({ browser }) => {
  limpiar()
  settings(false)
  const numero = `ZZCERT-${Date.now() % 100000}`
  sql(`INSERT INTO orders (business_id, order_number, status, origin, client_name, client_phone, payment_kind, total_usd, total_bs, rate_used, send_to_kds, created_at, updated_at)
       VALUES (${t.businessId}, '${numero}', 'received', 'catalog', 'ZZ Cliente Cert', '04145550009', 'bs', 8.00, 320.00, 40.0000, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`)
  const oid = Number(one(`SELECT id FROM orders WHERE order_number='${numero}' AND business_id=${t.businessId}`))
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, course) VALUES (${oid}, ${menu.smash}, 'Smash Burger', 1, 8, 8, 1)`)
  const api = await apiCaja(t)
  const abri = await openOwnCashRegister(api)
  const pago = Number(one(`SELECT id FROM payment_methods WHERE business_id=${t.businessId} AND name='Pago Móvil'`))
  const { ctx, page } = await contexto(browser, t.adminId, 'admin', 'ZZ Caja Admin', { width: 1440, height: 900 }, 'pedidos-1440-500')
  try {
    const cobro = await api.post(`/api/orders/${oid}/cobrar`, { data: { payment_method_id: pago } })
    expect(cobro.status(), await cobro.text()).toBe(200)
    await page.goto('/pedidos')
    await expect(tarjeta(page)).toBeVisible({ timeout: 30_000 })
    await caerServicio(page, '500')
    const enviar = page.getByRole('button', { name: `Enviar a cocina el pedido ${numero}` })
    await expect(enviar).toBeEnabled({ timeout: 15_000 })
    await libre(page, enviar)
    await page.screenshot({ path: path.join(CAPTURAS, 'n4-pedidos-1440-500.png') })
    await enviar.click()
    await expect.poll(() => one(`SELECT send_to_kds FROM orders WHERE id=${oid} AND business_id=${t.businessId}`), { timeout: 15_000 }).toBe('1')
  } finally {
    if (abri) await closeOwnCashRegister(api)
    await api.dispose()
    await ctx.close()
  }
})

/* ── Fix P1-3: el MOTOR lanza (contexto mal formado) y la pantalla sigue viva ──
 * /api/servicio/contexto responde 200 con un ritual nulo: reglasDe() lanza un TypeError dentro de useServicio. Sin el
 * límite (AsistenteSeguro) y sin la protección del hook, la pantalla entera se desmontaba. Ahora el asistente desaparece
 * y Cobrar / Marchar / Enviar a cocina funcionan y quedan en la DB, sin errores de página. */
async function romperMotor(page: Page): Promise<void> {
  await page.route('**/api/servicio/contexto', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ activo: true, apagadoPorMi: false, rituales: [null], combina: { activo: true } }),
  }))
}
function sinErrores(escenario: string): void {
  expect(errores.filter(e => e.escenario === escenario), 'sin errores de página').toEqual([])
}

test('N5a POS clásico · motor roto: Cobrar funciona y la venta se registra', async ({ browser }) => {
  limpiar()
  settings(false)
  const escenario = 'motor-pos'
  const { ctx, page } = await contexto(browser, cajeroId, 'cashier', 'ZZ Cajera Cert', { width: 1280, height: 800 }, escenario)
  const apiCajera = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(cajeroId, 'cashier', 'ZZ Cajera Cert')}` } })
  const abri = await openOwnCashRegister(apiCajera)
  try {
    await romperMotor(page)
    const pagadasAntes = Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='paid'`))
    await page.goto('/pos')
    const box = page.getByPlaceholder('Buscar producto o código...')
    await expect(box).toBeVisible({ timeout: 30_000 })
    await box.fill('Coca')
    await page.getByTestId('product-card').filter({ hasText: 'Coca Cola' }).first().click()
    await expect(page.getByTestId('ticket-line')).toHaveCount(1, { timeout: 10_000 })
    await expect(tarjeta(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Procesar Pago', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: 'Procesar Pago' })
    await dlg.getByRole('button', { name: /^Efectivo USD$/ }).click()
    await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='paid'`))).toBe(pagadasAntes + 1)
    sinErrores(escenario)
  } finally {
    if (abri) await closeOwnCashRegister(apiCajera)
    await apiCajera.dispose()
    await ctx.close()
  }
})

test('N5b Modo Caja · motor roto: Marchar y Cobrar funcionan', async ({ browser }) => {
  limpiar()
  settings(true)
  const escenario = 'motor-caja'
  const api = await apiCaja(t)
  const abri = await openOwnCashRegister(api)
  const etiqueta = 'ZZ Barra Motor'
  const { ctx, page } = await contexto(browser, t.adminId, 'admin', 'ZZ Caja Admin', { width: 1280, height: 800 }, escenario)
  try {
    await romperMotor(page)
    expect((await api.post('/api/pos/drafts', { data: { label: etiqueta, items: [{ product_id: menu.smash, quantity: 1 }] } })).status()).toBe(201)
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
    if (!(await page.getByTestId('cuenta-fila').first().isVisible())) await page.getByRole('button', { name: /^Cuentas/ }).first().click()
    // Espera a que la pantalla termine de cargar (sin la tarjeta no hay otra señal): un toque antes de que la caja hidrate
    // la cuenta activa la guarda vacía (carrera previa de Modo Caja, ver reporte; fuera del alcance de este fix).
    const fila = page.getByTestId('cuenta-fila').filter({ hasText: etiqueta })
    await expect(fila).toContainText('1 plato', { timeout: 15_000 })
    await page.waitForLoadState('networkidle')
    await fila.click()
    await expect(page.getByTestId('cuenta-marchar')).toBeEnabled({ timeout: 15_000 })
    await page.getByTestId('cuenta-marchar').click()
    await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado', { timeout: 15_000 })
    await expect(tarjeta(page)).toHaveCount(0)
    await page.getByTestId('cuenta-cobrar').click()
    const dlg = page.getByRole('dialog', { name: 'Procesar Pago' })
    await dlg.getByRole('button', { name: /^Efectivo USD$/ }).click()
    await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='${etiqueta}'`)).toBe('0')
    sinErrores(escenario)
  } finally {
    if (abri) await closeOwnCashRegister(api)
    await api.dispose()
    await ctx.close()
  }
})

test('N5c /mesero · motor roto: Marchar y Pedir la cuenta funcionan', async ({ browser }) => {
  limpiar()
  settings(true)
  const escenario = 'motor-mesero'
  const etiqueta = 'ZZ Mesa Motor'
  const { ctx, page } = await contexto(browser, meseroId, 'mesero', 'ZZ Mesero Cert', { width: 1194, height: 834 }, escenario)
  try {
    await romperMotor(page)
    await page.goto('/mesero')
    await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
    const nueva = page.getByTestId('mesero-nueva')
    if (!(await nueva.isVisible())) await page.getByTestId('mesero-boton-cuentas').click()
    await nueva.click()
    await page.getByTestId('nueva-cuenta-etiqueta').fill(etiqueta)
    await page.getByTestId('nueva-cuenta-crear').click()
    await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(etiqueta)
    await page.getByTestId('caja-buscar').fill('smash')
    await page.getByTestId('caja-producto').filter({ hasText: 'Smash Burger' }).first().click()
    await page.getByTestId('caja-buscar').fill('')
    await expect.poll(() => one(`SELECT COUNT(*) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${t.businessId} AND s.draft_label='${etiqueta}'`), { timeout: 15_000 }).toBe('1')
    await page.getByTestId('mesero-marchar').click()
    await expect(page.getByTestId('mesero-marchado')).toContainText('Marchado 1 vez', { timeout: 15_000 })
    await page.getByTestId('mesero-pedir-cuenta').click()
    await expect(page.getByTestId('mesero-pedir-cuenta')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
    await expect(tarjeta(page)).toHaveCount(0)
    sinErrores(escenario)
  } finally {
    await ctx.close()
  }
})

test('N5d Pedidos · motor roto: «Enviar a cocina» envía el pedido cobrado', async ({ browser }) => {
  limpiar()
  settings(false)
  const escenario = 'motor-pedidos'
  const numero = `ZZMOTOR-${Date.now() % 100000}`
  sql(`INSERT INTO orders (business_id, order_number, status, origin, client_name, client_phone, payment_kind, total_usd, total_bs, rate_used, send_to_kds, created_at, updated_at)
       VALUES (${t.businessId}, '${numero}', 'received', 'catalog', 'ZZ Cliente Motor', '04145550010', 'bs', 8.00, 320.00, 40.0000, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`)
  const oid = Number(one(`SELECT id FROM orders WHERE order_number='${numero}' AND business_id=${t.businessId}`))
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, course) VALUES (${oid}, ${menu.smash}, 'Smash Burger', 1, 8, 8, 1)`)
  const api = await apiCaja(t)
  const abri = await openOwnCashRegister(api)
  const pago = Number(one(`SELECT id FROM payment_methods WHERE business_id=${t.businessId} AND name='Pago Móvil'`))
  const { ctx, page } = await contexto(browser, t.adminId, 'admin', 'ZZ Caja Admin', { width: 1440, height: 900 }, escenario)
  try {
    await romperMotor(page)
    const cobro = await api.post(`/api/orders/${oid}/cobrar`, { data: { payment_method_id: pago } })
    expect(cobro.status(), await cobro.text()).toBe(200)
    await page.goto('/pedidos')
    const enviar = page.getByRole('button', { name: `Enviar a cocina el pedido ${numero}` })
    await expect(enviar).toBeEnabled({ timeout: 30_000 })
    await enviar.click()
    await expect.poll(() => one(`SELECT send_to_kds FROM orders WHERE id=${oid} AND business_id=${t.businessId}`), { timeout: 15_000 }).toBe('1')
    await expect(tarjeta(page)).toHaveCount(0)
    sinErrores(escenario)
  } finally {
    if (abri) await closeOwnCashRegister(api)
    await api.dispose()
    await ctx.close()
  }
})
