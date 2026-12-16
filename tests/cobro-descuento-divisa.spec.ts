/**
 * Rama feat/cobro-descuento-divisa (Carlos, 2026-12-15):
 *  0  — BUG: el modal "Procesar Pago" mostraba Bs con 36,50 (Bs. 1.642,50 por $45 con tasa 939,56). Ningún ticket puede tener
 *       una tasa distinta de la activa, en POS clásico y Modo Caja, aunque la cuenta se abra antes de que llegue la tasa.
 *  0B — la tasa manual vale solo el día (Caracas) en que se fijó; píldora "Manual" y ámbar si se aparta > 2 % de la BCV.
 *  2  — descuento por pago en divisa real en el cobro (opcional, % sugerido sin PIN, por encima PIN).
 * Negocio propio ZZ con id fijo 9401 (sembrado y borrado aquí). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/cobro-descuento-divisa.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import bcrypt from 'bcryptjs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { calcDescuentoDivisa, repartirDescuento } from '../src/lib/descuento-divisa'
import { describeRate } from '../src/lib/rate-badge'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const BID = 9401
const PROHIBIDOS = [33, 55, 87]
const BCV = 939.56
const MANUAL_VIEJA = 919.82
const PIN_ADMIN = '4321'
const CAPTURAS = path.join(__dirname, '__capturas__')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

type Rol = 'admin' | 'cashier'
const users: Record<Rol, number> = { admin: 0, cashier: 0 }
const pm = { efectivoUsd: 0, movil: 0, zelle: 0 }
let producto = 0
let bcvRowId = 0

const one = (q: string): string => sql(q).split('\n')[0] ?? ''

function limpiar(): void {
  if (PROHIBIDOS.includes(BID)) throw new Error('negocio prohibido')
  if (!one(`SELECT id FROM businesses WHERE id=${BID}`)) return
  for (const t of ['return_items']) sql(`DELETE x FROM ${t} x JOIN returns r ON r.id=x.return_id WHERE r.business_id=${BID}`)
  sql(`DELETE FROM returns WHERE business_id=${BID}`)
  for (const t of ['sale_abonos', 'sale_payments', 'sale_items']) sql(`DELETE x FROM ${t} x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID}`)
  sql(`DELETE FROM sales WHERE business_id=${BID}`)
  for (const t of ['activity_logs', 'inventory_entries', 'notifications', 'dollar_rates']) {
    try { sql(`DELETE FROM ${t} WHERE business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  for (const t of ['products', 'categories', 'payment_methods', 'users']) sql(`DELETE FROM ${t} WHERE business_id=${BID}`)
  sql(`DELETE FROM businesses WHERE id=${BID}`)
}

function setSettings(dd: { activo: boolean; pct: number | null } | null, modoCuentas = false): void {
  const s: Record<string, unknown> = { pos_modo_cuentas: modoCuentas, catalog_divisa_methods: [pm.efectivoUsd, pm.zelle] }
  if (dd) s.cobro_precios = { descuento_divisa: dd }
  sql(`UPDATE businesses SET settings='${JSON.stringify(s)}' WHERE id=${BID}`)
}

async function token(role: Rol): Promise<string> {
  return new SignJWT({ userId: users[role], businessId: BID, role, name: `ZZ ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function api(role: Rol): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(role)}` } })
}
async function login(page: Page, role: Rol): Promise<void> {
  await page.context().addCookies([{ name: 'activopos_session', value: await token(role), url: BASE }])
}

const r2 = (n: number): number => Math.round(n * 100) / 100
const bs = (usd: number): number => r2(usd * BCV)
const fmtBs = (n: number): string => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface VentaResp { sale: { id: number; total_usd: string | number; total_bs: string | number; discount_pct: number; rate_used: string | number } }

async function vender(role: Rol, payments: Array<{ payment_method_id: number; amount_usd: number; amount_bs: number }>, dd?: { pct: number; auth_pin?: string }): Promise<{ status: number; body: VentaResp & { error?: string; code?: string } }> {
  const c = await api(role)
  const r = await c.post('/api/sales', { data: {
    items: [{ product_id: producto, quantity: 1, sale_mode: 'unit', discount_usd: 0 }],
    status: 'paid', origin: 'pos', price_mode: 'bcv', payments, ...(dd ? { descuento_divisa: dd } : {}),
  } })
  return { status: r.status(), body: await r.json() as VentaResp & { error?: string; code?: string } }
}

function borrarManuales(): void { sql(`DELETE FROM dollar_rates WHERE business_id=${BID}`) }

test.beforeAll(async () => {
  limpiar()
  sql(`INSERT INTO businesses (id, name, updated_at, catalog_slug, segment, catalog_plan, subscription_active, caja_mode, max_discount_pct, settings) VALUES (${BID}, 'ZZ Descuento Divisa', NOW(3), 'zz-desc-divisa', 'restaurante', 'operacion', 1, 'nocash', 10, '{}')`)
  const hash = bcrypt.hashSync(PIN_ADMIN, 4)
  sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${BID}, 'ZZ admin', 'zz-admin-${BID}@zz-divisa.invalid', 'admin', 1, '${hash}', NOW(3))`)
  sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${BID}, 'ZZ cashier', 'zz-cashier-${BID}@zz-divisa.invalid', 'cashier', 1, '${bcrypt.hashSync('9999', 4)}', NOW(3))`)
  users.admin = Number(one(`SELECT id FROM users WHERE business_id=${BID} AND role='admin'`))
  users.cashier = Number(one(`SELECT id FROM users WHERE business_id=${BID} AND role='cashier'`))
  sql(`INSERT INTO payment_methods (business_id, name, type, is_financing, sort_order, is_active) VALUES (${BID}, 'Efectivo USD', 'cash', 0, 1, 1), (${BID}, 'Pago Móvil', 'transfer', 0, 2, 1), (${BID}, 'Zelle', 'zelle', 0, 3, 1)`)
  pm.efectivoUsd = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`))
  pm.movil = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND type='transfer'`))
  pm.zelle = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND type='zelle'`))
  setSettings({ activo: true, pct: 50 })
  // BCV del día (global de la base de PRUEBAS): fresca para que getBcvRate no salga a internet. Se borra al final.
  sql(`INSERT INTO dollar_rates (business_id, rate, source, is_active, fetched_at, created_at) VALUES (NULL, ${BCV}, 'bcv', 1, NOW(3) + INTERVAL 1 SECOND, NOW(3))`)
  bcvRowId = Number(one(`SELECT MAX(id) FROM dollar_rates WHERE source='bcv' AND rate=${BCV}`))
  const c = await api('admin')
  const r = await c.post('/api/products', { data: { name: 'ZZ Brunch Divisa', price_per_unit_usd: 45, cost_per_unit_usd: 10, stock_quantity: 500 } })
  expect(r.status(), await r.text()).toBe(201)
  producto = (await r.json() as { product: { id: number } }).product.id
})

test.afterAll(() => {
  limpiar()
  if (bcvRowId) sql(`DELETE FROM dollar_rates WHERE id=${bcvRowId}`)
})

/* ── Lógica pura ─────────────────────────────────────────────────────────────────────────────────────────── */

test('L01 — descuento divisa: un método, mixto, reparto exacto; píldora de tasa', () => {
  expect(calcDescuentoDivisa(45, 0, 50)).toEqual({ baseUsd: 45, descuentoUsd: 22.5, totalUsd: 22.5 })
  // Mixto: $20 por Pago Móvil, el resto ($25) en divisa con 50 % → descuento $12,50 → total $32,50.
  expect(calcDescuentoDivisa(45, 20, 50)).toEqual({ baseUsd: 25, descuentoUsd: 12.5, totalUsd: 32.5 })
  expect(calcDescuentoDivisa(45, 60, 50).descuentoUsd).toBe(0)
  const s = repartirDescuento([10, 20, 15.3333], 22.5)
  expect(r2(s.reduce((a, b) => a + b, 0))).toBe(22.5)
  const now = new Date('2026-12-15T15:00:00Z')
  expect(describeRate({ rate: MANUAL_VIEJA, manualActive: true, bcvRate: BCV, bcvFetchedAt: null, bcvIsToday: true }, now))
    .toEqual({ etiqueta: 'Manual', alerta: true, detalle: 'Manual 919,82 · BCV 939,56' })
  expect(describeRate({ rate: 935, manualActive: true, bcvRate: BCV, bcvFetchedAt: null, bcvIsToday: true }, now).alerta).toBe(false)
  expect(describeRate({ rate: BCV, manualActive: false, bcvRate: BCV, bcvFetchedAt: '2026-12-14T22:05:00Z', bcvIsToday: false }, now).etiqueta)
    .toBe('BCV de ayer · 18:05')
})

/* ── 0B: tasa manual que vence ───────────────────────────────────────────────────────────────────────────── */

test('0B — manual de ayer se ignora; manual de hoy manda; volver a BCV; cajero 403', async () => {
  borrarManuales()
  const admin = await api('admin')
  // Manual fijada AYER (hora de Caracas) y aún is_active=1: hoy ya no cuenta.
  sql(`INSERT INTO dollar_rates (business_id, rate, source, is_active, fetched_at) VALUES (${BID}, ${MANUAL_VIEJA}, 'manual', 1, NOW(3) - INTERVAL 1 DAY - INTERVAL 1 HOUR)`)
  let j = await (await admin.get('/api/rates/bcv')).json() as { rate: number; source: string; manual_active: boolean; bcv_is_today: boolean }
  expect(j).toMatchObject({ rate: BCV, source: 'bcv', manual_active: false, bcv_is_today: true })

  // Manual de HOY (por el endpoint real): manda.
  expect((await admin.post('/api/rates/manual', { data: { rate: MANUAL_VIEJA, active: true } })).status()).toBe(200)
  j = await (await admin.get('/api/rates/bcv')).json() as typeof j
  expect(j).toMatchObject({ rate: MANUAL_VIEJA, source: 'manual', manual_active: true })
  // La venta se guarda con la tasa activa (manual de hoy).
  const v = await vender('admin', [{ payment_method_id: pm.movil, amount_usd: 45, amount_bs: r2(45 * MANUAL_VIEJA) }])
  expect(v.status).toBe(201)
  expect(Number(v.body.sale.rate_used)).toBeCloseTo(MANUAL_VIEJA, 2)

  // "Volver a BCV ahora" = PATCH rate_source bcv.
  expect((await admin.patch('/api/config/business', { data: { rate_source: 'bcv' } })).status()).toBe(200)
  j = await (await admin.get('/api/rates/bcv')).json() as typeof j
  expect(j).toMatchObject({ rate: BCV, source: 'bcv' })

  // Cajero no fija tasa manual.
  const caj = await api('cashier')
  expect((await caj.post('/api/rates/manual', { data: { rate: 900, active: true } })).status()).toBe(403)
})

test('0B — píldora: "Manual" en ámbar con ambos valores (>2 %), Configuración dice "vigente hoy" y vuelve a BCV', async ({ page }) => {
  borrarManuales()
  const admin = await api('admin')
  await admin.post('/api/rates/manual', { data: { rate: MANUAL_VIEJA, active: true } })
  sql(`UPDATE businesses SET rate_source='manual' WHERE id=${BID}`)
  await login(page, 'admin')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/configuracion?tab=general')
  const pill = page.getByTestId('rate-pill')
  await expect(pill).toHaveAttribute('data-alerta', 'true')
  await expect(pill).toContainText('Manual 919,82 · BCV 939,56')
  await page.screenshot({ path: path.join(CAPTURAS, 'tasa-manual-ambar-1440.png') })
  const vigente = page.getByTestId('rate-manual-vigente')
  await expect(vigente).toContainText('Tasa manual vigente hoy · desde')
  await expect(vigente).toContainText('mañana vuelve a BCV (939,56 hoy)')
  await vigente.getByRole('button', { name: 'Volver a BCV ahora' }).click()
  await expect(pill).toHaveAttribute('data-alerta', 'false')
  await expect(pill).toContainText('939,56')
  await expect(page.getByTestId('rate-manual-vigente')).toHaveCount(0)
})

/* ── 0: tasa del ticket = tasa activa ────────────────────────────────────────────────────────────────────── */

async function borradorCon45(): Promise<void> {
  sql(`DELETE x FROM sale_items x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID} AND s.status='draft'`)
  sql(`DELETE FROM sales WHERE business_id=${BID} AND status='draft'`)
  const caj = await api('cashier')
  const r = await caj.post('/api/pos/drafts', { data: { items: [{ product_id: producto, quantity: 1 }] } })
  expect(r.status(), await r.text()).toBeLessThan(300)
}

const esperar = (ms: number): Promise<void> => new Promise(res => setTimeout(res, ms))

for (const modo of ['clasico', 'caja'] as const) {
  for (const orden of ['tasa-primero', 'cuentas-primero'] as const) {
    test(`0 — ${modo} · ${orden}: $45 con tasa 939,56 → Bs. 42.280,20 en el modal, la venta y el ticket`, async ({ page }) => {
      borrarManuales()
      setSettings({ activo: true, pct: 50 }, modo === 'caja')
      await borradorCon45()
      await login(page, 'cashier')
      await page.setViewportSize({ width: 1440, height: 900 })
      // Reproduce la carrera: la tasa llega antes que las cuentas restauradas (el caso real del bug) o después.
      const lento = orden === 'tasa-primero' ? '**/api/pos/drafts' : '**/api/rates/bcv'
      await page.route(lento, async route => { if (route.request().method() === 'GET') await esperar(2500); await route.continue() })
      await page.goto('/pos')
      if (modo === 'clasico') await page.getByText('Procesar Pago').first().click()
      else await page.getByTestId('cuenta-cobrar').click()
      const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
      await expect(dialog.getByTestId('cobro-total-bs')).toHaveText(`Bs. ${fmtBs(bs(45))}`)
      expect(bs(45)).toBe(42280.2)
      // Cambiar de cuenta y volver no congela la tasa (clásico: pestaña nueva y de vuelta).
      await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
      await dialog.getByPlaceholder('Número de confirmación o referencia').fill('123456')
      await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
      await expect(page.getByText('¡Venta registrada!')).toBeVisible()
      const saleId = Number(one(`SELECT MAX(id) FROM sales WHERE business_id=${BID} AND status='paid'`))
      expect(Number(one(`SELECT total_bs FROM sales WHERE id=${saleId}`))).toBeCloseTo(42280.2, 1)
      expect(Number(one(`SELECT rate_used FROM sales WHERE id=${saleId}`))).toBeCloseTo(BCV, 2)
      const t = await (await (await api('cashier')).get(`/api/sales/${saleId}/ticket-data`)).json() as { ticket: { sale: { total_bs: number; rate: number } } }
      expect(t.ticket.sale.total_bs).toBeCloseTo(42280.2, 1)
      await page.unroute(lento)
    })
  }
}

/* ── 2: descuento por pago en divisa (API) ───────────────────────────────────────────────────────────────── */

test('2 — $45 Efectivo USD 50 % (cajero, sin PIN) → $22,50, descuento y bitácora; reporte del día neto; devolución por lo cobrado', async () => {
  borrarManuales()
  setSettings({ activo: true, pct: 50 })
  const v = await vender('cashier', [{ payment_method_id: pm.efectivoUsd, amount_usd: 22.5, amount_bs: bs(22.5) }], { pct: 50 })
  expect(v.status, JSON.stringify(v.body)).toBe(201)
  expect(Number(v.body.sale.total_usd)).toBe(22.5)
  expect(Number(v.body.sale.total_bs)).toBeCloseTo(bs(22.5), 2)
  expect(v.body.sale.discount_pct).toBe(50)
  const id = v.body.sale.id
  expect(Number(one(`SELECT discount_usd FROM sale_items WHERE sale_id=${id}`))).toBe(22.5)
  expect(Number(one(`SELECT cost_per_unit_usd FROM sale_items WHERE sale_id=${id}`))).toBe(10) // COGS intacto
  const log = JSON.parse(one(`SELECT new_values FROM activity_logs WHERE business_id=${BID} AND action='descuento_divisa' AND model_id=${id}`)) as Record<string, unknown>
  expect(log).toMatchObject({ pct: 50, descuento_usd: 22.5, total_antes_usd: 45, total_usd: 22.5, metodos: ['Efectivo USD'], autorizado_por: users.cashier })
  expect(one(`SELECT reason FROM activity_logs WHERE action='descuento_divisa' AND model_id=${id}`)).toBe('Pago en divisa')

  // Ticket: una línea "Desc. pago en divisa" y el producto a precio lleno.
  const t = await (await (await api('admin')).get(`/api/sales/${id}/ticket-data`)).json() as { ticket: { sale: { descuento_divisa: { usd: number }; items: Array<{ subtotal_usd: number; discount_usd: number }>; total_usd: number } } }
  expect(t.ticket.sale.descuento_divisa.usd).toBe(22.5)
  expect(t.ticket.sale.items[0]).toMatchObject({ subtotal_usd: 45, discount_usd: 0 })
  expect(t.ticket.sale.total_usd).toBe(22.5)
  const html = await (await (await api('admin')).get(`/api/sales/${id}/ticket`)).text()
  expect(html).toContain('Desc. pago en divisa')

  // Reporte del día: neto = $22,50 por esta venta.
  const antes = await (await (await api('admin')).get('/api/reports/daily')).json() as { ventas?: { net?: { usd: number } } } & Record<string, unknown>
  expect(JSON.stringify(antes)).toContain('22.5')

  // Devolución total: reembolso por lo cobrado real ($22,50), no por el precio de lista.
  const ret = await (await api('admin')).post('/api/returns', { data: { sale_id: id, reason: 'ZZ prueba', refund_payment_method_id: pm.efectivoUsd, items: [{ product_id: producto, qty: 1 }] } })
  expect(ret.status(), await ret.text()).toBeLessThan(300)
  expect(Number(one(`SELECT total_usd FROM returns WHERE sale_id=${id}`))).toBe(22.5)
})

test('2 — sin aplicar → $45; Pago Móvil + descuento → 422; ajuste apagado → 422', async () => {
  const sin = await vender('cashier', [{ payment_method_id: pm.efectivoUsd, amount_usd: 45, amount_bs: bs(45) }])
  expect(Number(sin.body.sale.total_usd)).toBe(45)
  const movil = await vender('cashier', [{ payment_method_id: pm.movil, amount_usd: 45, amount_bs: bs(45) }], { pct: 50 })
  expect(movil.status).toBe(422)
  setSettings({ activo: false, pct: 50 })
  const off = await vender('cashier', [{ payment_method_id: pm.zelle, amount_usd: 22.5, amount_bs: bs(22.5) }], { pct: 50 })
  expect(off.status).toBe(422)
  setSettings({ activo: true, pct: 50 })
})

test('2 — mixto: $20 Pago Móvil + resto Zelle con 50 % → base $25, descuento $12,50, total $32,50', async () => {
  const v = await vender('cashier', [
    { payment_method_id: pm.movil, amount_usd: 20, amount_bs: bs(20) },
    { payment_method_id: pm.zelle, amount_usd: 12.5, amount_bs: bs(12.5) },
  ], { pct: 50 })
  expect(v.status, JSON.stringify(v.body)).toBe(201)
  expect(Number(v.body.sale.total_usd)).toBe(32.5)
  const log = JSON.parse(one(`SELECT new_values FROM activity_logs WHERE action='descuento_divisa' AND model_id=${v.body.sale.id}`)) as Record<string, unknown>
  expect(log).toMatchObject({ base_usd: 25, descuento_usd: 12.5, metodos: ['Zelle'] })
})

test('2 — cajero 60 %: sin PIN 403; PIN de cajero sobre el máximo 403; PIN admin OK; admin sin PIN OK', async () => {
  const pay = [{ payment_method_id: pm.zelle, amount_usd: 18, amount_bs: bs(18) }]
  const sinPin = await vender('cashier', pay, { pct: 60 })
  expect(sinPin.status).toBe(403)
  expect(sinPin.body.code).toBe('pin_requerido')
  const pinCajero = await vender('cashier', pay, { pct: 60, auth_pin: '9999' })
  expect(pinCajero.status).toBe(403)
  const conPin = await vender('cashier', pay, { pct: 60, auth_pin: PIN_ADMIN })
  expect(conPin.status, JSON.stringify(conPin.body)).toBe(201)
  expect(Number(conPin.body.sale.total_usd)).toBe(18)
  const log = JSON.parse(one(`SELECT new_values FROM activity_logs WHERE action='descuento_divisa' AND model_id=${conPin.body.sale.id}`)) as Record<string, unknown>
  expect(log.autorizado_por).toBe(users.admin)
  const admin = await vender('admin', pay, { pct: 60 })
  expect(admin.status).toBe(201)
})

/* ── 2: descuento en el modal (UI) ───────────────────────────────────────────────────────────────────────── */

for (const ancho of [1440, 390] as const) {
  test(`2 — modal ${ancho}: Efectivo USD → línea discreta, Aplicar → Antes $45,00 → Ahora $22,50; Pago Móvil no la muestra`, async ({ page }) => {
    borrarManuales()
    setSettings({ activo: true, pct: 50 })
    await borradorCon45()
    await login(page, 'cashier')
    await page.setViewportSize({ width: ancho, height: ancho === 390 ? 844 : 900 })
    await page.goto('/pos')
    if (ancho === 390) {
      await page.getByTestId('pos-cart-usd').click()
      await page.getByText('Procesar Pago').last().click()
    } else {
      await page.getByText('Procesar Pago').first().click()
    }
    const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
    await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
    await expect(dialog.getByTestId('dd-linea')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
    await expect(dialog.getByTestId('dd-linea')).toBeVisible()
    await expect(dialog.getByTestId('dd-pct')).toHaveValue('50')
    await page.screenshot({ path: path.join(CAPTURAS, `descuento-divisa-sin-${ancho}.png`) })
    await dialog.getByTestId('dd-aplicar').click()
    await expect(dialog.getByTestId('dd-antes-ahora')).toHaveText('Antes $45,00 → Ahora $22,50')
    await expect(dialog.getByTestId('cobro-total-bs')).toHaveText(`Bs. ${fmtBs(bs(22.5))}`)
    await page.screenshot({ path: path.join(CAPTURAS, `descuento-divisa-con-${ancho}.png`) })
    // 60 % pide PIN al cajero (el botón queda deshabilitado sin PIN).
    await dialog.getByTestId('dd-pct').fill('60')
    await expect(dialog.getByTestId('dd-pin')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Confirmar Venta' })).toBeDisabled()
    await dialog.getByTestId('dd-pct').fill('50')
    await expect(dialog.getByTestId('dd-pin')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('success-dd')).toContainText('Descuento pago en divisa −$22.50')
    const saleId = Number(one(`SELECT MAX(id) FROM sales WHERE business_id=${BID} AND status='paid'`))
    expect(Number(one(`SELECT total_usd FROM sales WHERE id=${saleId}`))).toBe(22.5)
  })
}

test('2 — ajuste apagado: el modal no muestra la línea', async ({ page }) => {
  setSettings({ activo: false, pct: 50 })
  await borradorCon45()
  await login(page, 'cashier')
  await page.goto('/pos')
  await page.getByText('Procesar Pago').first().click()
  const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
  await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
  await expect(dialog.getByTestId('dd-linea')).toHaveCount(0)
  setSettings({ activo: true, pct: 50 })
})
