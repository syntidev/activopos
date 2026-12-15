import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'

/**
 * Cobro adicional en un pedido ya cobrado ("Agregar y cobrar aparte", POST /api/orders/[id]/cobro-adicional).
 * Negocios ZZ propios con id fijo (9301 y 9302), sembrados y borrados aquí. Nada de esto toca 33, 55 ni 87.
 *  1. cobrado → huevo ×1 ($1) + 0,5 kg de queso → segunda venta pagada, enlazada; total cobrado = suma; el reporte del día suma una vez.
 *  2. a crédito → el adicional se cobra al contado; la deuda original no cambia.
 *  3. en cocina con estaciones → el huevo entra a su estación; la bebida nace lista.
 *  4. cajero de otro negocio → 404; mesonero → 403; sin venta → 409; financiador → 422; cantidad no entera por unidad → 400.
 *  5. panel: el detalle muestra los dos cobros (capturas 1440 y 390).
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3101'
const BID = 9301
const BID_OTRO = 9302
const PROHIBIDOS = [33, 55, 87]
const RATE = 100
const P = { plato: 10, huevo: 1, quesoKg: 8, bebida: 2 }

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

type Rol = 'admin' | 'cashier' | 'waiter'
const users: Record<Rol, number> = { admin: 0, cashier: 0, waiter: 0 }
let cajaOtro = 0
const prod: Record<'plato' | 'huevo' | 'queso' | 'bebida', number> = { plato: 0, huevo: 0, queso: 0, bebida: 0 }
const pm: Record<'efectivo' | 'movil' | 'cashea', number> = { efectivo: 0, movil: 0, cashea: 0 }
let estacion = 0
let seq = 0

function limpiar(id: number): void {
  if (PROHIBIDOS.includes(id)) throw new Error(`negocio ${id} prohibido`)
  if (!sql(`SELECT id FROM businesses WHERE id=${id}`)) return
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${id}`)
  sql(`UPDATE sales SET extra_of_order_id=NULL WHERE business_id=${id}`)
  for (const t of ['sale_abonos', 'sale_payments', 'sale_items']) sql(`DELETE x FROM ${t} x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${id}`)
  sql(`DELETE FROM sales WHERE business_id=${id}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${id}`)
  for (const t of ['orders', 'clients', 'activity_logs', 'inventory_entries', 'notifications', 'dollar_rates']) sql(`DELETE FROM ${t} WHERE business_id=${id}`)
  sql(`UPDATE categories SET station_id=NULL WHERE business_id=${id}`)
  sql(`UPDATE products SET station_id=NULL WHERE business_id=${id}`)
  for (const t of ['prep_stations', 'products', 'categories', 'payment_methods', 'users']) sql(`DELETE FROM ${t} WHERE business_id=${id}`)
  sql(`DELETE FROM businesses WHERE id=${id}`)
}

function sembrarNegocio(id: number, slug: string): void {
  limpiar(id)
  sql(`INSERT INTO businesses (id, name, updated_at, catalog_slug, segment, catalog_plan, subscription_active, modules_enabled, restaurante_enabled) VALUES (${id}, 'ZZ Cobro Adicional ${id}', NOW(3), '${slug}', 'restaurante', 'operacion', 1, 'pos,kds', 1)`)
  sql(`INSERT INTO dollar_rates (business_id, rate, source, is_active) VALUES (${id}, ${RATE}, 'manual', 1)`)
  for (const role of ['admin', 'cashier', 'waiter'] as const) {
    sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${id}, 'ZZ ${role}', 'zz-${role}-${id}@zz-adicional.invalid', '${role}', 1, 'x', NOW(3))`)
  }
  if (id === BID_OTRO) sql(`INSERT INTO payment_methods (business_id, name, type, is_financing, sort_order, is_active) VALUES (${id}, 'ZZ Efectivo otro', 'cash', 0, 0, 1)`)
}

const uid = (b: number, role: Rol): number => Number(sql(`SELECT id FROM users WHERE business_id=${b} AND role='${role}' LIMIT 1`))

async function token(role: Rol, businessId = BID, userId = users[role]): Promise<string> {
  return new SignJWT({ userId, businessId, role, name: `ZZ ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function api(role: Rol, businessId = BID, userId = users[role]): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(role, businessId, userId)}` } })
}

/** Pedido web (carta) con 1 plato de $10 y cliente propio. status/cocina opcionales. */
function pedido(o: { status?: string; enEstacion?: boolean } = {}): { id: number; numero: string; cliente: number } {
  seq += 1
  const numero = `ZZA-${Date.now() % 1e6}-${seq}`
  sql(`INSERT INTO clients (business_id, name, phone, updated_at) VALUES (${BID}, 'ZZ Cliente ${seq}', '0414000${String(seq).padStart(4, '0')}', NOW(3))`)
  const cliente = Number(sql(`SELECT MAX(id) FROM clients WHERE business_id=${BID}`))
  sql(`INSERT INTO orders (business_id, order_number, status, origin, client_id, client_name, total_usd, total_bs, rate_used, updated_at) VALUES (${BID}, '${numero}', '${o.status ?? 'received'}', 'catalog', ${cliente}, 'ZZ Cliente ${seq}', ${P.plato}, ${P.plato * RATE}, ${RATE}, NOW(3))`)
  const id = Number(sql(`SELECT id FROM orders WHERE business_id=${BID} AND order_number='${numero}'`))
  const k = o.enEstacion ? `'sent', ${estacion}, NOW(3), NOW(3)` : 'NULL, NULL, NULL, NULL'
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, kds_status, station_id, sent_at, kds_updated_at) VALUES (${id}, ${prod.plato}, 'ZZ Plato', 1, ${P.plato}, ${P.plato}, ${k})`)
  return { id, numero, cliente }
}

async function cobrar(c: APIRequestContext, orderId: number): Promise<number> {
  const r = await c.post(`/api/orders/${orderId}/cobrar`, { data: { payment_method_id: pm.movil } })
  expect(r.status(), await r.text()).toBe(200)
  return (await r.json() as { sale_id: number }).sale_id
}

async function adicional(c: APIRequestContext, orderId: number, items: Array<{ product_id: number; quantity: number }>, metodo = pm.efectivo) {
  return c.post(`/api/orders/${orderId}/cobro-adicional`, { data: { items, payment_method_id: metodo } })
}

const stockNeto = (productId: number): number => Number(sql(`SELECT COALESCE(SUM(quantity),0) FROM inventory_entries WHERE business_id=${BID} AND product_id=${productId}`))
/** Cobrado del día según el reporte (día del negocio por defecto; lo lee un admin: reportes no son de caja). */
async function cobradoDelDia(c: APIRequestContext): Promise<number> {
  const r = await c.get('/api/reports/day')
  expect(r.status(), await r.text()).toBe(200)
  return Number((await r.json() as { summary: { cobrado_usd: number } }).summary.cobrado_usd)
}

test.beforeAll(() => {
  sembrarNegocio(BID, 'zz-cobro-adicional')
  sembrarNegocio(BID_OTRO, 'zz-cobro-adicional-b')
  for (const role of ['admin', 'cashier', 'waiter'] as const) users[role] = uid(BID, role)
  cajaOtro = uid(BID_OTRO, 'cashier')
  sql(`INSERT INTO categories (business_id, name, sort_order, requires_preparation) VALUES (${BID}, 'ZZ Cocina', 0, 1), (${BID}, 'ZZ Bebidas', 1, 0)`)
  const cat = (n: string): number => Number(sql(`SELECT id FROM categories WHERE business_id=${BID} AND name='${n}'`))
  const nuevo = (nombre: keyof typeof prod, cols: string, vals: string, categoria: string): void => {
    sql(`INSERT INTO products (business_id, name, updated_at, category_id, ${cols}) VALUES (${BID}, 'ZZ ${nombre}', NOW(3), ${cat(categoria)}, ${vals})`)
    prod[nombre] = Number(sql(`SELECT id FROM products WHERE business_id=${BID} AND name='ZZ ${nombre}'`))
    sql(`INSERT INTO inventory_entries (business_id, product_id, quantity, entry_type, notes, created_by, created_at) VALUES (${BID}, ${prod[nombre]}, 100, 'adjustment', 'ZZ seed', ${users.admin}, NOW(3))`)
  }
  nuevo('plato', 'price_per_unit_usd, cost_per_unit_usd', `${P.plato}, 4`, 'ZZ Cocina')
  nuevo('huevo', 'price_per_unit_usd, cost_per_unit_usd', `${P.huevo}, 0.4`, 'ZZ Cocina')
  nuevo('queso', "sale_mode, base_unit_label, price_per_kg_usd, cost_per_unit_usd", `'weight', 'kg', ${P.quesoKg}, 5`, 'ZZ Bebidas')
  nuevo('bebida', 'price_per_unit_usd, cost_per_unit_usd', `${P.bebida}, 1`, 'ZZ Bebidas')
  for (const [k, n, t, f] of [['efectivo', 'ZZ Efectivo', 'cash', 0], ['movil', 'ZZ Pago móvil', 'transfer', 0], ['cashea', 'ZZ Cashea', 'other', 1]] as const) {
    sql(`INSERT INTO payment_methods (business_id, name, type, is_financing, sort_order, is_active) VALUES (${BID}, '${n}', '${t}', ${f}, 0, 1)`)
    pm[k] = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='${n}'`))
  }
  sql(`INSERT INTO prep_stations (business_id, name, is_default, active, sort_order, warn_min, critical_min) VALUES (${BID}, 'ZZ Cocina', 1, 1, 0, 10, 20)`)
  estacion = Number(sql(`SELECT id FROM prep_stations WHERE business_id=${BID}`))
})
test.afterAll(() => { limpiar(BID); limpiar(BID_OTRO) })

test('1 · cobrado → huevo + 0,5 kg de queso: venta adicional pagada y enlazada; total cobrado = suma; el reporte suma cada venta una vez', async () => {
  const [caja, admin] = await Promise.all([api('cashier'), api('admin')])
  const { id } = pedido()
  const venta1 = await cobrar(caja, id)
  const antesReporte = await cobradoDelDia(admin)
  const [huevoAntes, quesoAntes] = [stockNeto(prod.huevo), stockNeto(prod.queso)]

  const r = await adicional(caja, id, [{ product_id: prod.huevo, quantity: 1 }, { product_id: prod.queso, quantity: 0.5 }])
  expect(r.status(), await r.text()).toBe(200)
  const { sale_id: venta2, total_usd } = await r.json() as { sale_id: number; total_usd: number }
  const esperado = P.huevo + 0.5 * P.quesoKg
  expect(total_usd).toBe(esperado)

  // Segunda venta pagada, enlazada al pedido; la original intacta.
  expect(sql(`SELECT CONCAT(status,'|',extra_of_order_id,'|',total_usd,'|',total_bs) FROM sales WHERE id=${venta2}`)).toBe(`paid|${id}|${esperado.toFixed(2)}|${(esperado * RATE).toFixed(2)}`)
  expect(Number(sql(`SELECT sale_id FROM orders WHERE id=${id}`))).toBe(venta1)
  expect(Number(sql(`SELECT total_usd FROM sales WHERE id=${venta1}`))).toBe(P.plato)
  expect(sql(`SELECT CONCAT(amount_usd,'|',payment_method_id) FROM sale_payments WHERE sale_id=${venta2}`)).toBe(`${esperado.toFixed(2)}|${pm.efectivo}`)
  // Cada línea de la venta apunta a su línea nueva del pedido; el queso se vendió por peso (0.5).
  expect(sql(`SELECT GROUP_CONCAT(CONCAT(si.product_id,':',si.quantity,':',oi.order_id) ORDER BY si.product_id) FROM sale_items si JOIN order_items oi ON oi.id=si.order_item_id WHERE si.sale_id=${venta2}`))
    .toBe([`${prod.huevo}:1.000:${id}`, `${prod.queso}:0.500:${id}`].sort((a, b) => Number(a.split(':')[0]) - Number(b.split(':')[0])).join(','))
  // Stock: descontado al pagar, una sola vez.
  expect(stockNeto(prod.huevo)).toBe(huevoAntes - 1)
  expect(stockNeto(prod.queso)).toBe(quesoAntes - 0.5)
  // El pedido cuadra con sus líneas y su detalle trae los dos cobros.
  expect(Number(sql(`SELECT total_usd FROM orders WHERE id=${id}`))).toBe(P.plato + esperado)
  const det = await (await caja.get(`/api/orders/${id}`)).json() as { order: { cobros: Array<{ sale_id: number; tipo: string }>; total_cobrado_usd: number; total_cobrado_bs: number; pago: { total_usd: number; recibido_usd: number; saldo_pendiente_usd: number }; items: Array<{ product_id: number; adicional: string | null }> } }
  expect([det.order.pago.total_usd, det.order.pago.recibido_usd, det.order.pago.saldo_pendiente_usd]).toEqual([P.plato + esperado, P.plato + esperado, 0])
  expect(det.order.cobros.map(c => [c.sale_id, c.tipo])).toEqual([[venta1, 'venta'], [venta2, 'adicional']])
  expect(det.order.total_cobrado_usd).toBe(P.plato + esperado)
  expect(det.order.total_cobrado_bs).toBe((P.plato + esperado) * RATE)
  expect(det.order.items.find(i => i.product_id === prod.plato)?.adicional).toBeNull()
  expect(det.order.items.find(i => i.product_id === prod.huevo)?.adicional).toBe(sql(`SELECT ticket_number FROM sales WHERE id=${venta2}`))
  // Reporte del día: sube exactamente por el adicional (sin doble conteo) y cuadra con la suma de ventas en la DB.
  const despues = await cobradoDelDia(admin)
  expect(Math.round((despues - antesReporte) * 100) / 100).toBe(esperado)
  expect(despues).toBe(Number(sql(`SELECT SUM(total_usd) FROM sales WHERE business_id=${BID} AND status IN ('paid','partial_return')`)))
  // Bitácora.
  const log = sql(`SELECT CONCAT(user_id,'|',JSON_EXTRACT(new_values,'$.sale_id')) FROM activity_logs WHERE business_id=${BID} AND action='order_cobro_adicional' AND model_id=${id}`)
  expect(log).toBe(`${users.cashier}|${venta2}`)
  await Promise.all([caja.dispose(), admin.dispose()])
})

test('2 · a crédito → el adicional se cobra al contado; la deuda original no cambia', async () => {
  const admin = await api('admin')
  const { id, cliente } = pedido()
  sql(`UPDATE clients SET credit_authorized=1, credit_limit_usd=NULL WHERE id=${cliente}`)
  const cr = await admin.post(`/api/orders/${id}/cerrar-credito`, { data: { confirmed_client_id: cliente, credit_days: 15 } })
  expect(cr.status(), await cr.text()).toBe(200)
  const venta1 = Number(sql(`SELECT sale_id FROM orders WHERE id=${id}`))
  const deuda = (): string => sql(`SELECT CONCAT(status,'|',total_usd,'|',(SELECT COUNT(*) FROM sale_abonos WHERE sale_id=${venta1})) FROM sales WHERE id=${venta1}`)
  const antes = deuda()
  expect(antes).toBe(`credit|${P.plato.toFixed(2)}|0`)

  const r = await adicional(admin, id, [{ product_id: prod.bebida, quantity: 2 }])
  expect(r.status(), await r.text()).toBe(200)
  const { sale_id } = await r.json() as { sale_id: number }
  expect(sql(`SELECT CONCAT(status,'|',total_usd,'|',extra_of_order_id) FROM sales WHERE id=${sale_id}`)).toBe(`paid|${(2 * P.bebida).toFixed(2)}|${id}`)
  expect(deuda()).toBe(antes)
  const det = await (await admin.get(`/api/orders/${id}`)).json() as { order: { pago_estado: string; pago: { saldo_pendiente_usd: number }; total_cobrado_usd: number } }
  expect(det.order.pago_estado).toBe('a_credito')
  expect(det.order.pago.saldo_pendiente_usd).toBe(P.plato)            // la deuda sigue siendo la del pedido original
  expect(det.order.total_cobrado_usd).toBe(2 * P.bebida)               // lo cobrado: solo el adicional (el crédito no es cobrado)
  await admin.dispose()
})

test('3 · en cocina con estaciones → el huevo entra a su estación; la bebida nace lista; el pedido listo vuelve a preparación', async () => {
  const caja = await api('cashier')
  const admin = await api('admin')
  const { id } = pedido({ status: 'ready', enEstacion: true })
  sql(`UPDATE order_items SET kds_status='ready', ready_at=NOW(3) WHERE order_id=${id}`)
  await cobrar(caja, id)
  const r = await adicional(caja, id, [{ product_id: prod.huevo, quantity: 1 }, { product_id: prod.bebida, quantity: 1 }])
  expect(r.status(), await r.text()).toBe(200)
  const fila = (p: number): string => sql(`SELECT CONCAT(kds_status,'|',IFNULL(station_id,0)) FROM order_items WHERE order_id=${id} AND product_id=${p}`)
  expect(fila(prod.huevo)).toBe(`sent|${estacion}`)
  expect(fila(prod.bebida)).toBe('ready|0')
  expect(sql(`SELECT status FROM orders WHERE id=${id}`)).toBe('preparing')
  const board = await (await admin.get(`/api/restaurante/kds?station=${estacion}`)).json() as { tickets?: Array<{ order_id: number; items: Array<{ product_name: string; status: string }> }> }
  const ticket = board.tickets?.find(t => t.order_id === id)
  expect(ticket?.items.find(i => i.product_name === 'ZZ huevo')?.status).toBe('sent')
  const log = JSON.parse(sql(`SELECT JSON_EXTRACT(new_values,'$') FROM activity_logs WHERE business_id=${BID} AND action='order_cobro_adicional' AND model_id=${id}`)) as { cocina: string }
  expect(log.cocina).toBe('estaciones')
  await Promise.all([caja.dispose(), admin.dispose()])
})

test('4 · permisos y bordes: otro negocio → 404; mesonero → 403; sin venta → 409; financiador → 422; unidad no entera → 400', async () => {
  const [caja, mesonero, ajena] = await Promise.all([api('cashier'), api('waiter'), api('cashier', BID_OTRO, cajaOtro)])
  const { id } = pedido()
  const item = [{ product_id: prod.huevo, quantity: 1 }]
  const sinVenta = await adicional(caja, id, item)
  expect(sinVenta.status()).toBe(409)
  expect((await sinVenta.json() as { code: string }).code).toBe('ORDER_NOT_CHARGED')
  await cobrar(caja, id)
  expect((await adicional(ajena, id, item, Number(sql(`SELECT id FROM payment_methods WHERE business_id=${BID_OTRO} LIMIT 1`)))).status()).toBe(404)
  expect((await adicional(mesonero, id, item)).status()).toBe(403)
  expect((await adicional(caja, id, item, pm.cashea)).status()).toBe(422)
  expect((await adicional(caja, id, [{ product_id: prod.huevo, quantity: 1.5 }])).status()).toBe(400)
  // Ninguno de esos intentos dejó venta, línea ni stock.
  expect(Number(sql(`SELECT COUNT(*) FROM sales WHERE extra_of_order_id=${id}`))).toBe(0)
  expect(Number(sql(`SELECT COUNT(*) FROM order_items WHERE order_id=${id}`))).toBe(1)
  await Promise.all([caja.dispose(), mesonero.dispose(), ajena.dispose()])
})

test('5 · panel: "Agregar y cobrar aparte" desde el detalle y el detalle con dos cobros (1440 y 390)', async ({ page }: { page: Page }) => {
  const caja = await api('cashier')
  const { id, numero } = pedido()
  await cobrar(caja, id)
  await page.context().addCookies([{ name: 'activopos_session', value: await token('cashier'), url: BASE }])
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto('/pedidos')
  await page.getByRole('listitem', { name: `Pedido ${numero}` }).click({ position: { x: 24, y: 14 } })
  const modal = page.getByRole('dialog', { name: `Pedido ${numero}` })
  await expect(modal).toBeVisible()
  await modal.getByTestId('detalle-cobro-adicional').click()
  const add = page.getByRole('dialog', { name: new RegExp(`Agregar y cobrar aparte · ${numero}`) })
  await add.getByTestId('adicional-buscar').fill('huevo')
  await add.getByRole('button', { name: /ZZ huevo/ }).click({ timeout: 10_000 })
  await add.getByTestId('adicional-buscar').fill('queso')
  await add.getByRole('button', { name: /ZZ queso/ }).click({ timeout: 10_000 })
  await add.getByTestId('adicional-cantidad').nth(1).fill('0,5')
  await add.getByTestId('adicional-confirmar').click()
  await expect(modal.getByTestId('detalle-cobros')).toBeVisible()
  await expect(modal.getByTestId('detalle-cobro')).toHaveCount(2)
  await expect(modal.getByTestId('detalle-total-cobrado')).toContainText(`$${(P.plato + P.huevo + 0.5 * P.quesoKg).toFixed(2)}`)
  await expect(modal.getByTestId('line-adicional')).toHaveCount(2)
  expect(Number(sql(`SELECT COUNT(*) FROM sales WHERE extra_of_order_id=${id} AND status='paid'`))).toBe(1)
  const dir = process.env.CAPTURAS_DIR
  if (dir) {
    await modal.getByTestId('detalle-cobros').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${dir}/detalle-dos-cobros-1440.png` })
    await page.setViewportSize({ width: 390, height: 844 })
    await modal.getByTestId('detalle-cobros').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${dir}/detalle-dos-cobros-390.png` })
  }
  await caja.dispose()
})
