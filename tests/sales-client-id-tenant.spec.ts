import { expect, test, type APIResponse, type Page } from '@playwright/test'
import { BASE, ensureBusiness, ensureUser, login, seedCarta, sql, type CartaSeed } from './helpers/restaurante-kds'

/**
 * P0 — client_id de otro negocio (IDOR). Toda ruta que recibe client_id debe exigir que el cliente pertenezca al business_id de la
 * sesión. POST /api/sales responde 422 { field: 'client_id' }; pedidos y cotizaciones ya lo rechazaban (se verifica que sigan así);
 * los abonos de otro negocio no encuentran la venta (404).
 * Corre contra activopos_kds o activopos_rest_tmp (lo exige el helper), con negocios ZZ propios.
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

let A = 0, B = 0
let adminA = 0, adminB = 0
let carta: CartaSeed
let ownClient = 0, foreignClient = 0
let ownCreditSale = 0

type Json = Record<string, unknown>
const call = (page: Page, method: 'GET' | 'POST' | 'PATCH', url: string, data?: Json): Promise<APIResponse> => page.request.fetch(`${BASE}${url}`, { method, data })
const body = async (r: APIResponse): Promise<Json> => (await r.json()) as Json
const count = (query: string): number => Number(sql(query))

const saleBody = (clientId: number, origin: 'pos' | 'credit', status: 'pending' | 'credit'): Json => ({
  items: [{ product_id: carta.pasta, quantity: 1, sale_mode: 'unit' }],
  client_id: clientId, origin, status, ...(origin === 'credit' ? { credit_days: 7 } : {}),
})

test.beforeAll(() => {
  A = ensureBusiness('zzkds-a', false)
  B = ensureBusiness('zzkds-b', false)
  adminA = ensureUser(A, 'admin', 'Admin Venta A')
  adminB = ensureUser(B, 'admin', 'Admin Venta B')
  carta = seedCarta(A)
  sql(`DELETE FROM clients WHERE name LIKE 'ZZ IDOR %'`)
  sql(`INSERT INTO clients (business_id,name,credit_authorized,updated_at) VALUES (${A},'ZZ IDOR propio',1,NOW(3)),(${B},'ZZ IDOR ajeno',1,NOW(3))`)
  ownClient = Number(sql(`SELECT id FROM clients WHERE business_id=${A} AND name='ZZ IDOR propio'`))
  foreignClient = Number(sql(`SELECT id FROM clients WHERE business_id=${B} AND name='ZZ IDOR ajeno'`))
  if (!count(`SELECT COUNT(*) FROM dollar_rates WHERE is_active=1`)) sql(`INSERT INTO dollar_rates (rate,source,is_active) VALUES (36,'bcv',1)`)
})

test.afterAll(() => {
  // Las filas que cuelgan de los clientes de prueba se sueltan antes de borrarlos (FK).
  sql(`UPDATE sales SET client_id=NULL WHERE client_id IN (${ownClient},${foreignClient})`)
  sql(`UPDATE quotations SET client_id=NULL WHERE client_id IN (${ownClient},${foreignClient})`)
  sql(`DELETE FROM clients WHERE id IN (${ownClient},${foreignClient})`)
})

test('POST /api/sales con client_id de otro negocio: 422 y la venta no se crea', async ({ page }) => {
  await login(page.context(), A, 'admin', adminA)
  const before = count(`SELECT COUNT(*) FROM sales WHERE business_id=${A}`)
  const r = await call(page, 'POST', '/api/sales', saleBody(foreignClient, 'pos', 'pending'))
  expect(r.status()).toBe(422)
  expect((await body(r)).field).toBe('client_id')
  expect(count(`SELECT COUNT(*) FROM sales WHERE business_id=${A}`)).toBe(before)
  expect(count(`SELECT COUNT(*) FROM sales WHERE client_id=${foreignClient}`)).toBe(0)
})

test('venta a crédito con client_id de otro negocio: 422, su deuda no se toca', async ({ page }) => {
  await login(page.context(), A, 'admin', adminA)
  const r = await call(page, 'POST', '/api/sales', saleBody(foreignClient, 'credit', 'credit'))
  expect(r.status()).toBe(422)
  expect(count(`SELECT COUNT(*) FROM sales WHERE client_id=${foreignClient}`)).toBe(0)
})

test('client_id inexistente: 422 igual que uno ajeno (no revela cuál existe)', async ({ page }) => {
  await login(page.context(), A, 'admin', adminA)
  const r = await call(page, 'POST', '/api/sales', saleBody(2_000_000_000, 'pos', 'pending'))
  expect(r.status()).toBe(422)
})

test('client_id propio: la venta a crédito se crea y queda con ese cliente', async ({ page }) => {
  await login(page.context(), A, 'admin', adminA)
  const r = await call(page, 'POST', '/api/sales', saleBody(ownClient, 'credit', 'credit'))
  expect(r.status()).toBe(201)
  ownCreditSale = ((await body(r)).sale as { id: number }).id
  expect(sql(`SELECT CONCAT(business_id,'|',client_id) FROM sales WHERE id=${ownCreditSale}`)).toBe(`${A}|${ownClient}`)
})

test('pedido (orders) con client_id de otro negocio: rechazado y sin pedido nuevo', async ({ page }) => {
  await login(page.context(), A, 'admin', adminA)
  const before = count(`SELECT COUNT(*) FROM orders WHERE business_id=${A}`)
  const r = await call(page, 'POST', '/api/orders', { client_id: foreignClient, origin: 'phone', items: [{ product_id: carta.pasta, product_name: 'ZZ Pasta carbonara', quantity: 1 }] })
  expect(r.status()).toBeGreaterThanOrEqual(400)
  expect(r.status()).toBeLessThan(500)
  expect(count(`SELECT COUNT(*) FROM orders WHERE business_id=${A}`)).toBe(before)
  expect(count(`SELECT COUNT(*) FROM orders WHERE client_id=${foreignClient}`)).toBe(0)
})

test('cotización: crear y editar con client_id de otro negocio es rechazado', async ({ page }) => {
  await login(page.context(), A, 'admin', adminA)
  const item = { name: 'Pasta', qty: 1, price_usd: 14 }
  const created = await call(page, 'POST', '/api/quotations', { client_id: foreignClient, items: [item] })
  expect(created.status()).toBe(400)
  expect(count(`SELECT COUNT(*) FROM quotations WHERE client_id=${foreignClient}`)).toBe(0)

  const own = await call(page, 'POST', '/api/quotations', { client_id: ownClient, items: [item] })
  expect(own.status()).toBe(201)
  const qid = ((await body(own)).quotation as { id: number }).id
  const patched = await call(page, 'PATCH', `/api/quotations/${qid}`, { client_id: foreignClient })
  expect(patched.status()).toBe(400)
  expect(count(`SELECT COUNT(*) FROM quotations WHERE client_id=${foreignClient}`)).toBe(0)
})

test('abonos: otro negocio no encuentra la venta a crédito (404) y no se registra nada', async ({ page }) => {
  await login(page.context(), B, 'admin', adminB)
  const before = count(`SELECT COUNT(*) FROM sale_abonos WHERE sale_id=${ownCreditSale}`)
  const viaVentas = await call(page, 'POST', `/api/ventas/${ownCreditSale}/abono`, { payment_method_id: 1, amount_usd: 1 })
  expect(viaVentas.status()).toBe(404)
  const viaClientes = await call(page, 'POST', `/api/clients/${ownClient}/abono`, { sale_id: ownCreditSale, payment_method_id: 1, amount_usd: 1 })
  expect(viaClientes.status()).toBeGreaterThanOrEqual(400)
  expect(viaClientes.status()).toBeLessThan(500)
  expect(count(`SELECT COUNT(*) FROM sale_abonos WHERE sale_id=${ownCreditSale}`)).toBe(before)
})
