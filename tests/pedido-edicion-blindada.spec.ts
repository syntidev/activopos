import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { PLATOS, limpiarCarta, sembrarCarta } from './carta-helpers'

/**
 * Edición blindada de pedidos abiertos (PATCH /api/orders/[id]/items) — negocio ZZ propio zz-pedido-edicion (plantilla carta).
 *  - la línea que se mantiene conserva nota y opciones de carta; una línea nueva trae su nota;
 *  - bitácora order_items_edited con quién, qué y total antes → después;
 *  - permisos: solo quien cobra pedidos (super_admin/admin/cashier); con pago registrado (cobrado, crédito, abono) → 409;
 *  - concurrencia optimista: el segundo PATCH armado sobre el estado viejo recibe 409 ORDER_STALE y nada se pierde;
 *  - pedido en cocina: lo nuevo entra a su estación, lo quitado y lo cambiado se tachan ("Modificado en caja").
 * Nada de esto toca 33, 55 ni 87.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3101'
const SLUG = 'zz-pedido-edicion'
const NOTA = 'con huevo extra'
const OPCION = 'Tres cuartos'
const EXTRA_OPCION = 2
const HUEVO = 'ZZ Extra · Huevo'
const PRECIO_HUEVO = 1.5
const SIMPLES = PLATOS.filter(p => !p.tamanos && PLATOS.filter(o => o.nombre.includes(p.nombre)).length === 1)
const PLATO_A = SIMPLES[0]
const PLATO_B = SIMPLES.find(p => p.categoria !== PLATO_A.categoria)!

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let bid = 0
const users: Record<'admin' | 'cashier' | 'waiter', number> = { admin: 0, cashier: 0, waiter: 0 }
let opcionId = 0
let huevoId = 0
const q = (s: string): string => s.replace(/'/g, "''")
const productoId = (nombre: string): number => Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${q(nombre)}'`))
const aleatorio = (): string => String(Math.floor(1e6 + Math.random() * 9e6))
const ip = (): string => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(1 + Math.random() * 250)}`

function limpiar(): void {
  const id = sql(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`)
  if (!id) return
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${id}`)
  sql(`DELETE sa FROM sale_abonos sa JOIN sales s ON s.id=sa.sale_id WHERE s.business_id=${id}`)
  sql(`DELETE sp FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id WHERE s.business_id=${id}`)
  sql(`DELETE si FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${id}`)
  sql(`DELETE FROM sales WHERE business_id=${id}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${id}`)
  sql(`DELETE FROM catalog_events WHERE business_id=${id}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${id}`)
  sql(`DELETE FROM orders WHERE business_id=${id}`)
  sql(`DELETE FROM clients WHERE business_id=${id}`)
  sql(`UPDATE categories SET station_id=NULL WHERE business_id=${id}`)
  sql(`UPDATE products SET station_id=NULL WHERE business_id=${id}`)
  sql(`DELETE FROM prep_stations WHERE business_id=${id}`)
  sql(`DELETE FROM product_options WHERE group_id IN (SELECT g.id FROM product_option_groups g JOIN products p ON p.id=g.product_id WHERE p.business_id=${id})`)
  sql(`DELETE FROM product_option_groups WHERE product_id IN (SELECT id FROM products WHERE business_id=${id})`)
  limpiarCarta(SLUG)
}

async function token(role: 'admin' | 'cashier' | 'waiter'): Promise<string> {
  return new SignJWT({ userId: users[role], businessId: bid, role, name: `ZZ ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function api(role: 'admin' | 'cashier' | 'waiter'): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(role)}` } })
}

/** Pedido por la API pública de la carta: A ×1 y B ×1 con opción (+$2) y nota. Nace received, sin venta, con reserva. */
async function pedir(): Promise<{ id: number; numero: string }> {
  const pub = await pwRequest.newContext({ baseURL: BASE })
  const res = await pub.post(`/api/catalog/${SLUG}/order`, {
    headers: { 'x-real-ip': ip() },
    data: {
      items: [{ product_id: productoId(PLATO_A.nombre), qty: 1 }, { product_id: productoId(PLATO_B.nombre), qty: 1, options: [opcionId], note: NOTA }],
      customer_name: 'Pedro Gomez', customer_phone: `0414${aleatorio()}`, customer_reference: 'Para llevar', payment_method: 'Pago móvil', customer_cedula: `V${aleatorio()}`,
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  const { order_id, ticket_number } = await res.json() as { order_id: number; ticket_number: string }
  await pub.dispose()
  return { id: order_id, numero: ticket_number }
}

interface Linea { id: number; product_id: number; product_name: string; variant_id: number | null; quantity: string; note: string | null; kds_status: string | null }
async function lineas(c: APIRequestContext, orderId: number): Promise<Linea[]> {
  const j = await (await c.get(`/api/orders/${orderId}`)).json() as { order: { items: Linea[] } }
  return j.order.items
}
const vivas = (ls: Linea[]): Linea[] => ls.filter(l => l.kds_status !== 'void')
const base = (ls: Linea[]): Array<{ id: number; quantity: number }> => vivas(ls).map(l => ({ id: l.id, quantity: Number(l.quantity) }))
const mantener = (l: Linea, quantity = Number(l.quantity)) => ({ id: l.id, product_id: l.product_id, product_name: l.product_name, quantity })
const huevo = (note?: string) => ({ product_id: huevoId, product_name: HUEVO, quantity: 1, ...(note ? { note } : {}) })
const deLinea = (ls: Linea[], nombre: string): Linea => vivas(ls).find(l => l.product_name === nombre)!

test.beforeAll(() => {
  limpiar()
  bid = sembrarCarta({ slug: SLUG })
  users.admin = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' LIMIT 1`))
  for (const role of ['cashier', 'waiter'] as const) {
    sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${bid}, 'ZZ ${role}', 'zz-${role}-${bid}@zz-carta.invalid', '${role}', 1, 'x', NOW(3))`)
    users[role] = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='${role}' LIMIT 1`))
  }
  sql(`UPDATE businesses SET catalog_plan='operacion', subscription_active=1, subscription_expires_at=NULL, modules_enabled=CONCAT(COALESCE(NULLIF(modules_enabled,''),'pos'),',kds'), restaurante_enabled=0 WHERE id=${bid}`)
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${bid}`)
  const b = productoId(PLATO_B.nombre)
  sql(`INSERT INTO product_option_groups (product_id, name, required, multiple, sort_order, is_active) VALUES (${b}, 'Término', 1, 0, 0, 1)`)
  const g = Number(sql(`SELECT id FROM product_option_groups WHERE product_id=${b} AND name='Término'`))
  sql(`INSERT INTO product_options (group_id, name, price_extra_usd, sort_order, is_active) VALUES (${g}, 'Medio', 0, 0, 1), (${g}, '${OPCION}', ${EXTRA_OPCION}, 1, 1)`)
  opcionId = Number(sql(`SELECT id FROM product_options WHERE group_id=${g} AND name='${OPCION}'`))
  // El "extra" que caja agrega: un producto aparte, con existencias, en la categoría del plato A.
  sql(`INSERT INTO products (business_id, name, updated_at, price_per_unit_usd, category_id, show_in_catalog) VALUES (${bid}, '${q(HUEVO)}', NOW(3), ${PRECIO_HUEVO}, (SELECT category_id FROM products p2 WHERE p2.id=${productoId(PLATO_A.nombre)}), 1)`)
  huevoId = productoId(HUEVO)
  sql(`INSERT INTO inventory_entries (business_id, product_id, quantity, entry_type, notes, created_by, created_at) VALUES (${bid}, ${huevoId}, 999, 'adjustment', 'ZZ seed', ${users.admin}, NOW(3))`)
})
test.afterAll(() => { limpiar() })

test('1 · nota y opciones conservadas al agregar "Extra · Huevo" (caja); la línea nueva trae su nota y reserva stock', async () => {
  const caja = await api('cashier')
  const { id, numero } = await pedir()
  const antes = await lineas(caja, id)
  const b = deLinea(antes, PLATO_B.nombre)
  const res = await caja.patch(`/api/orders/${id}/items`, { data: { base: base(antes), items: [...vivas(antes).map(l => mantener(l)), huevo('para el plato B')] } })
  expect(res.status(), await res.text()).toBe(200)

  const fila = sql(`SELECT id, note, JSON_UNQUOTE(JSON_EXTRACT(modifiers,'$[0].option')), price_per_unit_usd FROM order_items WHERE order_id=${id} AND product_name='${q(PLATO_B.nombre)}'`).split('\t')
  expect(Number(fila[0])).toBe(b.id)                          // misma línea: no se recrea
  expect(fila[1]).toBe(NOTA)                                  // nota conservada
  expect(fila[2]).toBe(OPCION)                                // opción de carta conservada
  expect(Number(fila[3])).toBe(PLATO_B.precio + EXTRA_OPCION) // y su extra sigue en el precio
  expect(sql(`SELECT note FROM order_items WHERE order_id=${id} AND product_id=${huevoId}`)).toBe('para el plato B')
  expect(Number(sql(`SELECT total_usd FROM orders WHERE id=${id}`))).toBe(PLATO_A.precio + PLATO_B.precio + EXTRA_OPCION + PRECIO_HUEVO)
  expect(Number(sql(`SELECT -SUM(quantity) FROM inventory_entries WHERE business_id=${bid} AND product_id=${huevoId} AND entry_type='reservation' AND notes LIKE '%${numero}'`))).toBe(1)
  await caja.dispose()
})

test('2 · bitácora: quién, líneas agregadas/quitadas, cantidad antes→después y total antes→después', async () => {
  const caja = await api('cashier')
  const { id } = await pedir()
  const antes = await lineas(caja, id)
  const a = deLinea(antes, PLATO_A.nombre)
  const b = deLinea(antes, PLATO_B.nombre)
  // Quita A, sube B de 1 a 3 y agrega el huevo.
  const res = await caja.patch(`/api/orders/${id}/items`, { data: { base: base(antes), items: [mantener(b, 3), huevo()] } })
  expect(res.status(), await res.text()).toBe(200)
  const log = sql(`SELECT user_id, JSON_EXTRACT(new_values,'$') FROM activity_logs WHERE business_id=${bid} AND action='order_items_edited' AND model_type='Order' AND model_id=${id}`).split('\t')
  expect(Number(log[0])).toBe(users.cashier)
  const v = JSON.parse(log[1]) as { agregadas: Array<{ producto: string; cantidad: number }>; quitadas: Array<{ id: number; cantidad: number }>; cantidades: Array<{ id: number; antes: number; despues: number }>; total_antes: number; total_despues: number }
  expect(v.agregadas).toEqual([expect.objectContaining({ producto: HUEVO, cantidad: 1 })])
  expect(v.quitadas).toEqual([expect.objectContaining({ id: a.id, cantidad: 1 })])
  expect(v.cantidades).toEqual([expect.objectContaining({ id: b.id, antes: 1, despues: 3 })])
  expect(v.total_antes).toBe(PLATO_A.precio + PLATO_B.precio + EXTRA_OPCION)
  expect(v.total_despues).toBe(3 * (PLATO_B.precio + EXTRA_OPCION) + PRECIO_HUEVO)
  await caja.dispose()
})

test('3 · permisos: mesonero → 403; con pago parcial registrado (crédito + abono) quitar una línea → 409 para caja y para admin', async () => {
  const [caja, admin, mesonero] = await Promise.all([api('cashier'), api('admin'), api('waiter')])
  const { id } = await pedir()
  const antes = await lineas(admin, id)
  const b = deLinea(antes, PLATO_B.nombre)
  const sinA = { base: base(antes), items: [mantener(b)] }
  expect((await mesonero.patch(`/api/orders/${id}/items`, { data: sinA })).status()).toBe(403)
  expect(Number(sql(`SELECT COUNT(*) FROM order_items WHERE order_id=${id}`))).toBe(2)

  // Crédito autorizado al cliente del pedido, cierre a crédito y un abono parcial.
  const clientId = Number(sql(`SELECT client_id FROM orders WHERE id=${id}`))
  sql(`UPDATE clients SET credit_authorized=1, credit_limit_usd=NULL WHERE id=${clientId}`)
  const cr = await admin.post(`/api/orders/${id}/cerrar-credito`, { data: { confirmed_client_id: clientId, credit_days: 15 } })
  expect(cr.status(), await cr.text()).toBe(200)
  const saleId = Number(sql(`SELECT sale_id FROM orders WHERE id=${id}`))
  const pm = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Pago móvil'`))
  sql(`INSERT INTO sale_abonos (sale_id, payment_method_id, amount_bs, amount_usd, rate_used, created_by, created_at) VALUES (${saleId}, ${pm}, 100, 1, 100, ${users.admin}, NOW(3))`)

  for (const quien of [caja, admin]) {
    const r = await quien.patch(`/api/orders/${id}/items`, { data: sinA })
    expect(r.status()).toBe(409)
    expect((await r.json() as { code: string }).code).toBe('ORDER_CHARGED')
  }
  expect(Number(sql(`SELECT COUNT(*) FROM order_items WHERE order_id=${id}`))).toBe(2)
  await Promise.all([caja.dispose(), admin.dispose(), mesonero.dispose()])
})

test('4 · pedido pagado → 409 (no editable)', async () => {
  const admin = await api('admin')
  const { id } = await pedir()
  const pm = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Pago móvil'`))
  const cobro = await admin.post(`/api/orders/${id}/cobrar`, { data: { payment_method_id: pm } })
  expect(cobro.status(), await cobro.text()).toBe(200)
  const antes = await lineas(admin, id)
  const r = await admin.patch(`/api/orders/${id}/items`, { data: { base: base(antes), items: [...vivas(antes).map(l => mantener(l)), huevo()] } })
  expect(r.status()).toBe(409)
  expect((await r.json() as { code: string }).code).toBe('ORDER_CHARGED')
  await admin.dispose()
})

test('5 · dos PATCH concurrentes: uno gana, el otro recibe ORDER_STALE; al reintentar sobre lo nuevo no se pierde nada', async () => {
  const [c1, c2] = await Promise.all([api('cashier'), api('admin')])
  const { id } = await pedir()
  const antes = await lineas(c1, id)
  const b = deLinea(antes, PLATO_B.nombre)
  const [r1, r2] = await Promise.all([
    c1.patch(`/api/orders/${id}/items`, { data: { base: base(antes), items: [...vivas(antes).map(l => mantener(l)), huevo('primera caja')] } }),
    c2.patch(`/api/orders/${id}/items`, { data: { base: base(antes), items: [...vivas(antes).map(l => mantener(l, l.id === b.id ? 2 : Number(l.quantity)))] } }),
  ])
  const estados = [r1.status(), r2.status()].sort()
  expect(estados).toEqual([200, 409])
  const perdedor = r1.status() === 409 ? r1 : r2
  expect((await perdedor.json() as { code: string }).code).toBe('ORDER_STALE')

  // El segundo ve el estado del primero y aplica lo suyo encima.
  const ahora = await lineas(c2, id)
  const items = r1.status() === 409
    ? [...vivas(ahora).map(l => mantener(l)), huevo('primera caja')]
    : vivas(ahora).map(l => mantener(l, l.id === b.id ? 2 : Number(l.quantity)))
  const r3 = await (r1.status() === 409 ? c1 : c2).patch(`/api/orders/${id}/items`, { data: { base: base(ahora), items } })
  expect(r3.status(), await r3.text()).toBe(200)
  const final = vivas(await lineas(c1, id))
  expect(final.find(l => l.product_id === huevoId)?.note).toBe('primera caja')
  expect(Number(final.find(l => l.id === b.id)?.quantity)).toBe(2)
  expect(final.find(l => l.id === b.id)?.note).toBe(NOTA)
  await Promise.all([c1.dispose(), c2.dispose()])
})

test('6 · pedido en cocina (estaciones): lo nuevo entra a su estación, lo quitado y lo cambiado se tachan "Modificado en caja"', async () => {
  const [caja, admin] = await Promise.all([api('cashier'), api('admin')])
  sql(`UPDATE businesses SET restaurante_enabled=1 WHERE id=${bid}`)
  sql(`INSERT INTO prep_stations (business_id, name, is_default, active, sort_order, warn_min, critical_min) VALUES (${bid}, 'Cocina', 1, 1, 0, 10, 20)`)
  const estacion = Number(sql(`SELECT id FROM prep_stations WHERE business_id=${bid} AND name='Cocina'`))
  const { id } = await pedir()
  // Pedido ya en las estaciones y SIN venta (p. ej. uno enviado antes de la regla del 2026-12-14): sus platos están 'sent'.
  sql(`UPDATE order_items SET kds_status='sent', station_id=${estacion}, sent_at=NOW(3), kds_updated_at=NOW(3) WHERE order_id=${id}`)
  const antes = await lineas(caja, id)
  const a = deLinea(antes, PLATO_A.nombre)
  const b = deLinea(antes, PLATO_B.nombre)

  const res = await caja.patch(`/api/orders/${id}/items`, { data: { base: base(antes), items: [mantener(b, 2), huevo('para el B')] } })
  expect(res.status(), await res.text()).toBe(200)

  const fila = (lid: number): string[] => sql(`SELECT kds_status, IFNULL(void_reason,''), IFNULL(station_id,0) FROM order_items WHERE id=${lid}`).split('\t')
  expect(fila(a.id)).toEqual(['void', 'Modificado en caja', String(estacion)])   // quitada: tachada, no borrada
  expect(fila(b.id)).toEqual(['void', 'Modificado en caja', String(estacion)])   // cantidad cambiada: la vieja se tacha…
  const nuevaB = sql(`SELECT kds_status, station_id, quantity, note, JSON_UNQUOTE(JSON_EXTRACT(modifiers,'$[0].option')) FROM order_items WHERE order_id=${id} AND product_id=${productoId(PLATO_B.nombre)} AND kds_status<>'void'`).split('\t')
  expect(nuevaB).toEqual(['sent', String(estacion), '2.000', NOTA, OPCION])       // …y entra la nueva con su nota y opción
  expect(sql(`SELECT CONCAT(kds_status,'|',station_id,'|',note) FROM order_items WHERE order_id=${id} AND product_id=${huevoId}`)).toBe(`sent|${estacion}|para el B`)
  expect(Number(sql(`SELECT total_usd FROM orders WHERE id=${id}`))).toBe(2 * (PLATO_B.precio + EXTRA_OPCION) + PRECIO_HUEVO)

  // La cocina lo ve: el tablero de la estación trae el huevo y los platos tachados con su motivo.
  const board = await (await admin.get(`/api/restaurante/kds?station=${estacion}`)).json() as { tickets: Array<{ order_id: number; items: Array<{ product_name: string; status: string; void_reason: string | null; quantity: number }> }> }
  const ticket = board.tickets.find(t => t.order_id === id)!
  expect(ticket.items.find(i => i.product_name === HUEVO)?.status).toBe('sent')
  expect(ticket.items.filter(i => i.status === 'void').map(i => i.void_reason)).toEqual(['Modificado en caja', 'Modificado en caja'])
  expect(ticket.items.filter(i => i.status !== 'void' && i.product_name === PLATO_B.nombre).map(i => i.quantity)).toEqual([2])

  // Nunca desincronizado: lo que se cobra es exactamente lo vivo (sin lo tachado).
  const pm = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Pago móvil'`))
  const cobro = await admin.post(`/api/orders/${id}/cobrar`, { data: { payment_method_id: pm } })
  expect(cobro.status(), await cobro.text()).toBe(200)
  const saleId = Number(sql(`SELECT sale_id FROM orders WHERE id=${id}`))
  expect(Number(sql(`SELECT total_usd FROM sales WHERE id=${saleId}`))).toBe(2 * (PLATO_B.precio + EXTRA_OPCION) + PRECIO_HUEVO)
  expect(Number(sql(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${saleId}`))).toBe(2)
  sql(`UPDATE businesses SET restaurante_enabled=0 WHERE id=${bid}`)
  await Promise.all([caja.dispose(), admin.dispose()])
})

test('6b · pedido en la pantalla de cocina de siempre (send_to_kds, sin estaciones): /kds ve las líneas nuevas al instante', async () => {
  const [caja, admin] = await Promise.all([api('cashier'), api('admin')])
  const { id, numero } = await pedir()
  sql(`UPDATE orders SET send_to_kds=1 WHERE id=${id}`)
  const antes = await lineas(caja, id)
  const res = await caja.patch(`/api/orders/${id}/items`, { data: { base: base(antes), items: [mantener(deLinea(antes, PLATO_B.nombre)), huevo('aparte')] } })
  expect(res.status(), await res.text()).toBe(200)
  const kds = await (await admin.get('/api/kds/orders')).json() as { orders: Array<{ order_number: string; items: Array<{ product_name: string }> }> }
  const enCocina = kds.orders.find(o => o.order_number === numero)!
  expect(enCocina.items.map(i => i.product_name).sort()).toEqual([PLATO_B.nombre, HUEVO].sort())
  const log = JSON.parse(sql(`SELECT JSON_EXTRACT(new_values,'$') FROM activity_logs WHERE business_id=${bid} AND action='order_items_edited' AND model_id=${id}`)) as { cocina: string }
  expect(log.cocina).toBe('pantalla')
  await Promise.all([caja.dispose(), admin.dispose()])
})

test('7 · panel Pedidos: el detalle muestra la nota y al guardar con un producto agregado la conserva', async ({ page }: { page: Page }) => {
  const { id, numero } = await pedir()
  await page.context().addCookies([{ name: 'activopos_session', value: await token('cashier'), url: BASE }])
  await page.goto('/pedidos')
  await page.getByRole('listitem', { name: `Pedido ${numero}` }).click({ position: { x: 24, y: 14 } }) // esquina: el centro cae en un botón de la tarjeta
  const modal = page.getByRole('dialog', { name: `Pedido ${numero}` })
  await expect(modal).toBeVisible()
  await expect(modal.getByTestId('line-note')).toContainText(NOTA)
  await modal.getByRole('searchbox', { name: 'Buscar producto' }).fill('Huevo')
  await modal.getByRole('button', { name: new RegExp(HUEVO) }).click({ timeout: 10_000 })
  await modal.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByText('Pedido actualizado')).toBeVisible()
  expect(sql(`SELECT note FROM order_items WHERE order_id=${id} AND product_name='${q(PLATO_B.nombre)}'`)).toBe(NOTA)
  expect(Number(sql(`SELECT COUNT(*) FROM order_items WHERE order_id=${id} AND product_id=${huevoId}`))).toBe(1)
})
