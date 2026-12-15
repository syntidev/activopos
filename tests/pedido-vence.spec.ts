import { test, expect, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { PLATOS, limpiarCarta, sembrarCarta } from './carta-helpers'

/**
 * Pedido de catálogo sin cobrar ni cancelar: a las 24 h (configurable en settings.pedido_vence_horas) suelta su reserva, pasa a
 * cancelled con motivo "Vencido sin pago" y queda en la bitácora. Sin cron: se revisa al leer Pedidos y al crear un pedido.
 * Negocio ZZ propio (zz-pedido-vence); nada toca 33, 55 ni 87.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3101'
const SLUG = 'zz-pedido-vence'
const PLATO = PLATOS.find(p => !p.tamanos)!

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let bid = 0
let adminId = 0
let pagoMovilId = 0
const q = (s: string): string => s.replace(/'/g, "''")
const productoId = (): number => Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${q(PLATO.nombre)}'`))
const ip = (): string => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(1 + Math.random() * 250)}`
const estado = (id: number): string => sql(`SELECT status FROM orders WHERE id=${id}`)
const reservas = (numero: string): number =>
  Number(sql(`SELECT COUNT(*) FROM inventory_entries WHERE business_id=${bid} AND entry_type='reservation' AND notes LIKE '%${numero}'`))
const envejecer = (id: number, horas: number): void => { sql(`UPDATE orders SET created_at = UTC_TIMESTAMP(3) - INTERVAL ${horas} HOUR WHERE id=${id}`) }

function limpiar(): void {
  const id = sql(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`)
  if (!id) return
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${id}`)
  sql(`DELETE sp FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id WHERE s.business_id=${id}`)
  sql(`DELETE si FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${id}`)
  sql(`DELETE FROM sales WHERE business_id=${id}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${id}`)
  sql(`DELETE FROM catalog_events WHERE business_id=${id}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${id}`)
  sql(`DELETE FROM orders WHERE business_id=${id}`)
  limpiarCarta(SLUG)
}

async function sesionAdmin(page: Page): Promise<void> {
  const token = await new SignJWT({ userId: adminId, businessId: bid, role: 'admin', name: 'ZZ Admin Vence' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
}

async function pedir(page: Page): Promise<{ id: number; numero: string }> {
  const res = await page.request.post(`/api/catalog/${SLUG}/order`, {
    headers: { 'x-real-ip': ip() },
    data: { items: [{ product_id: productoId(), qty: 1 }], customer_name: 'Pedro Gomez', customer_phone: `0414${Math.floor(1e6 + Math.random() * 9e6)}`, customer_reference: 'Para llevar', payment_method: 'Pago móvil', customer_cedula: `V${Math.floor(1e6 + Math.random() * 9e6)}` },
  })
  expect(res.status(), await res.text()).toBe(201)
  const { order_id, ticket_number } = await res.json() as { order_id: number; ticket_number: string }
  return { id: order_id, numero: ticket_number }
}

test.beforeAll(() => {
  limpiar()
  bid = sembrarCarta({ slug: SLUG })
  adminId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' LIMIT 1`))
  pagoMovilId = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Pago móvil'`))
  sql(`UPDATE businesses SET settings='{}' WHERE id=${bid}`)
})
test.afterAll(() => { limpiar() })

test('1 · a las 25 h sin pago: al leer Pedidos pasa a cancelado, libera la reserva y queda en la bitácora', async ({ page }) => {
  await sesionAdmin(page)
  const p = await pedir(page)
  expect(reservas(p.numero)).toBe(1)
  envejecer(p.id, 25)
  expect((await page.request.get('/api/orders?limit=50')).status()).toBe(200)
  expect(estado(p.id)).toBe('cancelled')
  expect(reservas(p.numero)).toBe(0)
  expect(sql(`SELECT reason FROM activity_logs WHERE business_id=${bid} AND action='order_expired' AND model_id=${p.id}`)).toBe('Vencido sin pago')
  expect(sql(`SELECT JSON_EXTRACT(new_values,'$.automatico') FROM activity_logs WHERE business_id=${bid} AND action='order_expired' AND model_id=${p.id}`)).toBe('true')
  // Idempotente: otra lectura no duplica la bitácora.
  await page.request.get('/api/orders?limit=50')
  expect(sql(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${bid} AND action='order_expired' AND model_id=${p.id}`)).toBe('1')
})

test('2 · a las 23 h NO vence; un pedido cobrado de hace 30 h NO vence', async ({ page }) => {
  await sesionAdmin(page)
  const reciente = await pedir(page)
  envejecer(reciente.id, 23)
  const cobrado = await pedir(page)
  expect((await page.request.post(`/api/orders/${cobrado.id}/cobrar`, { data: { payment_method_id: pagoMovilId } })).status()).toBe(200)
  envejecer(cobrado.id, 30)
  await page.request.get('/api/orders?limit=50')
  expect(estado(reciente.id)).toBe('received')
  expect(reservas(reciente.numero)).toBe(1)
  expect(estado(cobrado.id)).toBe('received')
  expect(sql(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${bid} AND action='order_expired' AND model_id IN (${reciente.id},${cobrado.id})`)).toBe('0')
})

test('3 · configurable por negocio: con pedido_vence_horas=2 vence a las 3 h; con 0 nunca vence', async ({ page }) => {
  await sesionAdmin(page)
  sql(`UPDATE businesses SET settings=JSON_OBJECT('pedido_vence_horas', 2) WHERE id=${bid}`)
  const p = await pedir(page)
  envejecer(p.id, 3)
  await page.request.get('/api/orders?limit=50')
  expect(estado(p.id)).toBe('cancelled')
  expect(reservas(p.numero)).toBe(0)

  sql(`UPDATE businesses SET settings=JSON_OBJECT('pedido_vence_horas', 0) WHERE id=${bid}`)
  const eterno = await pedir(page)
  envejecer(eterno.id, 500)
  await page.request.get('/api/orders?limit=50')
  expect(estado(eterno.id)).toBe('received')
  sql(`UPDATE businesses SET settings='{}' WHERE id=${bid}`)
})

test('4 · sin que nadie abra Pedidos: crear un pedido nuevo también vence a los viejos', async ({ page }) => {
  await sesionAdmin(page)
  const viejo = await pedir(page)
  envejecer(viejo.id, 26)
  expect(estado(viejo.id)).toBe('received')
  await pedir(page)
  expect(estado(viejo.id)).toBe('cancelled')
  expect(reservas(viejo.numero)).toBe(0)
})
