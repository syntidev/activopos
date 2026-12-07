import { expect, test, type APIResponse, type Page } from '@playwright/test'
import { BASE, ensureBusiness, ensureUser, login, seedCarta, sql, type CartaSeed } from './helpers/restaurante-kds'

/**
 * Restaurante · Lote 1 — cancelar una cuenta de mesa (POST /api/restaurante/cuentas/[id]/cancelar).
 * Reglas: sin pedidos en cocina → el mesonero asignado (o quien la abrió si no hay) o un admin; con pedidos en cocina → solo admin y con motivo;
 * ítem servido → 422; con cobros → 409; cocina → 403; otro negocio → 404. Los ítems directos (sin estación) no cuentan como enviados.
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

let A = 0
let admin = 0, cashier = 0, waiter = 0, waiter2 = 0, cook = 0
let B = 0, adminB = 0
let carta: CartaSeed
let area = 0
const tables: number[] = []

type Json = Record<string, unknown>
const call = (page: Page, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, data?: Json): Promise<APIResponse> => page.request.fetch(`${BASE}${url}`, { method, data })
const body = async (r: APIResponse): Promise<Json> => (await r.json()) as Json
const as = (page: Page, role: 'admin' | 'cashier' | 'waiter' | 'kitchen', uid: number): ReturnType<typeof login> => login(page.context(), A, role, uid)

async function openAccount(page: Page, table: number): Promise<number> {
  await as(page, 'waiter', waiter)
  const r = await call(page, 'POST', '/api/restaurante/cuentas', { table_id: table, guests: 2 })
  expect(r.status()).toBe(201)
  return ((await body(r)).account as { id: number }).id
}
const addItem = (page: Page, id: number): Promise<APIResponse> => call(page, 'POST', `/api/restaurante/cuentas/${id}/items`, { product_id: carta.pasta, quantity: 1 })
const cancel = (page: Page, id: number, data: Json = {}): Promise<APIResponse> => call(page, 'POST', `/api/restaurante/cuentas/${id}/cancelar`, data)
const tableStatus = async (page: Page, table: number): Promise<string> => {
  const r = await body(await call(page, 'GET', '/api/restaurante/mesas'))
  return ((r.tables as Array<{ id: number; status: string }>).find(t => t.id === table) as { status: string }).status
}

test.beforeAll(() => {
  A = ensureBusiness('zzkds-c', true)
  admin = ensureUser(A, 'admin', 'Admin Cancelar')
  cashier = ensureUser(A, 'cashier', 'Cajera Cancelar')
  waiter = ensureUser(A, 'waiter', 'Maria C')
  waiter2 = ensureUser(A, 'waiter', 'Jose C')
  cook = ensureUser(A, 'kitchen', 'Cocina Cancelar')
  carta = seedCarta(A)
  B = ensureBusiness('zzkds-d', true)
  adminB = ensureUser(B, 'admin', 'Admin Otro')
  if (!Number(sql(`SELECT COUNT(*) FROM payment_methods WHERE business_id=${A} AND name='ZZ Efectivo USD'`))) {
    sql(`INSERT INTO payment_methods (business_id,name,type,is_active,is_financing) VALUES (${A},'ZZ Efectivo USD','cash',1,0)`)
  }
  sql(`UPDATE cash_registers SET closed_at = UTC_TIMESTAMP(3) WHERE business_id=${A} AND closed_at IS NULL`)
  sql(`INSERT INTO cash_registers (business_id,cashier_id,opening_amount_bs,opening_amount_usd,rate_at_open,opened_at) VALUES (${A},${cashier},0,0,36,UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE)`)
})

test('0 · preparación: área, mesas y cocina', async ({ page }) => {
  await as(page, 'admin', admin)
  area = ((await body(await call(page, 'POST', '/api/restaurante/areas', { name: 'Salón' }))).area as { id: number }).id
  for (const label of ['C1', 'C2', 'C3', 'C4', 'C5']) {
    const t = ((await body(await call(page, 'POST', '/api/restaurante/mesas', { area_id: area, label, capacity: 4 }))).tables as Array<{ id: number }>)[0]
    tables.push(t.id)
  }
  const cocina = ((await body(await call(page, 'POST', '/api/restaurante/estaciones', { name: 'Cocina', warn_min: 10, critical_min: 20 }))).station as { id: number }).id
  expect((await call(page, 'PUT', '/api/restaurante/ruteo', { category_id: carta.categoryId, station_id: null, requires_preparation: true })).status()).toBe(200)
  expect((await call(page, 'PATCH', `/api/restaurante/estaciones/${cocina}`, { user_ids: [cook] })).status()).toBe(200)
})

test('cuenta vacía: quien la abrió la cancela, la mesa queda libre y se registra el evento', async ({ page }) => {
  const id = await openAccount(page, tables[0])
  expect(await tableStatus(page, tables[0])).toBe('ocupada')
  const r = await cancel(page, id)
  expect(r.status()).toBe(200)
  expect(((await body(r)).account as { status: string }).status).toBe('void')
  expect(await tableStatus(page, tables[0])).toBe('libre')
  expect(sql(`SELECT CONCAT(type,'|',user_id) FROM table_events WHERE order_id=${id} AND type='void_order'`)).toBe(`void_order|${waiter}`)
  // Ya cancelada: no se cancela dos veces.
  expect((await cancel(page, id)).status()).toBe(409)
})

test('solo borradores: se anulan y la cuenta se cancela sin motivo', async ({ page }) => {
  const id = await openAccount(page, tables[1])
  expect((await addItem(page, id)).status()).toBe(201)
  expect((await cancel(page, id)).status()).toBe(200)
  expect(sql(`SELECT GROUP_CONCAT(kds_status) FROM order_items WHERE order_id=${id}`)).toBe('void')
  expect(sql(`SELECT CONCAT(total_usd,'|',status) FROM orders WHERE id=${id}`)).toBe('0.00|cancelled')
})

test('otro mesonero no cancela una mesa ajena; un administrador sí', async ({ page }) => {
  const id = await openAccount(page, tables[2])
  await as(page, 'waiter', waiter2)
  const denied = await cancel(page, id)
  expect(denied.status()).toBe(403)
  expect(((await body(denied)).error as string)).toContain('Solo el mesonero de esta mesa')
  await as(page, 'admin', admin)
  expect((await cancel(page, id)).status()).toBe(200)
})

test('con pedidos enviados: el mesonero no puede; el admin necesita motivo y cocina los ve tachados', async ({ page }) => {
  const id = await openAccount(page, tables[3])
  expect((await addItem(page, id)).status()).toBe(201)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/enviar`, {})).status()).toBe(200)
  expect((await cancel(page, id)).status()).toBe(403)
  await as(page, 'admin', admin)
  const noReason = await cancel(page, id)
  expect(noReason.status()).toBe(422)
  expect((await cancel(page, id, { motivo: 'x'.repeat(121) })).status()).toBe(400)
  expect((await cancel(page, id, { motivo: 'El cliente se fue' })).status()).toBe(200)
  expect(sql(`SELECT CONCAT(kds_status,'|',void_reason) FROM order_items WHERE order_id=${id}`)).toBe('void|El cliente se fue')
  expect(await tableStatus(page, tables[3])).toBe('libre')
  // La cocina todavía ve la comanda, con el plato tachado.
  await as(page, 'kitchen', cook)
  const board = await body(await call(page, 'GET', '/api/restaurante/kds?station=todas'))
  const items = (board.tickets as Array<{ items: Array<{ status: string }> }>).flatMap(t => t.items)
  expect(items.some(i => i.status === 'void')).toBe(true)
})

test('con cobros no se cancela: mensaje claro', async ({ page }) => {
  const id = await openAccount(page, tables[4])
  expect((await addItem(page, id)).status()).toBe(201)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/enviar`, {})).status()).toBe(200)
  await as(page, 'admin', admin)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/cobrar`, {})).status()).toBe(201)
  const r = await cancel(page, id, { motivo: 'prueba' })
  expect(r.status()).toBe(409)
  expect((await body(r)).error).toBe('Esta cuenta ya tiene pagos. Anula primero la venta desde Ventas.')
})

test('cocina (kitchen) no cancela: 403', async ({ page }) => {
  const id = await openAccount(page, tables[0])
  await as(page, 'kitchen', cook)
  expect((await cancel(page, id)).status()).toBe(403)
  await as(page, 'admin', admin)
  expect((await cancel(page, id)).status()).toBe(200)
})

test('mesa transferida: cancela el mesonero nuevo, no el anterior', async ({ page }) => {
  const id = await openAccount(page, tables[0])            // la abre y atiende "waiter"
  await as(page, 'admin', admin)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/transferir`, { waiter_id: waiter2 })).status()).toBe(200)
  await as(page, 'waiter', waiter)                         // quien la abrió, ya no es suya
  const denied = await cancel(page, id)
  expect(denied.status()).toBe(403)
  expect(((await body(denied)).error as string)).toContain('Solo el mesonero de esta mesa')
  await as(page, 'waiter', waiter2)
  expect((await cancel(page, id)).status()).toBe(200)
  expect(await tableStatus(page, tables[0])).toBe('libre')
})

test('ítem servido: 422 aunque sea admin', async ({ page }) => {
  const id = await openAccount(page, tables[1])
  expect((await addItem(page, id)).status()).toBe(201)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/enviar`, {})).status()).toBe(200)
  sql(`UPDATE order_items SET kds_status='served', served_at=UTC_TIMESTAMP(3) WHERE order_id=${id}`)
  await as(page, 'admin', admin)
  const r = await cancel(page, id, { motivo: 'prueba' })
  expect(r.status()).toBe(422)
  expect(((await body(r)).error as string)).toContain('Ya se sirvieron platos')
  expect(sql(`SELECT account_status FROM orders WHERE id=${id}`)).toBe('open')
  expect(await tableStatus(page, tables[1])).toBe('ocupada')
})

test('cuenta de otro negocio: 404 y no se toca', async ({ page }) => {
  const id = await openAccount(page, tables[2])
  await login(page.context(), B, 'admin', adminB)
  expect((await cancel(page, id, { motivo: 'x' })).status()).toBe(404)
  expect(sql(`SELECT account_status FROM orders WHERE id=${id}`)).toBe('open')
  await as(page, 'admin', admin)
  expect((await cancel(page, id)).status()).toBe(200)
})

test('ítem directo (sin estación, pasa a listo): no cuenta como enviado, el mesonero cancela', async ({ page }) => {
  await as(page, 'admin', admin)
  const route = (prep: boolean): Promise<APIResponse> => call(page, 'PUT', '/api/restaurante/ruteo', { category_id: carta.categoryId, station_id: null, requires_preparation: prep })
  expect((await route(false)).status()).toBe(200)
  try {
    const id = await openAccount(page, tables[0])
    expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/items`, { product_id: carta.cerveza, quantity: 1 })).status()).toBe(201)
    expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/enviar`, {})).status()).toBe(200)
    expect(sql(`SELECT CONCAT(kds_status,'|',IFNULL(station_id,'null')) FROM order_items WHERE order_id=${id}`)).toBe('ready|null')
    expect((await cancel(page, id)).status()).toBe(200)
    expect(sql(`SELECT kds_status FROM order_items WHERE order_id=${id}`)).toBe('void')
  } finally {
    await as(page, 'admin', admin)
    expect((await route(true)).status()).toBe(200)
  }
})
