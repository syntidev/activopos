/**
 * Rama feat/cierres-mesas-merma (Carlos, 2026-12-16):
 *  1 — descuento por pago en divisa en el cobro de Mesas (PATCH /api/sales/[id]/pay, misma librería que POST /api/sales).
 *  2 — cuenta impresa antes de cobrar (Modo Caja) y pre-cuenta de Mesas: "Pagando en divisa: $X (−N %)". No cambia el total.
 *  3 — merma al anular lo ya marchado (Modo Caja: accion 'anular' con merma; Mesas: cancelar con platos en cocina).
 *  4 — ± en líneas por peso del detalle de pedido: paso 0,1 kg y nunca sube por el "−".
 * Negocio propio ZZ con id fijo 9501 (sembrado y borrado aquí). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/cierres-mesas-merma.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import bcrypt from 'bcryptjs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { lineaPagandoEnDivisa } from '../src/lib/descuento-divisa'
import { layoutCuenta, trabajoCuenta } from '../src/lib/printing/comanda-layout'
import type { CuentaImpresion } from '../src/types/comanda'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const BID = 9501
const PROHIBIDOS = [33, 55, 87]
const BCV = 939.56
const CAPTURAS = process.env.CAPTURAS_DIR ?? path.join(__dirname, '__capturas__')
const MODULES = 'pos,inventory,caja,pedidos,catalog,finanzas,reportes,analytics,suppliers,kds'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

type Rol = 'admin' | 'cashier'
const users: Record<Rol, number> = { admin: 0, cashier: 0 }
const pm = { efectivoUsd: 0, movil: 0, zelle: 0 }
const prod = { pabellon: 0, arepa: 0, queso: 0, catId: 0 }
let bcvRowId = 0
let area = 0
let estacion = 0
const mesas: number[] = []

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const r2 = (n: number): number => Math.round(n * 100) / 100
const bs = (usd: number): number => r2(usd * BCV)

function limpiar(): void {
  if (PROHIBIDOS.includes(BID)) throw new Error('negocio prohibido')
  if (!one(`SELECT id FROM businesses WHERE id=${BID}`)) return
  sql(`DELETE x FROM return_items x JOIN returns r ON r.id=x.return_id WHERE r.business_id=${BID}`)
  sql(`DELETE FROM returns WHERE business_id=${BID}`)
  for (const t of ['sale_tips', 'sale_abonos', 'sale_payments', 'sale_items']) {
    try { sql(`DELETE x FROM ${t} x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${BID}`)
  sql(`DELETE FROM sales WHERE business_id=${BID}`)
  sql(`DELETE ot FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE o.business_id=${BID}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${BID}`)
  for (const t of ['table_events', 'orders', 'activity_logs', 'inventory_entries', 'notifications', 'dollar_rates', 'cash_registers']) {
    try { sql(`DELETE FROM ${t} WHERE business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  sql(`DELETE us FROM user_stations us JOIN prep_stations ps ON ps.id=us.station_id WHERE ps.business_id=${BID}`)
  for (const t of ['prep_stations', 'floor_elements', 'dining_tables', 'service_areas', 'product_modifiers']) {
    try { sql(`DELETE FROM ${t} WHERE business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  sql(`DELETE pv FROM product_variants pv JOIN products p ON p.id=pv.product_id WHERE p.business_id=${BID}`)
  for (const t of ['products', 'categories', 'payment_methods', 'users']) sql(`DELETE FROM ${t} WHERE business_id=${BID}`)
  sql(`DELETE FROM businesses WHERE id=${BID}`)
}

function setSettings(dd: { activo: boolean; pct: number | null } | null): void {
  const s: Record<string, unknown> = { pos_modo_cuentas: true, catalog_divisa_methods: [pm.efectivoUsd, pm.zelle] }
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
  await page.context().clearCookies()
  await page.context().addCookies([{ name: 'activopos_session', value: await token(role), url: BASE }])
}

/** Inventario neto (entradas − merma) y merma acumulada de un producto. */
const neto = (pid: number): number => Number(one(`SELECT COALESCE(SUM(quantity),0) - COALESCE(SUM(waste),0) FROM inventory_entries WHERE product_id=${pid}`))
const merma = (pid: number): number => Number(one(`SELECT COALESCE(SUM(waste),0) FROM inventory_entries WHERE product_id=${pid} AND entry_type='adjustment' AND notes LIKE 'MERMA%'`))
const ventasFirma = (): string => one(`SELECT CONCAT(COUNT(*),'|',COALESCE(SUM(total_usd),0)) FROM sales WHERE business_id=${BID} AND status IN ('paid','partial_return','credit','pending')`)

/** Cuenta de mesa con ítems enviados a cocina (estación) y, si se pide, ya en preparación. */
async function cuentaMesa(c: APIRequestContext, mesa: number, items: Array<[number, number]>, preparando = false): Promise<number> {
  const r = await c.post('/api/restaurante/cuentas', { data: { table_id: mesa, guests: 2, waiter_id: users.admin } })
  expect(r.status(), await r.text()).toBe(201)
  const id = (await r.json() as { account: { id: number } }).account.id
  for (const [product_id, quantity] of items) expect((await c.post(`/api/restaurante/cuentas/${id}/items`, { data: { product_id, quantity } })).status()).toBe(201)
  expect((await c.post(`/api/restaurante/cuentas/${id}/enviar`, { data: {} })).status()).toBe(200)
  if (preparando) sql(`UPDATE order_items SET kds_status='preparing' WHERE order_id=${id} AND kds_status='sent'`)
  return id
}

test.beforeAll(async () => {
  limpiar()
  sql(`INSERT INTO businesses (id, name, updated_at, catalog_slug, segment, catalog_plan, subscription_active, caja_mode, max_discount_pct, restaurante_enabled, modules_enabled, onboarding_completed, settings)
       VALUES (${BID}, 'ZZ Cierres Mesas', NOW(3), 'zz-cierres-mesas', 'restaurante', 'operacion', 1, 'nocash', 10, 1, '${MODULES}', 1, '{}')`)
  sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${BID}, 'ZZ admin', 'zz-admin-${BID}@zz-cierres.invalid', 'admin', 1, '${bcrypt.hashSync('4321', 4)}', NOW(3))`)
  sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${BID}, 'ZZ cashier', 'zz-cashier-${BID}@zz-cierres.invalid', 'cashier', 1, '${bcrypt.hashSync('9999', 4)}', NOW(3))`)
  users.admin = Number(one(`SELECT id FROM users WHERE business_id=${BID} AND role='admin'`))
  users.cashier = Number(one(`SELECT id FROM users WHERE business_id=${BID} AND role='cashier'`))
  sql(`INSERT INTO payment_methods (business_id, name, type, currency, is_financing, sort_order, is_active) VALUES (${BID}, 'Efectivo USD', 'cash', 'USD', 0, 1, 1), (${BID}, 'Pago Móvil', 'transfer', 'VES', 0, 2, 1), (${BID}, 'Zelle', 'zelle', 'USD', 0, 3, 1)`)  // moneda explícita: el candado de divisa exige USD
  pm.efectivoUsd = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`))
  pm.movil = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND type='transfer'`))
  pm.zelle = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND type='zelle'`))
  setSettings({ activo: true, pct: 50 })
  sql(`INSERT INTO dollar_rates (business_id, rate, source, is_active, fetched_at, created_at) VALUES (NULL, ${BCV}, 'bcv', 1, UTC_TIMESTAMP(3) + INTERVAL 1 SECOND, UTC_TIMESTAMP(3))`) // UTC: Prisma lee las fechas en UTC; con la hora local la tasa nace vencida y /pay sale a buscar la real
  bcvRowId = Number(one(`SELECT MAX(id) FROM dollar_rates WHERE source='bcv' AND rate=${BCV}`))
  sql(`INSERT INTO categories (business_id, name, requires_preparation) VALUES (${BID}, 'ZZ Platos', 1)`)
  prod.catId = Number(one(`SELECT id FROM categories WHERE business_id=${BID} AND name='ZZ Platos'`))
  const add = (name: string, mode: string, field: string, price: number): number => {
    sql(`INSERT INTO products (business_id, category_id, name, sale_mode, ${field}, cost_per_unit_usd, active, updated_at) VALUES (${BID}, ${prod.catId}, '${name}', '${mode}', ${price}, 5, 1, NOW(3))`)
    const id = Number(one(`SELECT id FROM products WHERE business_id=${BID} AND name='${name}'`))
    sql(`INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, notes, created_by) VALUES (${BID}, ${id}, 100, 0, 'purchase', 'ZZ stock inicial', ${users.admin})`)
    return id
  }
  prod.pabellon = add('ZZ Pabellón', 'unit', 'price_per_unit_usd', 45)
  prod.arepa = add('ZZ Arepa', 'unit', 'price_per_unit_usd', 10)
  prod.queso = add('ZZ Queso llanero', 'weight', 'price_per_kg_usd', 8)

  const c = await api('admin')
  area = (await (await c.post('/api/restaurante/areas', { data: { name: 'Salón' } })).json() as { area: { id: number } }).area.id
  for (const label of ['Z1', 'Z2', 'Z3', 'Z4', 'Z5', 'Z6', 'Z7', 'Z8', 'Z9']) {
    const r = await c.post('/api/restaurante/mesas', { data: { area_id: area, label, capacity: 4 } })
    expect(r.status(), await r.text()).toBeLessThan(300)
    mesas.push((await r.json() as { tables: Array<{ id: number }> }).tables[0].id)
  }
  const e = await c.post('/api/restaurante/estaciones', { data: { name: 'Cocina', warn_min: 10, critical_min: 20 } })
  estacion = (await e.json() as { station: { id: number } }).station.id
  expect((await c.put('/api/restaurante/ruteo', { data: { category_id: prod.catId, station_id: estacion, requires_preparation: true } })).status()).toBe(200)
  await c.dispose()
})

test.afterAll(() => {
  limpiar()
  if (bcvRowId) sql(`DELETE FROM dollar_rates WHERE id=${bcvRowId}`)
})

/* ── 1. Descuento por pago en divisa en Mesas ─────────────────────────────────────────────────────────────────────── */

test('1a — Mesa $45 · Zelle · 50 % → $22,50, Bs correcto, descuento en líneas y bitácora; COGS intacto', async () => {
  const c = await api('cashier')
  const acc = await cuentaMesa(c, mesas[0], [[prod.pabellon, 1]])
  const sale = (await (await c.post(`/api/restaurante/cuentas/${acc}/cobrar`, { data: {} })).json() as { sales: Array<{ id: number; total_usd: number }> }).sales[0]
  expect(sale.total_usd).toBe(45)
  const r = await c.patch(`/api/sales/${sale.id}/pay`, { data: {
    payments: [{ payment_method_id: pm.zelle, amount_usd: 22.5, amount_bs: bs(22.5), reference: 'ZZ123' }],
    descuento_divisa: { pct: 50 },
  } })
  expect(r.status(), await r.text()).toBe(200)
  const row = one(`SELECT CONCAT(status,'|',total_usd,'|',total_bs,'|',rate_used,'|',discount_pct,'|',discount_auth_by) FROM sales WHERE id=${sale.id}`).split('|')
  expect(row[0]).toBe('paid')
  expect(Number(row[1])).toBe(22.5)
  expect(Number(row[2])).toBe(bs(22.5))
  expect(Number(row[3])).toBe(BCV)
  expect(Number(row[4])).toBe(50)
  expect(Number(row[5])).toBe(users.cashier)
  const item = one(`SELECT CONCAT(discount_usd,'|',subtotal_usd,'|',subtotal_bs,'|',cost_per_unit_usd) FROM sale_items WHERE sale_id=${sale.id}`).split('|').map(Number)
  expect(item[0]).toBe(22.5)
  expect(item[1]).toBe(22.5)
  expect(item[2]).toBe(bs(22.5))
  expect(item[3]).toBe(5) // COGS: costo intacto
  const log = JSON.parse(one(`SELECT new_values FROM activity_logs WHERE business_id=${BID} AND action='descuento_divisa' AND model_id=${sale.id}`)) as { pct: number; descuento_usd: number; total_antes_usd: number; metodos: string[]; lineas: unknown[] }
  expect(log).toMatchObject({ pct: 50, descuento_usd: 22.5, total_antes_usd: 45, metodos: ['Zelle'] })
  expect(log.lineas).toHaveLength(1)
  expect(one(`SELECT reason FROM activity_logs WHERE business_id=${BID} AND action='descuento_divisa' AND model_id=${sale.id}`)).toBe('Pago en divisa')
  // Ticket térmico: la línea del descuento sale aparte (lib/descuento-divisa-venta).
  const td = await (await c.get(`/api/sales/${sale.id}/ticket-data`)).json() as { ticket?: { descuento_divisa?: { usd: number } }; sale?: { descuento_divisa?: { usd: number } } }
  expect(JSON.stringify(td)).toContain('"descuento_divisa":{"usd":22.5')
  // La mesa se cierra igual: cubre cantidades, no montos.
  expect((await (await c.post(`/api/restaurante/cuentas/${acc}/sincronizar`, { data: {} })).json() as { closed: boolean }).closed).toBe(true)
  await c.dispose()
})

test('1b — permisos y reglas iguales al POS: Pago Móvil 422, 60 % cajero 403 sin PIN, PIN admin OK, apagado 422', async () => {
  const c = await api('cashier')
  const nueva = async (mesa: number): Promise<number> => {
    const acc = await cuentaMesa(c, mesa, [[prod.pabellon, 1]])
    return (await (await c.post(`/api/restaurante/cuentas/${acc}/cobrar`, { data: {} })).json() as { sales: Array<{ id: number }> }).sales[0].id
  }
  const s1 = await nueva(mesas[1])
  let r = await c.patch(`/api/sales/${s1}/pay`, { data: { payments: [{ payment_method_id: pm.movil, amount_usd: 22.5, amount_bs: bs(22.5), reference: '0412' }], descuento_divisa: { pct: 50 } } })
  expect(r.status()).toBe(422)
  r = await c.patch(`/api/sales/${s1}/pay`, { data: { payments: [{ payment_method_id: pm.zelle, amount_usd: 18, amount_bs: bs(18), reference: 'Z1' }], descuento_divisa: { pct: 60 } } })
  expect(r.status()).toBe(403)
  expect((await r.json() as { code?: string }).code).toBe('pin_requerido')
  r = await c.patch(`/api/sales/${s1}/pay`, { data: { payments: [{ payment_method_id: pm.zelle, amount_usd: 18, amount_bs: bs(18), reference: 'Z1' }], descuento_divisa: { pct: 60, auth_pin: '4321' } } })
  expect(r.status(), await r.text()).toBe(200)
  expect(Number(one(`SELECT total_usd FROM sales WHERE id=${s1}`))).toBe(18)
  expect(Number(one(`SELECT discount_auth_by FROM sales WHERE id=${s1}`))).toBe(users.admin)
  // Mixto: $20 Pago Móvil + resto Zelle al 50 % → base 25, descuento 12,50, total 32,50.
  const s2 = await nueva(mesas[2])
  r = await c.patch(`/api/sales/${s2}/pay`, { data: { payments: [
    { payment_method_id: pm.movil, amount_usd: 20, amount_bs: bs(20), reference: '0412' },
    { payment_method_id: pm.zelle, amount_usd: 12.5, amount_bs: bs(12.5), reference: 'Z2' },
  ], descuento_divisa: { pct: 50 } } })
  expect(r.status(), await r.text()).toBe(200)
  expect(Number(one(`SELECT total_usd FROM sales WHERE id=${s2}`))).toBe(32.5)
  // Apagado: 422 y la venta sigue pendiente.
  setSettings({ activo: false, pct: 50 })
  const s3 = await nueva(mesas[3])
  r = await c.patch(`/api/sales/${s3}/pay`, { data: { payments: [{ payment_method_id: pm.zelle, amount_usd: 22.5, amount_bs: bs(22.5), reference: 'Z3' }], descuento_divisa: { pct: 50 } } })
  expect(r.status()).toBe(422)
  expect(one(`SELECT status FROM sales WHERE id=${s3}`)).toBe('pending')
  setSettings({ activo: true, pct: 50 })
  // Sin descuento /pay sigue igual que siempre.
  r = await c.patch(`/api/sales/${s3}/pay`, { data: { payments: [{ payment_method_id: pm.zelle, amount_usd: 45, amount_bs: bs(45), reference: 'Z3' }] } })
  expect(r.status()).toBe(200)
  expect(Number(one(`SELECT total_usd FROM sales WHERE id=${s3}`))).toBe(45)
  await c.dispose()
})

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`1-UI ${ancho} — Mesas: pre-cuenta con "Pagando en divisa", Zelle → Aplicar → $22,50 y la venta queda en $22,50`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' }) // capturas sin transiciones a medias
    const c = await api('admin')
    const acc = await cuentaMesa(c, mesas[ancho === 1440 ? 4 : 5], [[prod.pabellon, 1]])
    sql(`UPDATE order_items SET kds_status='ready' WHERE order_id=${acc}`)
    await c.dispose()
    await login(page, 'cashier')
    await page.goto(`/restaurante/cuenta/${acc}`)
    await page.getByRole('button', { name: 'Cobrar', exact: true }).click()
    const modal = page.getByRole('dialog', { name: 'Cobrar la cuenta' })
    // 2 (Mesas): la pre-cuenta informa el precio pagando en divisa; el total oficial no cambia.
    await expect(modal.getByTestId('pre-divisa')).toContainText('Pagando en divisa: $22.50 (−50 %)')
    await expect(modal.getByText('$45.00').last()).toBeVisible()
    await page.waitForTimeout(800) // fin de la animación del modal    await page.screenshot({ path: path.join(CAPTURAS, `cierres-2-precuenta-mesa-${ancho}.png`), animations: 'disabled' })
    await modal.getByRole('button', { name: 'Cobrar todo' }).click()
    await page.getByRole('button', { name: 'Cobrar $45.00' }).click()
    const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
    await dialog.getByRole('button', { name: 'Zelle' }).click()
    await expect(dialog.getByTestId('dd-linea')).toBeVisible()
    await dialog.getByTestId('dd-aplicar').click()
    await expect(dialog.getByTestId('dd-antes-ahora')).toHaveText('Antes $45,00 → Ahora $22,50')
    await dialog.getByPlaceholder('Número de confirmación o referencia').fill('ZZ-UI')
    await expect(dialog.getByRole('button', { name: 'Confirmar Venta' })).toBeEnabled()
    await page.waitForTimeout(800) // fin de la animación del modal    await page.screenshot({ path: path.join(CAPTURAS, `cierres-1-mesa-descuento-${ancho}.png`), animations: 'disabled' })
    await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('success-dd')).toContainText('Descuento pago en divisa −$22.50')
    const s = one(`SELECT CONCAT(total_usd,'|',total_bs,'|',status) FROM sales WHERE table_order_id=${acc}`).split('|')
    expect(Number(s[0])).toBe(22.5)
    expect(Number(s[1])).toBe(bs(22.5))
    expect(s[2]).toBe('paid')
  })
}

/* ── 2. Cuenta impresa antes de cobrar ────────────────────────────────────────────────────────────────────────────── */

test('2a — ESC/POS simulado: la cuenta lleva "En divisa (-50%): $22.50" al pie y el TOTAL sigue en $45', () => {
  expect(lineaPagandoEnDivisa(45, 50)).toEqual({ texto: 'Pagando en divisa: $22.50 (−50 %)', total_usd: 22.5 })
  expect(lineaPagandoEnDivisa(45, null)).toBeNull()
  const cuenta: CuentaImpresion = {
    etiqueta: 'Mesa 4', usuario: 'ZZ', at: '2026-12-16T15:00:00Z', lineas: [{ cantidad: 1, nombre: 'Pabellón', peso: false, subtotal_usd: 45, extra: false }],
    subtotal_usd: 45, descuento_usd: 0, cargo_usd: 0, iva_usd: 0, total_usd: 45, total_bs: bs(45), rate: BCV,
    divisa: lineaPagandoEnDivisa(45, 50),
  }
  const buf = trabajoCuenta(cuenta, 'ZZ Cierres', '', '80mm', 'cp858', false)
  const texto = Buffer.from(buf).toString('latin1')
  expect(texto).toMatch(/En divisa \(-50%\):\s+\$22\.50/)
  expect(texto).toMatch(/TOTAL \$:\s+\$45\.00/)
  // Sin el ajuste, la línea no aparece.
  const sin = Buffer.from(trabajoCuenta({ ...cuenta, divisa: null }, 'ZZ Cierres', '', '80mm', 'cp858', false)).toString('latin1')
  expect(sin).not.toContain('En divisa')
  // 58 mm: entra en el ancho (envuelve si hace falta).
  expect(layoutCuenta(cuenta, 'ZZ', '', '58mm').some(l => l.kind === 'text' && l.text.includes('En divisa'))).toBe(true)
})

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`2-UI ${ancho} — Modo Caja: Imprimir ▾ › Cuenta para el cliente lleva la línea y el total sigue en $45`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' }) // capturas sin transiciones a medias
    await login(page, 'admin')
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('caja-buscar').fill('pabell')
    await page.getByTestId('caja-producto').filter({ hasText: 'ZZ Pabellón' }).first().click()
    if (ancho < 768) await page.getByTestId('tab-cuenta').click()
    // La cuenta se guarda como borrador (id real) antes de imprimir: sin eso sale el PDF de respaldo.
    await page.getByTestId('cuenta-titulo').click()
    await page.getByTestId('cuenta-etiqueta').fill(`Imp ${ancho}`)
    await page.getByRole('button', { name: 'Guardar' }).click()
    await expect.poll(() => one(`SELECT COUNT(*) FROM sales WHERE business_id=${BID} AND status='draft' AND draft_label='Imp ${ancho}'`), { timeout: 15_000 }).toBe('1')
    await page.waitForTimeout(1500)
    await page.getByTestId('cuenta-imprimir').click()
    const popup = page.waitForEvent('popup', { timeout: 15_000 })
    await page.getByRole('menuitem', { name: 'Cuenta para el cliente' }).click()
    const w = await popup
    await w.waitForLoadState()
    // Sin impresora térmica en este equipo, "Cuenta para el cliente" sale por el PDF de corte de consumo (respaldo de siempre).
    // El papel térmico (ESC/POS) se verifica en 2a con el mismo layout.
    const papel = await w.locator('body').innerText()
    await w.setViewportSize({ width: ancho, height: alto })
    await w.screenshot({ path: path.join(CAPTURAS, `cierres-2-cuenta-impresa-${ancho}.png`) })
    await w.close()
    expect(papel).toContain('Pagando en divisa: $22.50 (−50 %)')
    expect(papel).toMatch(/Total USD\s+\$45\.00/)
    // Limpieza de la cuenta (borrador) para la siguiente corrida.
    sql(`DELETE FROM activity_logs WHERE business_id=${BID} AND model_type='sale'`)
    sql(`DELETE si FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${BID} AND s.status='draft'`)
    sql(`DELETE FROM sales WHERE business_id=${BID} AND status='draft'`)
  })
}

test('2b — API cuenta: con el ajuste apagado no manda el %', async () => {
  const c = await api('admin')
  const d = await (await c.post('/api/pos/drafts', { data: { items: [] } })).json() as { draft: { id: number } }
  const items = [{ product_id: prod.pabellon, variant_id: null, quantity: 1 }]
  let j = await (await c.post(`/api/pos/cuentas/${d.draft.id}/comanda`, { data: { accion: 'cuenta', items } })).json() as { divisa_pct: number | null }
  expect(j.divisa_pct).toBe(50)
  setSettings({ activo: false, pct: 50 })
  j = await (await c.post(`/api/pos/cuentas/${d.draft.id}/comanda`, { data: { accion: 'cuenta', items } })).json() as { divisa_pct: number | null }
  expect(j.divisa_pct).toBeNull()
  setSettings({ activo: true, pct: 50 })
  await c.dispose()
})

/* ── 3. Merma al anular lo ya marchado ────────────────────────────────────────────────────────────────────────────── */

test('3a — Modo Caja: anular con 2 platos marchados y "registrar merma" → inventario baja como merma; ventas intactas. Sin marcar → nada', async () => {
  const c = await api('admin')
  const firma = ventasFirma()
  const antes = { p: neto(prod.pabellon), a: neto(prod.arepa), mp: merma(prod.pabellon), ma: merma(prod.arepa) }
  const items = [{ product_id: prod.pabellon, variant_id: null, quantity: 1 }, { product_id: prod.arepa, variant_id: null, quantity: 2 }]

  const d1 = (await (await c.post('/api/pos/drafts', { data: { items: [] } })).json() as { draft: { id: number } }).draft.id
  expect((await c.post(`/api/pos/cuentas/${d1}/comanda`, { data: { accion: 'marchar', items, etiqueta: 'Mesa 9' } })).status()).toBe(200)
  const a = await c.post(`/api/pos/cuentas/${d1}/comanda`, { data: { accion: 'anular', etiqueta: 'Mesa 9', merma: true } })
  expect(a.status()).toBe(200)
  expect((await a.json() as { merma: number }).merma).toBe(2)
  expect(neto(prod.pabellon)).toBe(antes.p - 1)
  expect(neto(prod.arepa)).toBe(antes.a - 2)
  expect(merma(prod.pabellon)).toBe(antes.mp + 1)
  expect(merma(prod.arepa)).toBe(antes.ma + 2)
  const log = one(`SELECT CONCAT(user_id,'|',reason) FROM activity_logs WHERE business_id=${BID} AND action='merma_anulacion' AND model_id=${d1}`)
  expect(log).toBe(`${users.admin}|Cuenta anulada con platos ya preparados`)
  expect(ventasFirma()).toBe(firma) // no es venta

  // Sin marcar: imprime el ANULADO pero no toca inventario.
  const d2 = (await (await c.post('/api/pos/drafts', { data: { items: [] } })).json() as { draft: { id: number } }).draft.id
  expect((await c.post(`/api/pos/cuentas/${d2}/comanda`, { data: { accion: 'marchar', items, etiqueta: 'Mesa 10' } })).status()).toBe(200)
  const b = await c.post(`/api/pos/cuentas/${d2}/comanda`, { data: { accion: 'anular', etiqueta: 'Mesa 10', merma: false } })
  expect((await b.json() as { merma: number; comanda: unknown }).merma).toBe(0)
  expect(neto(prod.pabellon)).toBe(antes.p - 1)
  expect(neto(prod.arepa)).toBe(antes.a - 2)
  expect(one(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${BID} AND action='merma_anulacion' AND model_id=${d2}`)).toBe('0')
  expect(ventasFirma()).toBe(firma)
  // Reportes de merma existentes: /api/inventory la lista como movimiento con waste (filtro "Ajuste / Merma").
  const inv = await (await c.get(`/api/inventory?product_id=${prod.arepa}`)).json() as { entries: Array<{ waste: number; notes: string | null }> }
  expect(inv.entries.some(e => e.waste === 2 && (e.notes ?? '').startsWith('MERMA · Cuenta Mesa 9'))).toBe(true)
  await c.dispose()
})

test('3b — Mesas: cancelar con 2 platos en preparación y merma → inventario baja; sin marcar → nada; ventas intactas', async () => {
  const c = await api('admin')
  const firma = ventasFirma()
  const antes = neto(prod.arepa)
  const acc1 = await cuentaMesa(c, mesas[6], [[prod.arepa, 2]], true)
  let r = await c.post(`/api/restaurante/cuentas/${acc1}/cancelar`, { data: { motivo: 'El cliente se fue', merma: true } })
  expect(r.status(), await r.text()).toBe(200)
  expect((await r.json() as { merma: number }).merma).toBe(1)
  expect(neto(prod.arepa)).toBe(antes - 2)
  expect(one(`SELECT reason FROM activity_logs WHERE business_id=${BID} AND action='merma_anulacion' AND model_type='Order' AND model_id=${acc1}`)).toBe('Mesa cancelada con platos en cocina: El cliente se fue')
  expect(one(`SELECT GROUP_CONCAT(DISTINCT kds_status) FROM order_items WHERE order_id=${acc1}`)).toBe('void')

  const acc2 = await cuentaMesa(c, mesas[7], [[prod.arepa, 2]], true)
  r = await c.post(`/api/restaurante/cuentas/${acc2}/cancelar`, { data: { motivo: 'Error de mesa' } })
  expect(r.status()).toBe(200)
  expect((await r.json() as { merma: number }).merma).toBe(0)
  expect(neto(prod.arepa)).toBe(antes - 2)
  expect(ventasFirma()).toBe(firma)
  // Las mesas vuelven a quedar libres para las corridas siguientes.
  sql(`UPDATE dining_tables SET cleaning_pending=0 WHERE business_id=${BID}`)
  await c.dispose()
})

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`3-UI ${ancho} — confirmaciones con "¿Se preparó? Registrar como merma" (Cancelar mesa y Modo Caja)`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' }) // capturas sin transiciones a medias
    await login(page, 'admin')
    // Mesas: cancelar con platos en preparación → la opción viene encendida y la merma se registra.
    const c = await api('admin')
    const acc = await cuentaMesa(c, mesas[ancho === 1440 ? 0 : 8], [[prod.arepa, 1]], true)
    await page.goto(`/restaurante/cuenta/${acc}`)
    await page.getByRole('button', { name: 'Cancelar mesa' }).click()
    const modal = page.getByRole('dialog', { name: 'Cancelar esta mesa' })
    await expect(modal.getByRole('button', { name: '¿Se preparó? Registrar como merma' })).toHaveAttribute('aria-pressed', 'true')
    await modal.getByPlaceholder('Ej.: el cliente se fue').fill('Prueba UI')
    await page.waitForTimeout(800) // fin de la animación del modal
    await page.screenshot({ path: path.join(CAPTURAS, `cierres-3-cancelar-mesa-${ancho}.png`), animations: 'disabled' })
    const antesMesa = neto(prod.arepa)
    await modal.getByRole('button', { name: 'Sí, cancelar mesa' }).click()
    await expect.poll(() => neto(prod.arepa)).toBe(antesMesa - 1)
    sql(`UPDATE dining_tables SET cleaning_pending=0 WHERE business_id=${BID}`)

    // Modo Caja: cuenta marchada → ⋯ › Anular cuenta → la confirmación ofrece la merma (encendida) y la registra.
    // Sin ventana de impresión (window.open anulado): la ventana emergente congela las animaciones del navegador de prueba
    // y la captura sale a medias. La marcha y el ANULADO se registran igual (bitácora); el papel se prueba en P8 de lote-pulido.
    await c.dispose()
    await page.addInitScript(() => { window.open = () => null })
    const etiqueta = `UI ${ancho}`
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('caja-buscar').fill('arepa')
    await page.getByTestId('caja-producto').filter({ hasText: 'ZZ Arepa' }).first().click()
    if (ancho < 768) await page.getByTestId('tab-cuenta').click()
    await page.getByTestId('cuenta-titulo').click()
    await page.getByTestId('cuenta-etiqueta').fill(etiqueta)
    await page.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByTestId('cuenta-titulo')).toHaveText(etiqueta)
    await page.getByTestId('cuenta-marchar').click()
    await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado', { timeout: 10_000 })
    // El nombre de la cuenta se guarda aparte (autoguardado): puede llegar a la base después de "Marchado".
    const borrador = (): string => one(`SELECT id FROM sales WHERE business_id=${BID} AND status='draft' AND draft_label='${etiqueta}'`)
    await expect.poll(borrador, { timeout: 15_000 }).not.toBe('')
    const draftId = borrador()
    const antes = neto(prod.arepa)
    // Vaciar la única cuenta reutiliza el mismo borrador (id): se cuenta lo que agrega esta anulación.
    const logsAntes = Number(one(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${BID} AND action='merma_anulacion' AND model_id=${draftId}`))
    await page.getByTestId('cuenta-mas').click()
    await page.getByRole('menuitem', { name: 'Anular cuenta' }).click()
    const sw = page.getByRole('button', { name: '¿Se preparó? Registrar como merma' })
    await expect(sw).toHaveAttribute('aria-pressed', 'true')
    await page.waitForTimeout(800) // fin de la animación del modal
    await page.screenshot({ path: path.join(CAPTURAS, `cierres-3-anular-modo-caja-${ancho}.png`), animations: 'disabled' })
    await page.getByRole('button', { name: /^(Cerrar y borrar ticket|Vaciar ticket)$/ }).click()
    await expect.poll(() => neto(prod.arepa)).toBe(antes - 1)
    expect(Number(one(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${BID} AND action='merma_anulacion' AND model_id=${draftId}`))).toBe(logsAntes + 1)
  })
}

/* ── 4. ± por kg en el detalle de pedido ──────────────────────────────────────────────────────────────────────────── */

test('4 — pedido con 0,5 kg: "−" baja a 0,4 (no sube a 1); "+" va a 0,6; la unidad sigue entera', async ({ page }) => {
  const numero = `ZZC-${Date.now() % 1_000_000}`
  sql(`INSERT INTO orders (business_id, order_number, status, origin, client_name, client_phone, payment_kind, total_usd, total_bs, rate_used, send_to_kds, created_at, updated_at)
       VALUES (${BID}, '${numero}', 'received', 'catalog', 'Lucía ZZ', '04145550000', 'bs', 14, ${bs(14)}, ${BCV}, 0, NOW(3), NOW(3))`)
  const id = Number(one(`SELECT id FROM orders WHERE order_number='${numero}' AND business_id=${BID}`))
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, course) VALUES
       (${id}, ${prod.queso}, 'ZZ Queso llanero', 0.5, 8, 4, 1), (${id}, ${prod.arepa}, 'ZZ Arepa', 1, 10, 10, 1)`)
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, 'admin')
  await page.goto('/pedidos')
  await page.getByRole('listitem', { name: `Pedido ${numero}` }).click({ position: { x: 24, y: 14 } })
  const modal = page.getByRole('dialog', { name: `Pedido ${numero}` })
  await expect(modal).toBeVisible({ timeout: 15_000 })
  const queso = modal.getByRole('listitem').filter({ hasText: 'ZZ Queso llanero' })
  await expect(queso).toContainText('0,5 kg')
  await queso.getByRole('button', { name: /^Disminuir cantidad de ZZ Queso llanero/ }).click()
  await expect(queso).toContainText('0,4 kg')
  await queso.getByRole('button', { name: /^Aumentar cantidad de ZZ Queso llanero/ }).click()
  await queso.getByRole('button', { name: /^Aumentar cantidad de ZZ Queso llanero/ }).click()
  await expect(queso).toContainText('0,6 kg')
  await expect(queso.getByTestId('line-total')).toContainText('$4.80')
  // Hasta el mínimo: nunca llega a 0 ni sube.
  for (let i = 0; i < 8; i++) await queso.getByRole('button', { name: /^Disminuir cantidad de ZZ Queso llanero/ }).click()
  await expect(queso).toContainText('0,1 kg')
  // Unidades: enteras, mínimo 1.
  const arepa = modal.getByRole('listitem').filter({ hasText: 'ZZ Arepa' })
  await arepa.getByRole('button', { name: /^Aumentar cantidad de ZZ Arepa/ }).click()
  await expect(arepa).toContainText('2')
  await arepa.getByRole('button', { name: /^Disminuir cantidad de ZZ Arepa/ }).click()
  await arepa.getByRole('button', { name: /^Disminuir cantidad de ZZ Arepa/ }).click()
  await expect(arepa.getByTestId('line-total')).toContainText('$10.00')
})
