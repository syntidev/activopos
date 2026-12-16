import { test, expect, type Page, type APIResponse } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { PLATOS, limpiarCarta, sembrarCarta, tasaBcv, redondeo } from './carta-helpers'

/**
 * Carta → pedido → validación humana → cocina → panel → cobro (negocio ZZ propio zz-carta-kds, plantilla carta, plan Operación con KDS).
 * Regla de Carlos (2026-12-14): un pedido web NUNCA va a cocina solo por haber entrado; va tras pago confirmado o crédito autorizado.
 *  - nace en Pedidos (received, send_to_kds=0, sin platos en estaciones) y el panel dice "Pendiente de validación (pago o crédito)";
 *  - "Enviar a cocina" no procede sin pago ni crédito; con uno de los dos el pedido aparece en cocina en < 5 s;
 *  - todos los platos listos → el pedido pasa a ready en Pedidos; cancelar tacha los platos en cocina y libera la reserva;
 *  - reservar ≠ descontar: la reserva existe al pedir, la venta (descuento) solo al cobrar.
 * Nada de esto toca 33, 55 ni 87.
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
const PLATO_B = SIMPLES.find(p => p.categoria !== PLATO_A.categoria)! // otra categoría: así uno puede prepararse y el otro nacer listo
const MOTIVO_PENDIENTE = 'Pendiente de validación (pago o crédito)'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let bid = 0
let adminId = 0
let pagoMovilId = 0
let medioId = 0
const q = (s: string): string => s.replace(/'/g, "''")
const productoId = (nombre: string): number => Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${q(nombre)}'`))
const aleatorio = (): string => String(Math.floor(1e6 + Math.random() * 9e6))
const ip = (): string => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(1 + Math.random() * 250)}` // cada pedido de prueba con su IP: el tope por IP es de producción

function limpiar(): void {
  const id = sql(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`)
  if (!id) return
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${id}`)
  sql(`DELETE sp FROM sale_payments sp JOIN sales s ON s.id=sp.sale_id WHERE s.business_id=${id}`)
  // Devoluciones (caso 6 cancela un cobrado tras devolverlo): antes que las ventas y sus líneas.
  sql(`DELETE ri FROM return_items ri JOIN returns r ON r.id=ri.return_id WHERE r.business_id=${id}`)
  sql(`DELETE FROM returns WHERE business_id=${id}`)
  sql(`DELETE si FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${id}`)
  sql(`DELETE FROM sales WHERE business_id=${id}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${id}`)
  sql(`DELETE FROM catalog_events WHERE business_id=${id}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${id}`)
  sql(`DELETE FROM orders WHERE business_id=${id}`)
  sql(`DELETE us FROM user_stations us JOIN prep_stations ps ON ps.id=us.station_id WHERE ps.business_id=${id}`)
  sql(`UPDATE categories SET station_id=NULL WHERE business_id=${id}`)
  sql(`UPDATE products SET station_id=NULL WHERE business_id=${id}`)
  sql(`DELETE FROM prep_stations WHERE business_id=${id}`)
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

/** Pedido del cliente por la API pública (mismo endpoint que usa la carta). Devuelve id y número. */
async function pedir(page: Page, lineas: Array<{ product_id: number; qty: number; options?: number[] }>): Promise<{ id: number; numero: string }> {
  const res = await page.request.post(`/api/catalog/${SLUG}/order`, {
    headers: { 'x-real-ip': ip() },
    data: { items: lineas, customer_name: 'Pedro Gomez', customer_phone: `0414${aleatorio()}`, customer_reference: 'Para llevar', payment_method: 'Pago móvil', customer_cedula: `V${aleatorio()}` },
  })
  expect(res.status(), await res.text()).toBe(201)
  const { order_id, ticket_number } = await res.json() as { order_id: number; ticket_number: string }
  return { id: order_id, numero: ticket_number }
}

const reservas = (productoNombre: string, numero: string): number =>
  Number(sql(`SELECT COUNT(*) FROM inventory_entries WHERE business_id=${bid} AND product_id=${productoId(productoNombre)} AND entry_type='reservation' AND notes LIKE '%${numero}'`))
const estado = (id: number): string => sql(`SELECT status FROM orders WHERE id=${id}`)

test.beforeAll(() => {
  limpiar()
  bid = sembrarCarta({ slug: SLUG })
  adminId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' LIMIT 1`))
  pagoMovilId = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Pago móvil'`))
  // Plan Operación + módulo KDS (derecho Y preferencia). Se empieza sin Restaurante: la cocina usa la pantalla de siempre (/kds).
  sql(`UPDATE businesses SET catalog_plan='operacion', subscription_active=1, subscription_expires_at=NULL, modules_enabled=CONCAT(COALESCE(NULLIF(modules_enabled,''),'pos'),',kds'), restaurante_enabled=0 WHERE id=${bid}`)
  sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${bid}`)
  // Opción del plato B: grupo obligatorio con un extra de $2.
  const b = productoId(PLATO_B.nombre)
  sql(`INSERT INTO product_option_groups (product_id, name, required, multiple, sort_order, is_active) VALUES (${b}, 'Término', 1, 0, 0, 1)`)
  const g = Number(sql(`SELECT id FROM product_option_groups WHERE product_id=${b} AND name='Término'`))
  sql(`INSERT INTO product_options (group_id, name, price_extra_usd, sort_order, is_active) VALUES (${g}, 'Medio', 0, 0, 1), (${g}, '${OPCION}', ${EXTRA}, 1, 1)`)
  medioId = Number(sql(`SELECT id FROM product_options WHERE group_id=${g} AND name='Medio'`))
})
test.afterAll(() => { limpiar() })

let numero = ''
let pedidoId = 0

test('1 · cliente (390 px): el pedido nace en Pedidos, NO va a cocina, y el panel dice "Pendiente de validación"', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, extraHTTPHeaders: { 'x-real-ip': ip() } })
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
  await page.getByTestId('carta-enviar').click()
  await expect(page.getByTestId('carta-confirmacion')).toBeVisible()
  numero = (await page.getByTestId('carta-numero-pedido').innerText()).trim()
  await ctx.close()

  const fila = sql(`SELECT id, origin, status, send_to_kds, total_usd, total_bs, rate_used FROM orders WHERE business_id=${bid} AND order_number='${numero}'`).split('\t')
  pedidoId = Number(fila[0])
  expect(fila[1]).toBe('catalog')
  expect(fila[2]).toBe('received')
  expect(fila[3]).toBe('0')                                               // NO va a cocina solo por haber entrado
  expect(Number(sql(`SELECT COUNT(*) FROM order_items WHERE order_id=${pedidoId} AND kds_status IS NOT NULL`))).toBe(0)
  const total = PLATO_A.precio + PLATO_B.precio + EXTRA
  expect(Number(fila[4])).toBe(total)                                     // el extra de la opción suma al total
  expect(Math.abs(Number(fila[5]) - redondeo(total * Number(fila[6])))).toBeLessThanOrEqual(0.01) // y el Bs sale de la tasa del pedido
  expect(Math.abs(Number(fila[6]) - tasaBcv())).toBeLessThanOrEqual(0.5)
  const linea = sql(`SELECT price_per_unit_usd, JSON_UNQUOTE(JSON_EXTRACT(modifiers,'$[0].option')), note FROM order_items WHERE order_id=${pedidoId} AND product_name='${q(PLATO_B.nombre)}'`).split('\t')
  expect(Number(linea[0])).toBe(PLATO_B.precio + EXTRA)
  expect(linea[1]).toBe(OPCION)
  expect(linea[2]).toBe(NOTA)

  // Panel: aviso con el motivo nuevo y el botón "Enviar a cocina" deshabilitado.
  const admin = await browser.newContext({ baseURL: BASE })
  const panel = await admin.newPage()
  await sesionAdmin(panel)
  await panel.goto('/pedidos')
  const tarjeta = panel.locator('[data-testid="kds-aviso-badge"]').first()
  await expect(tarjeta).toContainText(`No enviado a cocina: ${MOTIVO_PENDIENTE}`)
  await expect(panel.getByTestId('enviar-cocina').first()).toBeDisabled()
  // La cocina (pantalla de siempre) no lo ve, ni pasados varios sondeos.
  await panel.goto('/kds')
  await panel.waitForTimeout(4_500)
  await expect(panel.getByRole('article').filter({ hasText: numero })).toHaveCount(0)
  // Y el servidor tampoco lo envía sin validación.
  const intento = await panel.request.post(`/api/orders/${pedidoId}/enviar-cocina`)
  expect(intento.status()).toBe(422)
  expect((await intento.json() as { code: string }).code).toBe('VALIDATION_REQUIRED')
  await admin.close()
})

test('2 · reservar ≠ descontar: hay reserva al pedir; cobrar la convierte en venta y habilita "Enviar a cocina"', async ({ page }) => {
  const a = productoId(PLATO_A.nombre)
  const cuenta = (tipo: string): number => Number(sql(`SELECT COUNT(*) FROM inventory_entries WHERE business_id=${bid} AND product_id=${a} AND entry_type='${tipo}' AND notes LIKE '%${numero}%'`))
  expect(cuenta('reservation')).toBe(1)
  expect(Number(sql(`SELECT COUNT(*) FROM inventory_entries WHERE business_id=${bid} AND product_id=${a} AND entry_type='sale'`))).toBe(0)
  await sesionAdmin(page)
  const res = await page.request.post(`/api/orders/${pedidoId}/cobrar`, { data: { payment_method_id: pagoMovilId } })
  expect(res.status(), await res.text()).toBe(200)
  expect(cuenta('reservation')).toBe(0)
  expect(Number(sql(`SELECT COUNT(*) FROM inventory_entries WHERE business_id=${bid} AND product_id=${a} AND entry_type='sale'`))).toBe(1)
  expect(Number(sql(`SELECT SUM(quantity) FROM inventory_entries WHERE business_id=${bid} AND product_id=${a}`))).toBe(999 - 1)
  const lista = await page.request.get('/api/orders?status=received&limit=50')
  const { orders } = await lista.json() as { orders: Array<{ id: number; kds_aviso: string | null; pago_estado: string }> }
  const o = orders.find(x => x.id === pedidoId)
  expect(o?.pago_estado).toBe('cobrado')
  expect(o?.kds_aviso).toContain('falta enviarlo a cocina')               // validado, todavía no enviado: nada automático
  await page.goto('/pedidos')
  await expect(page.getByTestId('enviar-cocina').first()).toBeEnabled()
})

test('3 · pago confirmado + "Enviar a cocina" → aparece en la pantalla de cocina en < 5 s con opción y nota; cocina lo lleva a listo', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE })
  const cocina = await ctx.newPage()
  await sesionAdmin(cocina)
  await cocina.goto('/kds')
  await expect(cocina.getByRole('heading', { name: /cocina|kds/i }).first()).toBeVisible()
  const panel = await ctx.newPage()
  await panel.goto('/pedidos')
  await panel.getByTestId('enviar-cocina').first().click()
  const inicio = Date.now()
  const tarjeta = cocina.getByRole('article').filter({ hasText: numero })
  await expect(tarjeta).toBeVisible({ timeout: 5_000 })
  expect(Date.now() - inicio).toBeLessThan(5_000)
  await expect(tarjeta.getByTestId('kds-opcion')).toContainText(`Término: ${OPCION}`)
  await expect(tarjeta.getByTestId('kds-nota-plato')).toContainText(NOTA)
  await expect(tarjeta).toContainText(PLATO_A.nombre)
  // Quién y cuándo quedan en la bitácora.
  expect(sql(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${bid} AND action='order_sent_to_kitchen' AND model_id=${pedidoId} AND user_id=${adminId}`)).toBe('1')

  await tarjeta.getByRole('button', { name: new RegExp(`Preparando — pedido ${numero}`) }).click()
  await expect(tarjeta.getByRole('button', { name: new RegExp(`Marcar listo — pedido ${numero}`) })).toBeVisible()
  await tarjeta.getByRole('button', { name: new RegExp(`Marcar listo — pedido ${numero}`) }).click()
  await expect.poll(() => estado(pedidoId), { timeout: 10_000 }).toBe('ready')
  await panel.reload()
  await expect(panel.getByText(numero).first()).toBeVisible()
  await expect(panel.getByTestId('kds-aviso-badge')).toHaveCount(0)
  // Ya enviado (y en otra etapa): un segundo envío no procede.
  expect((await panel.request.post(`/api/orders/${pedidoId}/enviar-cocina`)).status()).toBe(422)
  await ctx.close()
})

test('4 · crédito autorizado (quién y cuándo en la bitácora) → también va a cocina en < 5 s', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE })
  const cocina = await ctx.newPage()
  await sesionAdmin(cocina)
  const p = await pedir(cocina, [{ product_id: productoId(PLATO_A.nombre), qty: 1 }])
  const clienteId = Number(sql(`SELECT client_id FROM orders WHERE id=${p.id}`))
  sql(`UPDATE clients SET credit_authorized=1, credit_limit_usd=500 WHERE id=${clienteId} AND business_id=${bid}`)
  await cocina.goto('/kds')
  await expect(cocina.getByRole('heading', { name: /cocina|kds/i }).first()).toBeVisible()
  await panelAntes(cocina, p.id)
  const cerrar = await cocina.request.post(`/api/orders/${p.id}/cerrar-credito`, { data: { confirmed_client_id: clienteId, credit_days: 7 } })
  expect(cerrar.status(), await cerrar.text()).toBe(200)
  expect(sql(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${bid} AND action='order_credit_closed' AND model_id=${p.id} AND user_id=${adminId}`)).toBe('1')
  const envio = await cocina.request.post(`/api/orders/${p.id}/enviar-cocina`)
  expect(envio.status(), await envio.text()).toBe(200)
  const inicio = Date.now()
  const tarjeta = cocina.getByRole('article').filter({ hasText: p.numero })
  await expect(tarjeta).toBeVisible({ timeout: 5_000 })
  expect(Date.now() - inicio).toBeLessThan(5_000)
  expect(sql(`SELECT reason FROM activity_logs WHERE business_id=${bid} AND action='order_sent_to_kitchen' AND model_id=${p.id}`)).toBe('Crédito autorizado')
  await ctx.close()
})

/** Antes de validar: el pedido no está en cocina (ni en la pantalla de siempre). */
async function panelAntes(page: Page, id: number): Promise<void> {
  expect(sql(`SELECT send_to_kds FROM orders WHERE id=${id}`)).toBe('0')
  const r = await page.request.post(`/api/orders/${id}/enviar-cocina`)
  expect(r.status()).toBe(422)
}

test('5 · cancelar (por /cancelar y por PATCH) libera la reserva', async ({ page }) => {
  await sesionAdmin(page)
  const a = await pedir(page, [{ product_id: productoId(PLATO_A.nombre), qty: 1 }])
  expect(reservas(PLATO_A.nombre, a.numero)).toBe(1)
  expect((await page.request.post(`/api/orders/${a.id}/cancelar`)).status()).toBe(200)
  expect(estado(a.id)).toBe('cancelled')
  expect(reservas(PLATO_A.nombre, a.numero)).toBe(0)

  const b = await pedir(page, [{ product_id: productoId(PLATO_A.nombre), qty: 1 }])
  expect(reservas(PLATO_A.nombre, b.numero)).toBe(1)
  expect((await page.request.patch(`/api/orders/${b.id}`, { data: { status: 'cancelled' } })).status()).toBe(200)
  expect(reservas(PLATO_A.nombre, b.numero)).toBe(0)
})

test('6 · con Restaurante: no está en estaciones antes de validar; tras el pago sus platos nacen en estaciones (los que no se preparan, listos); todos listos → ready; cancelar los tacha', async ({ page }) => {
  // Restaurante encendido, una estación por defecto; el plato B no se prepara (nace listo).
  sql(`UPDATE businesses SET restaurante_enabled=1 WHERE id=${bid}`)
  sql(`INSERT INTO prep_stations (business_id, name, is_default, active, sort_order, warn_min, critical_min) VALUES (${bid}, 'Cocina', 1, 1, 0, 10, 20)`)
  const catB = Number(sql(`SELECT category_id FROM products WHERE id=${productoId(PLATO_B.nombre)}`))
  const catA = Number(sql(`SELECT category_id FROM products WHERE id=${productoId(PLATO_A.nombre)}`))
  expect(catA).not.toBe(catB)
  sql(`UPDATE categories SET requires_preparation=0 WHERE id=${catB}`)
  await sesionAdmin(page)
  const tablero = async (): Promise<Array<{ order_number: string; items: Array<{ id: number; product_name: string; status: string }> }>> =>
    ((await (await page.request.get('/api/restaurante/kds?station=todas')).json()) as { tickets: Array<{ order_number: string; items: Array<{ id: number; product_name: string; status: string }> }> }).tickets

  const p = await pedir(page, [{ product_id: productoId(PLATO_A.nombre), qty: 1 }, { product_id: productoId(PLATO_B.nombre), qty: 1, options: [medioId] }])
  expect((await tablero()).filter(t => t.order_number === p.numero)).toHaveLength(0)         // no está en estaciones antes de validar
  expect((await page.request.post(`/api/orders/${p.id}/enviar-cocina`)).status()).toBe(422)  // ni se puede enviar sin pago/crédito

  expect((await page.request.post(`/api/orders/${p.id}/cobrar`, { data: { payment_method_id: pagoMovilId } })).status()).toBe(200)
  const envio = await page.request.post(`/api/orders/${p.id}/enviar-cocina`)
  expect(envio.status(), await envio.text()).toBe(200)
  const inicio = Date.now()
  await expect.poll(async () => (await tablero()).filter(t => t.order_number === p.numero).length, { timeout: 5_000 }).toBe(1)
  expect(Date.now() - inicio).toBeLessThan(5_000)
  const ticket = (await tablero()).find(t => t.order_number === p.numero)!
  expect(ticket.items.map(i => i.product_name)).toEqual([PLATO_A.nombre])                      // solo lo que se prepara va a la estación
  expect(sql(`SELECT kds_status FROM order_items WHERE order_id=${p.id} AND product_name='${q(PLATO_B.nombre)}'`)).toBe('ready') // el otro nació listo
  expect(estado(p.id)).toBe('received')

  const item = ticket.items[0].id
  expect((await page.request.patch(`/api/restaurante/kds/items/${item}`, { data: { action: 'iniciar' } })).status()).toBe(200)
  expect(estado(p.id)).toBe('preparing')
  expect((await page.request.patch(`/api/restaurante/kds/items/${item}`, { data: { action: 'listo' } })).status()).toBe(200)
  expect(estado(p.id)).toBe('ready')                                                           // todos los platos listos → pedido listo

  // Cancelar: los platos salen de la estación tachados (aviso visible a cocina) y la reserva se libera.
  const c = await pedir(page, [{ product_id: productoId(PLATO_A.nombre), qty: 1 }])
  expect((await page.request.post(`/api/orders/${c.id}/cobrar`, { data: { payment_method_id: pagoMovilId } })).status()).toBe(200)
  expect((await page.request.post(`/api/orders/${c.id}/enviar-cocina`)).status()).toBe(200)
  expect((await tablero()).find(t => t.order_number === c.numero)?.items[0].status).toBe('sent')
  // Cobrado: no se cancela hasta devolver la venta (Lote pulido POS, punto 1, 2026-12-15).
  const bloqueado = await page.request.post(`/api/orders/${c.id}/cancelar`)
  expect(bloqueado.status()).toBe(409)
  expect((await bloqueado.json() as { error: string }).error).toBe('Tiene pagos registrados: haz la devolución primero')
  const saleId = Number(sql(`SELECT sale_id FROM orders WHERE id=${c.id}`))
  const devolucion = await page.request.post('/api/returns', { data: {
    sale_id: saleId, reason: 'Cliente cancela el pedido', refund_payment_method_id: pagoMovilId,
    items: [{ product_id: productoId(PLATO_A.nombre), qty: 1 }],
  } })
  expect(devolucion.status(), await devolucion.text()).toBe(201)
  expect(sql(`SELECT status FROM sales WHERE id=${saleId}`)).toBe('returned')
  expect((await page.request.post(`/api/orders/${c.id}/cancelar`)).status()).toBe(200)
  const tras = (await tablero()).find(t => t.order_number === c.numero)
  expect(tras?.items[0].status).toBe('void')
  expect(sql(`SELECT void_reason FROM order_items WHERE order_id=${c.id}`)).toBe('Pedido cancelado en el panel')
})
