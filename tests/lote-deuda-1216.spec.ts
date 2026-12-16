/**
 * Lote de deuda POS / Modo Caja / Mesas (rama fix/lote-deuda-1216, 2026-12-16). Un bloque por punto del prompt:
 *  1 — Medios de cobro: el selector ofrece solo los tipos reales del enum PmType (Pago Móvil = transfer).
 *  2 — Modo Caja › Partes iguales termina en el mismo panel de éxito (ComprobanteActions) con la lista de partes.
 *  3 — Ticket: logo en /storage/tenants/<id>/ del MISMO negocio sale; de otro negocio o externo, no.
 *  4 — Modo Caja: anular la única cuenta abre un borrador NUEVO (marchado y número de comanda en cero).
 *  5 — Mesas: anular UN plato ya enviado ofrece merma (lib/merma); encendida si estaba en preparación o listo.
 *  6 — Mesas: "Pasar a otra cuenta" (otra mesa abierta o cuenta nueva en mesa libre) con bitácora; nada cobrado se toca.
 *  (7 vive en restaurante-guardas A1; 8 en los specs corregidos.)
 * Negocio propio ZZ con id fijo 9521 (sembrado y borrado aquí). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/lote-deuda-1216.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import path from 'path'
import { envValue, sql } from './alta-helpers'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const BID = 9521
const PROHIBIDOS = [33, 55, 87]
const CAPTURAS = process.env.CAPTURAS_DIR ?? path.join(__dirname, '__capturas__')
const MODULES = 'pos,inventory,caja,pedidos,catalog,finanzas,reportes,analytics,suppliers,kds'
const ENUM_PMTYPE = ['cash', 'transfer', 'zelle', 'binance', 'card', 'other']

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

type Rol = 'admin' | 'cashier' | 'waiter'
const users: Record<Rol, number> = { admin: 0, cashier: 0, waiter: 0 }
const pm = { efectivoUsd: 0, movil: 0 }
const prod = { pabellon: 0, arepa: 0, catId: 0 }
let area = 0
const mesas: number[] = []

const one = (q: string): string => sql(q).split('\n')[0] ?? ''

function limpiar(): void {
  if (PROHIBIDOS.includes(BID)) throw new Error('negocio prohibido')
  if (!one(`SELECT id FROM businesses WHERE id=${BID}`)) return
  for (const t of ['sale_tips', 'sale_abonos', 'sale_payments', 'sale_items']) {
    try { sql(`DELETE x FROM ${t} x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${BID}`)
  sql(`DELETE FROM sales WHERE business_id=${BID}`)
  sql(`DELETE ot FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE o.business_id=${BID}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${BID}`)
  for (const t of ['table_events', 'orders', 'activity_logs', 'inventory_entries', 'notifications', 'cash_registers']) {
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

const neto = (pid: number): number => Number(one(`SELECT COALESCE(SUM(quantity),0) - COALESCE(SUM(waste),0) FROM inventory_entries WHERE product_id=${pid}`))
const ventasFirma = (): string => one(`SELECT CONCAT(COUNT(*),'|',COALESCE(SUM(total_usd),0)) FROM sales WHERE business_id=${BID} AND status IN ('paid','partial_return','credit','pending')`)
const mesaLibre = (): void => { sql(`UPDATE dining_tables SET cleaning_pending=0 WHERE business_id=${BID}`) }

/** Cuenta de mesa con ítems enviados a cocina (estación). */
async function cuentaMesa(c: APIRequestContext, mesa: number, items: Array<[number, number]>, enviar = true): Promise<number> {
  const r = await c.post('/api/restaurante/cuentas', { data: { table_id: mesa, guests: 2, waiter_id: users.admin } })
  expect(r.status(), await r.text()).toBe(201)
  const id = (await r.json() as { account: { id: number } }).account.id
  for (const [product_id, quantity] of items) expect((await c.post(`/api/restaurante/cuentas/${id}/items`, { data: { product_id, quantity } })).status()).toBe(201)
  if (enviar) expect((await c.post(`/api/restaurante/cuentas/${id}/enviar`, { data: {} })).status()).toBe(200)
  return id
}
const itemDe = (acc: number, pid: number): number => Number(one(`SELECT id FROM order_items WHERE order_id=${acc} AND product_id=${pid} AND kds_status<>'void' ORDER BY id LIMIT 1`))

test.beforeAll(async () => {
  limpiar()
  sql(`INSERT INTO businesses (id, name, updated_at, catalog_slug, segment, catalog_plan, subscription_active, caja_mode, max_discount_pct, restaurante_enabled, modules_enabled, onboarding_completed, settings)
       VALUES (${BID}, 'ZZ Lote Deuda', NOW(3), 'zz-lote-deuda', 'restaurante', 'operacion', 1, 'nocash', 10, 1, '${MODULES}', 1, '{"pos_modo_cuentas":true}')`)
  for (const role of ['admin', 'cashier', 'waiter'] as const) {
    sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${BID}, 'ZZ ${role}', 'zz-${role}-${BID}@zz-deuda.invalid', '${role}', 1, '!no-login', NOW(3))`)
    users[role] = Number(one(`SELECT id FROM users WHERE business_id=${BID} AND role='${role}'`))
  }
  sql(`INSERT INTO payment_methods (business_id, name, type, currency, is_financing, sort_order, is_active) VALUES (${BID}, 'Efectivo USD', 'cash', 'USD', 0, 1, 1), (${BID}, 'Pago Móvil', 'transfer', 'VES', 0, 2, 1)`)
  pm.efectivoUsd = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`))
  pm.movil = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND type='transfer'`))
  sql(`INSERT INTO categories (business_id, name, requires_preparation) VALUES (${BID}, 'ZZ Platos', 1)`)
  prod.catId = Number(one(`SELECT id FROM categories WHERE business_id=${BID} AND name='ZZ Platos'`))
  const add = (name: string, price: number): number => {
    sql(`INSERT INTO products (business_id, category_id, name, sale_mode, price_per_unit_usd, cost_per_unit_usd, active, updated_at) VALUES (${BID}, ${prod.catId}, '${name}', 'unit', ${price}, 5, 1, NOW(3))`)
    const id = Number(one(`SELECT id FROM products WHERE business_id=${BID} AND name='${name}'`))
    sql(`INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, notes, created_by) VALUES (${BID}, ${id}, 100, 0, 'purchase', 'ZZ stock inicial', ${users.admin})`)
    return id
  }
  prod.pabellon = add('ZZ Pabellón', 45)
  prod.arepa = add('ZZ Arepa', 10)

  const c = await api('admin')
  area = (await (await c.post('/api/restaurante/areas', { data: { name: 'Salón' } })).json() as { area: { id: number } }).area.id
  for (const label of ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10']) {
    const r = await c.post('/api/restaurante/mesas', { data: { area_id: area, label, capacity: 4 } })
    expect(r.status(), await r.text()).toBeLessThan(300)
    mesas.push((await r.json() as { tables: Array<{ id: number }> }).tables[0].id)
  }
  const e = await c.post('/api/restaurante/estaciones', { data: { name: 'Cocina', warn_min: 10, critical_min: 20 } })
  const estacion = (await e.json() as { station: { id: number } }).station.id
  expect((await c.put('/api/restaurante/ruteo', { data: { category_id: prod.catId, station_id: estacion, requires_preparation: true } })).status()).toBe(200)
  await c.dispose()
})

test.afterAll(() => { limpiar() })

/* ── 1. Medios de cobro: solo tipos del enum ───────────────────────────────────────────────────────────────────────── */

test('1a — API: un tipo fuera del enum (movil, biopago) da 400; Pago Móvil como transfer se crea', async () => {
  const c = await api('admin')
  for (const type of ['movil', 'biopago']) expect((await c.post('/api/config/payment-methods', { data: { name: `ZZ ${type}`, type } })).status()).toBe(400)
  const r = await c.post('/api/config/payment-methods', { data: { name: 'ZZ Pago Móvil BDV', type: 'transfer' } })
  expect(r.status(), await r.text()).toBeLessThan(300)
  expect(one(`SELECT CONCAT(type,'|',currency) FROM payment_methods WHERE business_id=${BID} AND name='ZZ Pago Móvil BDV'`)).toBe('transfer|VES')
  sql(`DELETE FROM payment_methods WHERE business_id=${BID} AND name='ZZ Pago Móvil BDV'`)
  await c.dispose()
})

test('1b — UI: el selector "Tipo" ofrece exactamente el enum; "Pago Móvil / Transferencia" crea un transfer sin error', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await login(page, 'admin')
  await page.goto('/configuracion')
  // El clic puede llegar antes de la hidratación y perderse: se reintenta hasta que la pestaña abre.
  await expect(async () => {
    await page.getByRole('button', { name: 'Medios de Cobro' }).first().click()
    await expect(page.getByRole('button', { name: 'Nuevo medio' })).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 45_000 })
  await page.getByRole('button', { name: 'Nuevo medio' }).click()
  const modal = page.getByRole('dialog', { name: 'Nuevo Medio de Pago' })
  const tipo = modal.locator('#new-method-type')
  expect(await tipo.locator('option').evaluateAll(os => os.map(o => (o as HTMLOptionElement).value))).toEqual(ENUM_PMTYPE)
  await expect(tipo.locator('option[value="transfer"]')).toHaveText('Pago Móvil / Transferencia')
  await modal.getByLabel('Nombre').fill('ZZ Pago Móvil UI')
  await tipo.selectOption('transfer')
  await modal.getByRole('button', { name: 'Agregar' }).click()
  await expect(modal).toBeHidden({ timeout: 10_000 })
  expect(one(`SELECT type FROM payment_methods WHERE business_id=${BID} AND name='ZZ Pago Móvil UI'`)).toBe('transfer')
  sql(`DELETE FROM payment_methods WHERE business_id=${BID} AND name='ZZ Pago Móvil UI'`)
})

/* ── 2. Partes iguales → panel de éxito  ·  3. Logo /storage/tenants/ en el ticket ────────────────────────────────── */

let ventaPartes = 0

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`2-UI ${ancho} — Modo Caja › Partes iguales: termina en el panel de éxito con ComprobanteActions y la lista de partes`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await login(page, 'admin')
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('caja-buscar').fill('arepa')
    await page.getByTestId('caja-producto').filter({ hasText: 'ZZ Arepa' }).first().click()
    if (ancho < 768) await page.getByTestId('tab-cuenta').dispatchEvent('click')
    await page.getByTestId('cuenta-titulo').click()
    await page.getByTestId('cuenta-etiqueta').fill(`Partes ${ancho}`)
    await page.getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByTestId('cuenta-titulo')).toHaveText(`Partes ${ancho}`)
    await page.getByTestId('cuenta-mas').click()
    await page.getByTestId('cuenta-dividir').click()
    const modal = page.getByRole('dialog', { name: /Separar cuenta/ })
    await modal.getByRole('tab', { name: 'Partes iguales' }).click()
    const partes = modal.getByTestId('partes-iguales')
    await partes.getByTestId('parte').nth(1).getByLabel('Método').selectOption({ label: 'Pago Móvil' })
    await partes.getByTestId('partes-cobrar').click()

    const panel = page.getByRole('dialog', { name: 'Venta registrada' })
    await expect(panel).toBeVisible({ timeout: 15_000 })
    await expect(panel.getByText('¡Venta registrada!')).toBeVisible()
    await expect(panel.getByTestId('comprobante-acciones')).toBeVisible()
    await expect(panel.getByTestId('comprobante-imagen')).toBeVisible()
    await expect(panel.getByRole('button', { name: /WhatsApp/ })).toBeVisible()
    await expect(panel.getByText('2 partes: Efectivo USD · Pago Móvil')).toBeVisible()
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(CAPTURAS, `deuda-2-partes-exito-${ancho}.png`), animations: 'disabled' })

    // Una sola venta (pagada) con dos pagos: el panel es su comprobante.
    ventaPartes = Number(one(`SELECT MAX(id) FROM sales WHERE business_id=${BID} AND status='paid'`))
    expect(one(`SELECT COUNT(*) FROM sale_payments WHERE sale_id=${ventaPartes}`)).toBe('2')
    await expect(panel.getByText(one(`SELECT ticket_number FROM sales WHERE id=${ventaPartes}`))).toBeVisible()
    await panel.getByRole('button', { name: 'Nueva venta' }).click()
    await expect(panel).toBeHidden()
  })
}

test('3 — ticket: logo en /storage/tenants/<id>/ del mismo negocio sale; de otro negocio, externo o con ".." no', async () => {
  const c = await api('admin')
  const propio = `/storage/tenants/${BID}/brand/zz-logo.png`
  // PATCH /api/config/business acepta la ruta interna (como siempre) y el ticket ahora la respeta.
  const p = await c.patch('/api/config/business', { data: { logo_path: propio } })
  expect(p.status(), await p.text()).toBe(200)
  const leer = async (): Promise<string | null> =>
    (await (await c.get(`/api/sales/${ventaPartes}/ticket-data`)).json() as { ticket: { business: { logo_url: string | null } } }).ticket.business.logo_url
  expect(await leer()).toBe(propio)
  const html = await (await c.get(`/api/sales/${ventaPartes}/ticket`)).text()
  expect(html).toContain(`src="${propio}"`)
  expect(html).toContain('data-ticket-logo')
  for (const ajeno of [`/storage/tenants/${BID + 1}/brand/x.png`, `/storage/tenants/${BID}/../${BID + 1}/x.png`, 'https://evil.example/x.png', `/storage/tenants/${BID}0/x.png`]) {
    sql(`UPDATE businesses SET logo_path='${ajeno}' WHERE id=${BID}`)
    expect(await leer(), ajeno).toBeNull()
  }
  sql(`UPDATE businesses SET logo_path='/uploads/zz-deuda.png' WHERE id=${BID}`)
  expect(await leer()).toBe('/uploads/zz-deuda.png')
  sql(`UPDATE businesses SET logo_path=NULL WHERE id=${BID}`)
  await c.dispose()
})

/* ── 4. Anular la única cuenta del Modo Caja → borrador nuevo ──────────────────────────────────────────────────────── */

test('4 — Modo Caja: anular la única cuenta marchada abre un borrador NUEVO: sin "Marchado" y la comanda vuelve al 1', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => { window.open = () => null }) // sin ventana de impresión (respaldo del navegador)
  await login(page, 'admin')
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
  // Una sola cuenta abierta: se borran los borradores de las pruebas anteriores y la caja abre uno al entrar.
  sql(`DELETE si FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${BID} AND s.status='draft'`)
  sql(`DELETE FROM sales WHERE business_id=${BID} AND status='draft'`)
  await page.reload()
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('caja-buscar').fill('arepa')
  await page.getByTestId('caja-producto').filter({ hasText: 'ZZ Arepa' }).first().click()
  await page.getByTestId('cuenta-titulo').click()
  await page.getByTestId('cuenta-etiqueta').fill('Unica')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('Unica')
  expect(one(`SELECT COUNT(*) FROM sales WHERE business_id=${BID} AND status='draft'`)).toBe('1')
  await page.getByTestId('cuenta-marchar').click()
  await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado 1 vez', { timeout: 10_000 })
  const viejo = Number(one(`SELECT id FROM sales WHERE business_id=${BID} AND status='draft' AND draft_label='Unica'`))

  await page.getByTestId('cuenta-mas').click()
  await page.getByRole('menuitem', { name: 'Anular cuenta' }).click()
  await page.getByRole('button', { name: 'Vaciar ticket' }).click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText('Sin etiqueta')
  await expect.poll(() => one(`SELECT COUNT(*) FROM sales WHERE id=${viejo}`)).toBe('0')
  await expect.poll(() => one(`SELECT COUNT(*) FROM sales WHERE business_id=${BID} AND status='draft'`)).toBe('1')
  const nuevo = Number(one(`SELECT id FROM sales WHERE business_id=${BID} AND status='draft'`))
  expect(nuevo).not.toBe(viejo)
  await expect(page.getByTestId('cuenta-marchado')).toHaveCount(0)

  // La cuenta nueva marcha como la primera: "Marchado 1 vez" y comanda número 1.
  await page.getByTestId('caja-producto').filter({ hasText: 'ZZ Arepa' }).first().click()
  await page.getByTestId('cuenta-titulo').click()
  await page.getByTestId('cuenta-etiqueta').fill('Nueva')
  await page.getByRole('button', { name: 'Guardar' }).click()
  const marcha = page.waitForResponse(r => r.url().includes(`/api/pos/cuentas/${nuevo}/comanda`) && r.request().method() === 'POST')
  await page.getByTestId('cuenta-marchar').click()
  expect((await (await marcha).json() as { comanda: { numero: number } }).comanda.numero).toBe(1)
  await expect(page.getByTestId('cuenta-marchado')).toContainText('Marchado 1 vez', { timeout: 10_000 })
})

/* ── 5. Mesas: anular UN plato enviado con merma ───────────────────────────────────────────────────────────────────── */

test('5a — API: admin anula un plato en preparación con merma → baja de inventario; sin merma, nada; cajero 403; borrador no hace merma', async () => {
  const c = await api('admin')
  const firma = ventasFirma()
  const acc = await cuentaMesa(c, mesas[0], [[prod.pabellon, 1], [prod.arepa, 2]])
  sql(`UPDATE order_items SET kds_status='preparing' WHERE order_id=${acc} AND product_id=${prod.arepa}`)
  const caj = await api('cashier')
  expect((await caj.delete(`/api/restaurante/cuentas/${acc}/items/${itemDe(acc, prod.arepa)}`, { data: { reason: 'x', merma: true } })).status()).toBe(403)
  await caj.dispose()

  const antes = neto(prod.arepa)
  let r = await c.delete(`/api/restaurante/cuentas/${acc}/items/${itemDe(acc, prod.arepa)}`, { data: { reason: 'Cambió de plato', merma: true } })
  expect(r.status(), await r.text()).toBe(200)
  const body = await r.json() as { merma: number; account: { total_usd: number } }
  expect(body.merma).toBe(1)
  expect(body.account.total_usd).toBe(45)
  expect(neto(prod.arepa)).toBe(antes - 2)
  expect(one(`SELECT reason FROM activity_logs WHERE business_id=${BID} AND action='merma_anulacion' AND model_type='OrderItem'`)).toBe('Plato anulado ya enviado a cocina: Cambió de plato')
  expect(one(`SELECT COUNT(*) FROM table_events WHERE order_id=${acc} AND type='void_item'`)).toBe('1')

  // Sin merma: tachado y nada de inventario.
  const antesP = neto(prod.pabellon)
  r = await c.delete(`/api/restaurante/cuentas/${acc}/items/${itemDe(acc, prod.pabellon)}`, { data: { reason: 'Error' } })
  expect((await r.json() as { merma: number }).merma).toBe(0)
  expect(neto(prod.pabellon)).toBe(antesP)

  // Un borrador (no llegó a cocina) nunca es merma aunque se pida.
  const acc2 = await cuentaMesa(c, mesas[1], [[prod.arepa, 1]], false)
  const antes2 = neto(prod.arepa)
  r = await c.delete(`/api/restaurante/cuentas/${acc2}/items/${itemDe(acc2, prod.arepa)}`, { data: { merma: true } })
  expect((await r.json() as { merma: number }).merma).toBe(0)
  expect(neto(prod.arepa)).toBe(antes2)
  expect(ventasFirma()).toBe(firma)
  for (const a of [acc, acc2]) await c.post(`/api/restaurante/cuentas/${a}/cancelar`, { data: {} })
  mesaLibre()
  await c.dispose()
})

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`5-UI ${ancho} — Mesas: "Anular" en un plato en preparación ofrece la merma encendida y la registra`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const c = await api('admin')
    const acc = await cuentaMesa(c, mesas[ancho === 1440 ? 2 : 3], [[prod.pabellon, 1], [prod.arepa, 1]])
    sql(`UPDATE order_items SET kds_status='preparing' WHERE order_id=${acc} AND product_id=${prod.arepa}`)
    await login(page, 'admin')
    await page.goto(`/restaurante/cuenta/${acc}`)
    await page.getByRole('button', { name: 'Anular ZZ Arepa' }).click()
    const modal = page.getByRole('dialog', { name: 'Anular plato' })
    await expect(modal.getByRole('button', { name: '¿Se preparó? Registrar como merma' })).toHaveAttribute('aria-pressed', 'true')
    await expect(modal.getByTestId('anular-plato-confirmar')).toBeDisabled() // el motivo es obligatorio
    await modal.getByPlaceholder('Ej.: el cliente cambió de plato').fill('Prueba UI')
    await page.waitForTimeout(800)
    await page.screenshot({ path: path.join(CAPTURAS, `deuda-5-anular-plato-${ancho}.png`), animations: 'disabled' })
    const antes = neto(prod.arepa)
    await modal.getByTestId('anular-plato-confirmar').click()
    await expect(modal).toBeHidden({ timeout: 10_000 })
    await expect.poll(() => neto(prod.arepa)).toBe(antes - 1)
    expect(one(`SELECT kds_status FROM order_items WHERE order_id=${acc} AND product_id=${prod.arepa}`)).toBe('void')
    // Un plato solo "en cocina" (sent) trae la opción apagada.
    await page.getByRole('button', { name: 'Anular ZZ Pabellón' }).click()
    await expect(page.getByRole('dialog', { name: 'Anular plato' }).getByRole('button', { name: '¿Se preparó? Registrar como merma' })).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Escape')
    await c.post(`/api/restaurante/cuentas/${acc}/cancelar`, { data: { motivo: 'fin prueba' } })
    mesaLibre()
    await c.dispose()
  })
}

/* ── 6. Mesas: Pasar a otra cuenta ─────────────────────────────────────────────────────────────────────────────────── */

test('6a — API: parte de una línea a otra mesa abierta y una línea entera a una mesa libre (cuenta nueva); bitácora; reglas', async () => {
  const c = await api('admin')
  const firma = ventasFirma()
  const a = await cuentaMesa(c, mesas[4], [[prod.pabellon, 2], [prod.arepa, 1]])
  sql(`UPDATE order_items SET kds_status='preparing' WHERE order_id=${a} AND product_id=${prod.pabellon}`)
  const b = await cuentaMesa(c, mesas[5], [[prod.arepa, 1]])
  const pab = itemDe(a, prod.pabellon)

  // 1 de 2 pabellones → mesa B: la línea se parte, conserva estado de cocina y estación; totales de ambas.
  let r = await c.post(`/api/restaurante/cuentas/${a}/pasar`, { data: { lineas: [{ item_id: pab, quantity: 1 }], destino: { account_id: b } } })
  expect(r.status(), await r.text()).toBe(200)
  expect((await r.json() as { target_id: number }).target_id).toBe(b)
  expect(one(`SELECT CONCAT(CAST(quantity AS DECIMAL(10,0)),'|',subtotal_usd) FROM order_items WHERE id=${pab}`)).toBe('1|45.00')
  const enB = one(`SELECT CONCAT(CAST(quantity AS DECIMAL(10,0)),'|',subtotal_usd,'|',kds_status,'|',IF(station_id IS NULL,'-','st')) FROM order_items WHERE order_id=${b} AND product_id=${prod.pabellon}`)
  expect(enB).toBe('1|45.00|preparing|st')
  expect(Number(one(`SELECT total_usd FROM orders WHERE id=${a}`))).toBe(55)
  expect(Number(one(`SELECT total_usd FROM orders WHERE id=${b}`))).toBe(55)
  expect(one(`SELECT COUNT(*) FROM table_events WHERE type='move_items' AND from_value='${a}' AND to_value='${b}'`)).toBe('2')
  expect(one(`SELECT reason FROM table_events WHERE type='move_items' AND order_id=${a}`)).toBe('1× ZZ Pabellón')

  // La arepa entera → mesa libre: se abre una cuenta nueva allí y la línea cambia de cuenta (mismo id).
  const ar = itemDe(a, prod.arepa)
  r = await c.post(`/api/restaurante/cuentas/${a}/pasar`, { data: { lineas: [{ item_id: ar, quantity: 1 }], destino: { table_id: mesas[6] } } })
  expect(r.status(), await r.text()).toBe(200)
  const nueva = (await r.json() as { target_id: number }).target_id
  expect(one(`SELECT CONCAT(table_id,'|',account_status,'|',total_usd) FROM orders WHERE id=${nueva}`)).toBe(`${mesas[6]}|open|10.00`)
  expect(Number(one(`SELECT order_id FROM order_items WHERE id=${ar}`))).toBe(nueva)

  // Reglas: pasar todo → 422; mesa ocupada → 409; la misma cuenta → 422; mesonero ajeno → 403.
  expect((await c.post(`/api/restaurante/cuentas/${a}/pasar`, { data: { lineas: [{ item_id: pab, quantity: 1 }], destino: { account_id: b } } })).status()).toBe(422)
  expect((await c.post(`/api/restaurante/cuentas/${b}/pasar`, { data: { lineas: [{ item_id: itemDe(b, prod.arepa), quantity: 1 }], destino: { table_id: mesas[4] } } })).status()).toBe(409)
  expect((await c.post(`/api/restaurante/cuentas/${b}/pasar`, { data: { lineas: [{ item_id: itemDe(b, prod.arepa), quantity: 1 }], destino: { account_id: b } } })).status()).toBe(422)
  const w = await api('waiter')
  expect((await w.post(`/api/restaurante/cuentas/${b}/pasar`, { data: { lineas: [{ item_id: itemDe(b, prod.arepa), quantity: 1 }], destino: { account_id: a } } })).status()).toBe(403)
  await w.dispose()

  // Con un cobro en la cuenta no se mueve nada (montos cobrados intactos).
  const cobro = await c.post(`/api/restaurante/cuentas/${b}/cobrar`, { data: {} })
  expect(cobro.status(), await cobro.text()).toBe(201)
  const antesB = one(`SELECT CONCAT(total_usd,'|',(SELECT COUNT(*) FROM order_items WHERE order_id=${b})) FROM orders WHERE id=${b}`)
  expect((await c.post(`/api/restaurante/cuentas/${b}/pasar`, { data: { lineas: [{ item_id: itemDe(b, prod.arepa), quantity: 1 }], destino: { account_id: a } } })).status()).toBe(409)
  expect(one(`SELECT CONCAT(total_usd,'|',(SELECT COUNT(*) FROM order_items WHERE order_id=${b})) FROM orders WHERE id=${b}`)).toBe(antesB)
  // Cierre: se anula el cobro pendiente y se cancelan las tres cuentas.
  sql(`UPDATE sales SET status='cancelled' WHERE table_order_id=${b} AND status='pending'`)
  for (const x of [a, b, nueva]) await c.post(`/api/restaurante/cuentas/${x}/cancelar`, { data: { motivo: 'fin prueba' } })
  mesaLibre()
  expect(ventasFirma()).toBe(firma)
  await c.dispose()
})

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`6-UI ${ancho} — Mesas: "Pasar a otra cuenta" con la selección de Separar (Se queda | Sale) a otra mesa abierta`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const c = await api('admin')
    const [ma, mb] = ancho === 1440 ? [mesas[7], mesas[8]] : [mesas[8], mesas[9]]
    const a = await cuentaMesa(c, ma, [[prod.pabellon, 1], [prod.arepa, 2]])
    const b = await cuentaMesa(c, mb, [[prod.arepa, 1]])
    const etiquetaB = one(`SELECT CONCAT('Mesa ', t.label, ' · ', o.order_number) FROM orders o JOIN dining_tables t ON t.id=o.table_id WHERE o.id=${b}`)
    await login(page, 'admin')
    await page.goto(`/restaurante/cuenta/${a}`)
    await page.getByTestId('accion-pasar').click()
    const modal = page.getByRole('dialog', { name: 'Pasar a otra cuenta' })
    await expect(modal.getByTestId('separar-cuenta')).toBeVisible()
    await modal.getByRole('button', { name: 'Pasar uno de ZZ Arepa a Sale' }).click()
    if (ancho < 640) await modal.getByRole('tab', { name: /Sale \(1\)/ }).click()
    await expect(modal.getByTestId('separar-total-sale')).toContainText('$10.00')
    await modal.getByTestId('separar-otra').click()
    const destino = modal.getByRole('button', { name: etiquetaB })
    await expect(destino).toBeVisible({ timeout: 10_000 })
    await expect(modal.getByRole('button', { name: /cuenta nueva$/ }).first()).toBeVisible()
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(CAPTURAS, `deuda-6-pasar-cuenta-${ancho}.png`), animations: 'disabled' })
    await destino.click()
    await expect(modal).toBeHidden({ timeout: 10_000 })
    await expect.poll(() => Number(one(`SELECT total_usd FROM orders WHERE id=${a}`))).toBe(55)
    expect(Number(one(`SELECT total_usd FROM orders WHERE id=${b}`))).toBe(20)
    expect(one(`SELECT COUNT(*) FROM table_events WHERE type='move_items' AND order_id=${b}`)).toBe('1')
    for (const x of [a, b]) await c.post(`/api/restaurante/cuentas/${x}/cancelar`, { data: { motivo: 'fin prueba' } })
    mesaLibre()
    await c.dispose()
  })
}
