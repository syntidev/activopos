import { test, expect, type Page, type APIResponse } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { PLATOS, limpiarCarta, sembrarCarta, tasaBcv, redondeo } from './carta-helpers'

/**
 * Carta → pedido → KDS → panel → cobro (negocio ZZ propio, plantilla carta, plan Operación con KDS):
 *  1. El cliente pide 2 platos desde 390 px (uno con opción + nota) → el pedido aparece en la pantalla de cocina en < 5 s con la opción escrita.
 *  2. Cocina lo prepara y lo marca listo → Pedidos del panel lo muestra "ready".
 *  3. Se cobra → el stock pasa de reserva a venta SOLO al pagar.
 *  4. Caso negativo: categoría sin "requiere preparación" → el pedido se crea (nunca se rechaza) y el panel dice "No enviado a cocina: <motivo>".
 * Nada de esto toca 33, 55 ni 87: el slug es zz-carta-kds.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3101'
const SLUG = 'zz-carta-kds'
const CEDULA = 'V12345678'
const NOTA = 'sin cebolla'
const OPCION = 'Tres cuartos'
const EXTRA = 2
// Nombres que no están contenidos en el de otro plato (el filtro por texto no debe resolver a dos tarjetas).
const SIMPLES = PLATOS.filter(p => !p.tamanos && PLATOS.filter(o => o.nombre.includes(p.nombre)).length === 1)
const PLATO_A = SIMPLES[0]
const PLATO_B = SIMPLES[1]

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let bid = 0
let adminId = 0
let pagoMovilId = 0
const productoId = (nombre: string): number => Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${nombre.replace(/'/g, "''")}'`))
const aleatorio = (): string => String(Math.floor(1e6 + Math.random() * 9e6))

function limpiar(): void {
  const id = sql(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`)
  if (!id) return
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${id}`)
  sql(`DELETE FROM sale_payments WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${id})`)
  sql(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${id})`)
  sql(`DELETE FROM sales WHERE business_id=${id}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${id}`)
  sql(`DELETE FROM catalog_events WHERE business_id=${id}`)
  sql(`DELETE FROM product_options WHERE group_id IN (SELECT g.id FROM product_option_groups g JOIN products p ON p.id=g.product_id WHERE p.business_id=${id})`)
  sql(`DELETE FROM product_option_groups WHERE product_id IN (SELECT id FROM products WHERE business_id=${id})`)
  limpiarCarta(SLUG)
}

async function sesionAdmin(page: Page): Promise<void> {
  const token = await new SignJWT({ userId: adminId, businessId: bid, role: 'admin', name: 'ZZ Admin Carta' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
}

test.beforeAll(() => {
  limpiar()
  bid = sembrarCarta({ slug: SLUG })
  adminId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' LIMIT 1`))
  pagoMovilId = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Pago móvil'`))
  // Plan Operación + módulo KDS encendido (derecho Y preferencia); sin restaurante: la cocina usa la pantalla de siempre (/kds).
  sql(`UPDATE businesses SET catalog_plan='operacion', subscription_active=1, subscription_expires_at=NULL, modules_enabled=CONCAT(COALESCE(NULLIF(modules_enabled,''),'pos'),',kds'), restaurante_enabled=0 WHERE id=${bid}`)
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${bid}`)
  // Opción del plato B: grupo obligatorio con un extra de $2.
  const b = productoId(PLATO_B.nombre)
  sql(`INSERT INTO product_option_groups (product_id, name, required, multiple, sort_order, is_active) VALUES (${b}, 'Término', 1, 0, 0, 1)`)
  const g = Number(sql(`SELECT id FROM product_option_groups WHERE product_id=${b} AND name='Término'`))
  sql(`INSERT INTO product_options (group_id, name, price_extra_usd, sort_order, is_active) VALUES (${g}, 'Medio', 0, 0, 1), (${g}, '${OPCION}', ${EXTRA}, 1, 1)`)
})
test.afterAll(() => { limpiar() })

let numero = ''
let pedidoId = 0

test('cliente (390 px) pide 2 platos, uno con opción y nota → el pedido nace enviado a cocina con el total correcto', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await page.goto(`/catalogo-carta/${SLUG}`)
  await page.getByTestId('carta-plato').filter({ hasText: PLATO_A.nombre }).getByTestId('carta-plato-agregar').click()
  await page.getByTestId('carta-plato').filter({ hasText: PLATO_B.nombre }).getByTestId('carta-plato-nombre').click()
  await page.locator(`[data-testid="carta-opcion"][data-grupo="Término"][data-opcion="${OPCION}"]`).click()
  await page.getByTestId('carta-nota').fill(NOTA)
  await page.getByTestId('carta-ficha-agregar').click()
  await page.getByTestId('carta-agregado').getByRole('button', { name: 'Ver mi pedido' }).click()

  await page.getByTestId('carta-modalidad-llevar').click()
  await page.getByTestId('carta-nombre-cliente').fill('Maria Perez')
  await page.getByTestId('carta-telefono').fill(`0414${aleatorio()}`)
  await page.getByTestId('carta-cedula').fill(CEDULA)
  await page.getByTestId('carta-pago-bs').click()
  // La cocina ya tiene la pantalla abierta cuando entra el pedido: se mide la espera real.
  const cocina = await ctx.newPage()
  await sesionAdmin(cocina)
  await cocina.goto('/kds')
  await expect(cocina.getByRole('heading', { name: /cocina|kds/i }).first()).toBeVisible()

  await page.getByTestId('carta-enviar').click()
  await expect(page.getByTestId('carta-confirmacion')).toBeVisible()
  const inicio = Date.now()                                              // el pedido ya existe: desde aquí corre la espera de la cocina
  numero = (await page.getByTestId('carta-numero-pedido').innerText()).trim()

  const fila = sql(`SELECT id, origin, status, send_to_kds, total_usd, total_bs, rate_used FROM orders WHERE business_id=${bid} AND order_number='${numero}'`).split('\t')
  pedidoId = Number(fila[0])
  expect(fila[1]).toBe('catalog')
  expect(fila[2]).toBe('received')
  expect(fila[3]).toBe('1')                                               // enviado a cocina
  const total = PLATO_A.precio + PLATO_B.precio + EXTRA
  expect(Number(fila[4])).toBe(total)                                     // el extra de la opción suma al total
  expect(Math.abs(Number(fila[5]) - redondeo(total * Number(fila[6])))).toBeLessThanOrEqual(0.01) // y el Bs sale de la tasa del pedido
  expect(Math.abs(Number(fila[6]) - tasaBcv())).toBeLessThanOrEqual(0.5)
  const linea = sql(`SELECT price_per_unit_usd, JSON_UNQUOTE(JSON_EXTRACT(modifiers,'$[0].option')), JSON_EXTRACT(modifiers,'$[0].price_usd'), note FROM order_items WHERE order_id=${pedidoId} AND product_name='${PLATO_B.nombre.replace(/'/g, "''")}'`).split('\t')
  expect(Number(linea[0])).toBe(PLATO_B.precio + EXTRA)
  expect(linea[1]).toBe(OPCION)
  expect(Number(linea[2])).toBe(EXTRA)
  expect(linea[3]).toBe(NOTA)

  // Cocina (< 5 s): el pedido sale en el KDS con la opción y la nota escritas.
  const tarjeta = cocina.getByRole('article').filter({ hasText: numero })
  await expect(tarjeta).toBeVisible({ timeout: 5_000 })
  expect(Date.now() - inicio).toBeLessThan(5_000)
  await expect(tarjeta.getByTestId('kds-opcion')).toContainText(`Término: ${OPCION}`)
  await expect(tarjeta.getByTestId('kds-nota-plato')).toContainText(NOTA)
  await expect(tarjeta).toContainText(PLATO_A.nombre)

  // Cocina lo prepara y lo marca listo.
  await tarjeta.getByRole('button', { name: new RegExp(`Preparando — pedido ${numero}`) }).click()
  await expect(tarjeta.getByRole('button', { name: new RegExp(`Marcar listo — pedido ${numero}`) })).toBeVisible()
  await tarjeta.getByRole('button', { name: new RegExp(`Marcar listo — pedido ${numero}`) }).click()
  await expect.poll(() => sql(`SELECT status FROM orders WHERE id=${pedidoId}`), { timeout: 10_000 }).toBe('ready')
  await ctx.close()
})

test('Pedidos del panel lo muestra listo, sin aviso de cocina (sí fue)', async ({ page }) => {
  await sesionAdmin(page)
  const res: APIResponse = await page.request.get('/api/orders?status=ready&limit=50')
  expect(res.ok()).toBe(true)
  const { orders } = await res.json() as { orders: Array<{ id: number; status: string; send_to_kds: boolean; kds_aviso: string | null }> }
  const o = orders.find(x => x.id === pedidoId)
  expect(o?.status).toBe('ready')
  expect(o?.send_to_kds).toBe(true)
  expect(o?.kds_aviso).toBeNull()
  await page.goto('/pedidos')
  await expect(page.getByText(numero).first()).toBeVisible()
  await expect(page.getByTestId('kds-aviso-badge')).toHaveCount(0)
})

test('stock: antes de cobrar hay reserva y ninguna venta; al cobrar la reserva pasa a venta', async ({ page }) => {
  const a = productoId(PLATO_A.nombre)
  const cuenta = (tipo: string): number => Number(sql(`SELECT COUNT(*) FROM inventory_entries WHERE business_id=${bid} AND product_id=${a} AND entry_type='${tipo}'`))
  expect(cuenta('reservation')).toBe(1)
  expect(cuenta('sale')).toBe(0)
  await sesionAdmin(page)
  const res = await page.request.post(`/api/orders/${pedidoId}/cobrar`, { data: { payment_method_id: pagoMovilId } })
  expect(res.status(), await res.text()).toBe(200)
  expect(cuenta('reservation')).toBe(0)
  expect(cuenta('sale')).toBe(1)
  expect(Number(sql(`SELECT SUM(quantity) FROM inventory_entries WHERE business_id=${bid} AND product_id=${a}`))).toBe(999 - 1)
  expect(sql(`SELECT status FROM sales WHERE id=(SELECT sale_id FROM orders WHERE id=${pedidoId})`)).toBe('paid')
})

test('negativo: categoría sin "requiere preparación" → el pedido se crea y el panel dice "No enviado a cocina"', async ({ page }) => {
  sql(`UPDATE categories SET requires_preparation=0 WHERE business_id=${bid}`)
  const res = await page.request.post(`/api/catalog/${SLUG}/order`, {
    data: {
      items: [{ product_id: productoId(PLATO_A.nombre), qty: 1 }],
      customer_name: 'Pedro Gomez', customer_phone: `0414${aleatorio()}`, customer_reference: 'Para llevar', payment_method: 'Pago móvil', customer_cedula: 'V87654321',
    },
  })
  expect(res.status(), await res.text()).toBe(201)                      // la compra NUNCA se rechaza
  const { order_id } = await res.json() as { order_id: number }
  expect(sql(`SELECT send_to_kds FROM orders WHERE id=${order_id}`)).toBe('0')

  await sesionAdmin(page)
  const lista = await page.request.get('/api/orders?status=received&limit=50')
  const { orders } = await lista.json() as { orders: Array<{ id: number; kds_aviso: string | null }> }
  expect(orders.find(o => o.id === order_id)?.kds_aviso).toContain('Requiere preparación')

  await page.goto('/pedidos')
  const aviso = page.getByTestId('kds-aviso-badge').first()
  await expect(aviso).toBeVisible()
  await expect(aviso).toContainText('No enviado a cocina:')
  await expect(aviso).toContainText('Requiere preparación')
})

test('negativo: con la categoría marcada pero sin derecho al KDS el motivo es el plan, y la compra se acepta', async ({ page }) => {
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${bid}`)
  sql(`UPDATE businesses SET catalog_plan='negocio_activo', modules_enabled='pos' WHERE id=${bid}`)
  const res = await page.request.post(`/api/catalog/${SLUG}/order`, {
    data: {
      items: [{ product_id: productoId(PLATO_A.nombre), qty: 1 }],
      customer_name: 'Ana Lopez', customer_phone: `0414${aleatorio()}`, customer_reference: 'Para llevar', payment_method: 'Pago móvil', customer_cedula: 'V11223344',
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  const { order_id } = await res.json() as { order_id: number }
  expect(sql(`SELECT send_to_kds FROM orders WHERE id=${order_id}`)).toBe('0')
  await sesionAdmin(page)
  const det = await page.request.get(`/api/orders/${order_id}`)
  const { order } = await det.json() as { order: { kds_aviso: string | null } }
  expect(order.kds_aviso).toContain('cocina en pantalla (KDS)')
})
