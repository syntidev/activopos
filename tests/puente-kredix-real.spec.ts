/**
 * Puente Kredix ↔ ActivoPOS de PUNTA A PUNTA contra un Kredix REAL (syntidev/kredix, `php artisan serve`), no el simulado.
 * Se SALTA si no se indica dónde está ese Kredix. Tenant «ZZ Kredix Pruebas» (el mismo de puente-kredix.spec.ts); nunca 33, 55 ni 87.
 *
 * Preparación (solo pruebas, ningún secreto de producción):
 *   Kredix:    .env con DB de prueba, ACTIVOPOS_HMAC_SECRET=<S>, ACTIVOPOS_BUSINESS_IDS=<id del tenant ZZ>; php artisan migrate; php artisan serve --port=4556
 *   ActivoPOS: KREDIX_BASE_URL=http://127.0.0.1:4556 KREDIX_HMAC_SECRET=<S> KREDIX_CRON_SECRET=<C> npx next dev -p 3001
 * Correr:
 *   KREDIX_REAL_DB=kredix_cloud_tmp KREDIX_TEST_CRON=<C> TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 \
 *     npx playwright test tests/puente-kredix-real.spec.ts
 * Lee la base de Kredix con `mysql -uroot -h127.0.0.1 <KREDIX_REAL_DB>` solo para VERIFICAR (y deja una regla de plazo de prueba).
 */
import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test'
import { SignJWT } from 'jose'
import { execFileSync } from 'child_process'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'

const KDB = process.env.KREDIX_REAL_DB ?? ''
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const CRON = process.env.KREDIX_TEST_CRON ?? 'cron-de-prueba-kredix-0123456789'
const SLUG = 'zzkredix-pruebas'

test.skip(!KDB, 'Sin Kredix real (KREDIX_REAL_DB): se prueba contra el simulado en puente-kredix.spec.ts')
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const k = (q: string): string => execFileSync('mysql', ['-uroot', '-h127.0.0.1', '-N', '-B', KDB, '-e', q], { encoding: 'utf8' }).trim()
const r2 = (x: number): number => Math.round(x * 100) / 100
let bid = 0, adminId = 0, efectivoId = 0, zelleId = 0, kredixPmId = 0, garminId = 0, biciId = 0, rate = 0, localId = 0, kredixId = 0
let abriCaja = false
const sufijo = String(Date.now() % 1_000_000)

async function api(): Promise<APIRequestContext> {
  if (!bid || [33, 55, 87].includes(bid) || !one(`SELECT name FROM businesses WHERE id=${bid}`).startsWith('ZZ ')) throw new Error('Tenant no es de pruebas')
  const t = await new SignJWT({ userId: adminId, businessId: bid, role: 'admin', name: 'ZZ Kredix Admin' }).setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${t}` } })
}
const pago = (pmId: number, usd: number, reference?: string) => ({ payment_method_id: pmId, amount_usd: r2(usd), amount_bs: r2(r2(usd) * rate), ...(reference ? { reference } : {}) })
async function saldoKredix(a: APIRequestContext): Promise<number> {
  return (await (await a.get(`/api/integraciones/kredix/clientes/${kredixId}`)).json() as { cliente: { saldo_usd: number } }).cliente.saldo_usd
}
async function cron(): Promise<void> {
  const c = await pwRequest.newContext({ baseURL: BASE })
  await c.post('/api/integraciones/kredix/reintentar', { headers: { Authorization: `Bearer ${CRON}` } })
  await c.dispose()
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  bid = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  expect(bid, 'corre primero puente-kredix.spec.ts para crear el tenant ZZ').toBeGreaterThan(0)
  expect(one(`SELECT kredix_enabled FROM businesses WHERE id=${bid}`)).toBe('1')
  adminId = Number(one(`SELECT id FROM users WHERE email='zzkredix-admin@example.test'`))
  efectivoId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Efectivo USD'`))
  zelleId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Zelle'`))
  kredixPmId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} AND is_kredix=1`))
  // Regla de plazo de PRUEBA en el Kredix de prueba: hasta 500 → 1-3 meses; más de 500 → 2-6 meses con inicial obligatoria.
  k(`DELETE FROM reglas_plazo; INSERT INTO reglas_plazo (monto_min, monto_max, plazo_min_meses, plazo_max_meses, requiere_abono, created_at, updated_at)
     VALUES (0, 500, 1, 3, 0, NOW(), NOW()), (500.01, 99999, 2, 6, 1, NOW(), NOW())`)
  const a = await api()
  rate = (await (await a.get('/api/rates/bcv')).json() as { rate: number }).rate
  for (const [nombre, precio] of [[`ZZK Real Garmin ${sufijo}`, 449.99], [`ZZK Real Bici ${sufijo}`, 300]] as const) {
    const r = await a.post('/api/products', { data: { name: nombre, price_per_unit_usd: precio, cost_per_unit_usd: 100, stock_quantity: 50, lleva_serial: nombre.includes('Garmin') } })
    expect(r.status(), await r.text()).toBe(201)
  }
  garminId = Number(one(`SELECT id FROM products WHERE business_id=${bid} AND name='ZZK Real Garmin ${sufijo}'`))
  biciId = Number(one(`SELECT id FROM products WHERE business_id=${bid} AND name='ZZK Real Bici ${sufijo}'`))
  expect(one(`SELECT lleva_serial FROM products WHERE id=${garminId}`)).toBe('1') // el alta lo guarda en el mismo POST
  abriCaja = await openOwnCashRegister(a)
  await a.dispose()
})

test.afterAll(async () => {
  if (abriCaja) { const a = await api(); await closeOwnCashRegister(a); await a.dispose() }
})

test('firma y reglas reales: probar conecta y plazos_por_monto se entiende', async () => {
  const a = await api()
  const p = await (await a.post('/api/integraciones/kredix/probar')).json() as { conectado: boolean; reglas: { plazos_por_monto: { requiere_abono: boolean }[]; metodos_inicial: string[] } }
  expect(p.conectado).toBe(true)
  expect(p.reglas.plazos_por_monto.map(t => t.requiere_abono)).toEqual([false, true])
  expect(p.reglas.metodos_inicial).toContain('efectivo')
  await a.dispose()
})

test('cliente: crear en Kredix (201), misma cédula → ya_existia, vincular', async () => {
  const a = await api()
  const ced = `V-9${sufijo}`
  const r = await a.post('/api/integraciones/kredix/clientes', { data: { nombre: `ZZK Real Cliente ${sufijo}`, cedula: ced, telefono: `0414${sufijo.padStart(7, '0')}` } })
  expect(r.status(), await r.text()).toBe(201)
  const j = await r.json() as { kredix: { id: number }; cliente: { id: number } }
  kredixId = j.kredix.id; localId = j.cliente.id
  const otra = await a.post('/api/integraciones/kredix/clientes', { data: { nombre: 'Otro', cedula: ced.replace('-', '') } })
  expect((await otra.json() as { kredix: { id: number; ya_existia: boolean } }).kredix).toMatchObject({ id: kredixId, ya_existia: true })
  const b = await (await a.get(`/api/integraciones/kredix/clientes/buscar?q=${encodeURIComponent(`Real Cliente ${sufijo}`)}`)).json() as { clientes: { id: number }[] }
  expect(b.clientes.map(c => c.id)).toContain(kredixId)
  await a.dispose()
})

test('crédito con cargo 7 % e inicial: deuda en Kredix = parte Kredix exacta; seriales por línea (1 + 1 pendiente) y usado sin serial', async () => {
  const a = await api()
  const antes = await saldoKredix(a)
  const total = r2((449.99 * 2 + 449.99 + 300) * 1.07)
  const inicial = 157.33
  const parte = r2(total - inicial)
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 2, sale_mode: 'unit' }, { product_id: garminId, quantity: 1, sale_mode: 'unit' }, { product_id: biciId, quantity: 1, sale_mode: 'unit' }],
    status: 'paid', origin: 'pos', price_mode: 'bcv', cargo_pct: 7, client_id: localId,
    payments: [pago(efectivoId, inicial), pago(kredixPmId, parte)],
    kredix: { client_id: localId, credito: { plazo_meses: 6, frecuencia_pago: 'quincenal' }, lineas: [
      { indice: 0, product_id: garminId, lleva_serial: true, seriales: [`RSN-${sufijo}-1`, ''] },
      { indice: 1, product_id: garminId, lleva_serial: false, seriales: [] },
      { indice: 2, product_id: biciId, lleva_serial: false, seriales: [] },
    ] },
  } })
  expect(r.status(), await r.text()).toBe(201)
  const j = await r.json() as { sale: { id: number; total_usd: string | number }; kredix: { estado: string; seriales_pendientes: number } }
  expect(Number(j.sale.total_usd)).toBe(total)
  expect(j.kredix.estado).toBe('enviado')
  expect(j.kredix.seriales_pendientes).toBe(1)
  const ref = `ap:${bid}:sale:${j.sale.id}`
  // Kredix real: la referencia va en la primera línea; la compra se agrupa por compra_id. Cargos = total exacto de la venta;
  // la inicial entra como abono origen=activopos.
  const compra = k(`SELECT compra_id FROM movimientos_cuenta WHERE referencia_externa='${ref}' LIMIT 1`)
  expect(Number(k(`SELECT ROUND(SUM(monto),2) FROM movimientos_cuenta WHERE compra_id='${compra}' AND tipo='cargo'`))).toBe(total)
  expect(Number(k(`SELECT ROUND(SUM(monto),2) FROM movimientos_cuenta WHERE compra_id='${compra}' AND tipo='abono'`))).toBe(inicial)
  expect(k(`SELECT DISTINCT origen FROM movimientos_cuenta WHERE compra_id='${compra}'`)).toBe('activopos')
  expect(k(`SELECT GROUP_CONCAT(linea_externa ORDER BY id) FROM movimientos_cuenta WHERE compra_id='${compra}' AND tipo='cargo'`))
    .toBe(sql(`SELECT id FROM sale_items WHERE sale_id=${j.sale.id} ORDER BY id`).split('\n').filter(Boolean).join(','))
  expect(r2(await saldoKredix(a) - antes)).toBe(parte)
  expect(k(`SELECT s.serial FROM seriales_producto s JOIN movimientos_cuenta m ON m.id=s.movimiento_cuenta_id WHERE m.compra_id='${compra}'`)).toBe(`RSN-${sufijo}-1`)
  // Idempotencia real: reenvío forzado de la misma referencia → ya_recibida, sin otra compra.
  sql(`UPDATE kredix_envios SET estado='error', proximo_intento=NOW(3) - INTERVAL 1 MINUTE WHERE referencia_externa='${ref}'`)
  await cron()
  expect(one(`SELECT estado FROM kredix_envios WHERE referencia_externa='${ref}'`)).toBe('enviado')
  expect(k(`SELECT COUNT(*) FROM movimientos_cuenta WHERE referencia_externa='${ref}'`)).toBe('1')
  expect(k(`SELECT COUNT(*) FROM movimientos_cuenta WHERE compra_id='${compra}' AND tipo='cargo'`)).toBe('3')
  // Devolución → evento pendiente en Kredix (no mueve dinero).
  const linea = Number(one(`SELECT id FROM sale_items WHERE sale_id=${j.sale.id} AND product_id=${biciId}`))
  const dev = await a.post('/api/returns', { data: { sale_id: j.sale.id, reason: 'Prueba real', items: [{ product_id: biciId, qty: 1, sale_item_id: linea }], refund_payment_method_id: kredixPmId } })
  expect(dev.status(), await dev.text()).toBe(201)
  expect(k(`SELECT estado FROM integracion_eventos WHERE referencia_externa='${ref}' AND tipo='devolucion'`)).toBe('pendiente')
  await a.dispose()
})

test('tramo real con requiere_abono: sin inicial no cobra en ActivoPOS', async () => {
  const a = await api()
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 2, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(kredixPmId, 899.98)],
    kredix: { client_id: localId, credito: { plazo_meses: 4, frecuencia_pago: 'mensual' }, lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: ['', ''] }] },
  } })
  expect(r.status()).toBe(422)
  expect(await r.json()).toMatchObject({ code: 'kredix_inicial' })
  await a.dispose()
})

test('contado con serial y pedido del catálogo: llegan a Kredix como contado sin tocar el saldo', async () => {
  const a = await api()
  const antes = await saldoKredix(a)
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', payments: [pago(zelleId, 449.99, `R-${sufijo}`)],
    kredix: { client_id: localId, lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: [`rsn-${sufijo}-c`] }] },
  } })
  expect(r.status(), await r.text()).toBe(201)
  const id = (await r.json() as { sale: { id: number } }).sale.id
  expect(k(`SELECT DISTINCT es_contado FROM movimientos_cuenta WHERE referencia_externa='ap:${bid}:sale:${id}' AND tipo='cargo'`)).toBe('1')
  expect(k(`SELECT s.serial FROM seriales_producto s JOIN movimientos_cuenta m ON m.id=s.movimiento_cuenta_id WHERE m.referencia_externa='ap:${bid}:sale:${id}'`)).toBe(`RSN-${sufijo}-C`)

  const n = `ZZKR-${sufijo}`
  sql(`INSERT INTO orders (business_id, order_number, status, origin, total_usd, total_bs, rate_used, client_id, client_name, updated_at)
       VALUES (${bid}, '${n}', 'received', 'catalog', 449.99, ${r2(449.99 * rate)}, ${rate}, ${localId}, 'ZZK Real', NOW(3))`)
  const orderId = Number(one(`SELECT id FROM orders WHERE business_id=${bid} AND order_number='${n}'`))
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd) VALUES (${orderId}, ${garminId}, 'ZZK Real Garmin', 1, 449.99, 449.99)`)
  const p = await a.post(`/api/orders/${orderId}/cobrar`, { data: { payment_method_id: zelleId, reference: `P-${sufijo}`, kredix: { lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: [`RSN-${sufijo}-P`] }] } } })
  expect(p.status(), await p.text()).toBe(200)
  const pj = await p.json() as { sale_id: number; kredix: { estado: string } }
  expect(pj.kredix.estado).toBe('enviado')
  expect(k(`SELECT COUNT(*) FROM seriales_producto s JOIN movimientos_cuenta m ON m.id=s.movimiento_cuenta_id WHERE m.referencia_externa='ap:${bid}:sale:${pj.sale_id}'`)).toBe('1')
  expect(r2(await saldoKredix(a) - antes)).toBe(0)
  await a.dispose()
})

test('adenda v1.2: crédito con plan (4 cuotas, mora 5 %, inicial 100) → compra FINANCIADA en Kredix con cuotas = parte Kredix', async () => {
  const a = await api()
  // 2 bicis = $600 → $100 en efectivo y $500 a Crédito Kredix (tramo hasta 500: 1-3 meses) en 4 cuotas mensuales.
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 2, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: localId,
    payments: [pago(efectivoId, 100), pago(kredixPmId, 500)],
    kredix: { client_id: localId, credito: { plazo_meses: 3, frecuencia_pago: 'mensual', plan: { numero_cuotas: 4, porcentaje_mora: 5 } } },
  } })
  expect(r.status(), await r.text()).toBe(201)
  const j = await r.json() as { sale: { id: number }; kredix: { estado: string } }
  expect(j.kredix.estado).toBe('enviado')
  const ref = `ap:${bid}:sale:${j.sale.id}`
  const compra = k(`SELECT compra_id FROM movimientos_cuenta WHERE referencia_externa='${ref}' LIMIT 1`)
  const plan = k(`SELECT p.id, p.numero_cuotas, p.porcentaje_mora, p.monto_inicial, p.frecuencia_pago FROM planes_financiamiento p
                  JOIN movimientos_cuenta m ON m.id=p.movimiento_cuenta_id WHERE m.compra_id='${compra}' AND p.deleted_at IS NULL`).split('\t')
  expect(plan.slice(1).map(String)).toEqual(['4', '5.00', '100.00', 'mensual'])
  expect(k(`SELECT GROUP_CONCAT(monto_pactado ORDER BY numero) FROM cuotas WHERE plan_financiamiento_id=${plan[0]}`)).toBe('125.00,125.00,125.00,125.00')
  // La inicial entra como abono inicial DEL PLAN (Kredix la enlaza por plan_financiamiento_id, sin compra_id), origen=activopos.
  expect(k(`SELECT CONCAT(ROUND(SUM(monto),2), ':', MIN(es_inicial), ':', MIN(origen)) FROM movimientos_cuenta WHERE plan_financiamiento_id=${plan[0]} AND tipo='abono'`)).toBe('100.00:1:activopos')
  // ActivoPOS guardó la respuesta con las cuotas: recibo y ficha.
  const t = await (await a.get(`/api/sales/${j.sale.id}/ticket-data`)).json() as { ticket: { sale: { kredix_plan?: { numero_cuotas: number; cuotas: { monto_usd: number; vence: string }[] | null } } } }
  expect(t.ticket.sale.kredix_plan?.numero_cuotas).toBe(4)
  expect(t.ticket.sale.kredix_plan?.cuotas?.map(c => c.monto_usd)).toEqual([125, 125, 125, 125])
  expect(t.ticket.sale.kredix_plan?.cuotas?.map(c => c.vence))
    .toEqual(k(`SELECT GROUP_CONCAT(fecha_vencimiento ORDER BY numero) FROM cuotas WHERE plan_financiamiento_id=${plan[0]}`).split(','))
  expect(await (await a.get(`/api/sales/${j.sale.id}/ticket`)).text()).toContain('Financiado por Kredix · 4 cuotas')

  // Reparto con residuo: 1 bici ($300, tramo sin inicial) en 7 cuotas → la vista previa de ActivoPOS = las cuotas reales de Kredix.
  const r7 = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: localId,
    payments: [pago(kredixPmId, 300)],
    kredix: { client_id: localId, credito: { plazo_meses: 3, frecuencia_pago: 'quincenal', plan: { numero_cuotas: 7, porcentaje_mora: 0 } } },
  } })
  expect(r7.status(), await r7.text()).toBe(201)
  const id7 = (await r7.json() as { sale: { id: number } }).sale.id
  const c7 = k(`SELECT GROUP_CONCAT(c.monto_pactado ORDER BY c.numero) FROM cuotas c JOIN planes_financiamiento p ON p.id=c.plan_financiamiento_id
               JOIN movimientos_cuenta m ON m.id=p.movimiento_cuenta_id WHERE m.referencia_externa='ap:${bid}:sale:${id7}'`)
  expect(c7).toBe('42.85,42.85,42.85,42.85,42.85,42.85,42.90')

  // Sin plan (interruptor apagado) sigue siendo crédito simple: ningún plan nuevo en Kredix.
  const s = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: localId,
    payments: [pago(kredixPmId, 300)], kredix: { client_id: localId, credito: { plazo_meses: 3, frecuencia_pago: 'quincenal' } },
  } })
  expect(s.status(), await s.text()).toBe(201)
  const idS = (await s.json() as { sale: { id: number } }).sale.id
  expect(k(`SELECT COUNT(*) FROM planes_financiamiento p JOIN movimientos_cuenta m ON m.id=p.movimiento_cuenta_id WHERE m.referencia_externa='ap:${bid}:sale:${idS}'`)).toBe('0')
  await a.dispose()
})
