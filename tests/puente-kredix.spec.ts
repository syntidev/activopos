/**
 * Puente Kredix ↔ ActivoPOS (fase 1 + fix v1.1) contra un Kredix SIMULADO con las respuestas reales de ActivoPosController y que verifica
 * la firma (tests/helpers/kredix-simulado.ts). Seriales por LÍNEA (contrato v1.1), prorrateo exacto de la deuda, reglas plazos_por_monto,
 * Pedidos, crédito local bloqueado.
 * Tenant propio «ZZ Kredix Pruebas» (slug zzkredix-pruebas). Nunca toca 33, 55 ni 87; el 267 (ZZ D) solo se LEE para el 404 sin flag.
 *
 * El dev server debe arrancar con las MISMAS variables de prueba (valores falsos, solo para esta spec):
 *   KREDIX_BASE_URL=http://127.0.0.1:4555 KREDIX_HMAC_SECRET=<KREDIX_TEST_SECRET> KREDIX_CRON_SECRET=<KREDIX_TEST_CRON> npx next dev -p 3001
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/puente-kredix.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { deudaKredix, iniciarKredixSimulado, type KredixSimulado } from './helpers/kredix-simulado'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const SECRET = process.env.KREDIX_TEST_SECRET ?? '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0'
const CRON = process.env.KREDIX_TEST_CRON ?? 'cron-de-prueba-kredix-0123456789'
const PORT = 4555
const SLUG = 'zzkredix-pruebas'
const NAME = 'ZZ Kredix Pruebas'
const CAPTURAS = path.join(__dirname, '__capturas__', 'puente-kredix')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

let sim: KredixSimulado
let bid = 0, adminId = 0, cajeroId = 0
let efectivoId = 0, zelleId = 0, pagoMovilId = 0, kredixPmId = 0
let biciId = 0, garminId = 0, edgeId = 0, marcaGarmin = 0
let rate = 0
let abriCaja = false
let anaLocalId = 0
let ventaGarminId = 0
let ventaCreditoId = 0
const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const env = { ...process.env, DB_NAME: process.env.TEST_DB ?? 'activopos', TS_NODE_PROJECT: 'scripts/tsconfig.kredix.json' }
const r2 = (x: number): number => Math.round(x * 100) / 100

function assertTenant(): void {
  if (!bid || [33, 55, 87].includes(bid) || !one(`SELECT name FROM businesses WHERE id=${bid}`).startsWith('ZZ ')) throw new Error(`Tenant ${bid} no es de pruebas`)
}
async function token(userId: number, role: string, businessId = bid, name = 'ZZ Kredix'): Promise<string> {
  if (businessId === bid) assertTenant()
  return new SignJWT({ userId, businessId, role, name }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function api(role: 'admin' | 'cashier' = 'admin'): Promise<APIRequestContext> {
  const t = await token(role === 'admin' ? adminId : cajeroId, role, bid, role === 'admin' ? 'ZZ Kredix Admin' : 'ZZ Kredix Cajera')
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${t}` } })
}
const pago = (pmId: number, usd: number, reference?: string): { payment_method_id: number; amount_usd: number; amount_bs: number; reference?: string } =>
  ({ payment_method_id: pmId, amount_usd: r2(usd), amount_bs: r2(r2(usd) * rate), ...(reference ? { reference } : {}) })
async function efectivoEsperado(a: APIRequestContext): Promise<number> {
  const s = await (await a.get('/api/cash/status')).json() as { turnoStats: { efectivoEsperado: number } }
  return s.turnoStats.efectivoEsperado
}
const stock = (productId: number): number => Number(one(`SELECT COALESCE(SUM(quantity - waste),0) FROM inventory_entries WHERE product_id=${productId} AND business_id=${bid}`))
const envio = (ref: string): { estado: string; intentos: number } => {
  const [estado, intentos] = one(`SELECT estado, intentos FROM kredix_envios WHERE referencia_externa='${ref}'`).split('\t')
  return { estado, intentos: Number(intentos) }
}

function purgar(): void {
  assertTenant()
  const ventas = sql(`SELECT id FROM sales WHERE business_id=${bid}`).split('\n').filter(Boolean)
  if (ventas.length > 0) {
    const ids = ventas.join(',')
    sql(`DELETE FROM kredix_envios WHERE sale_id IN (${ids})`)
    sql(`DELETE ri FROM return_items ri JOIN returns r ON r.id=ri.return_id WHERE r.sale_id IN (${ids})`)
    sql(`DELETE FROM returns WHERE sale_id IN (${ids})`)
    sql(`DELETE FROM sale_payments WHERE sale_id IN (${ids})`)
    sql(`DELETE FROM sale_items WHERE sale_id IN (${ids})`)
    sql(`DELETE FROM sales WHERE business_id=${bid}`)
  }
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${bid}`)
  sql(`DELETE FROM orders WHERE business_id=${bid}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${bid}`)
  sql(`DELETE FROM notifications WHERE business_id=${bid}`)
  sql(`DELETE FROM cash_movements WHERE cash_register_id IN (SELECT id FROM cash_registers WHERE business_id=${bid})`)
  sql(`DELETE FROM cash_registers WHERE business_id=${bid}`)
  sql(`DELETE FROM inventory_entries WHERE business_id=${bid}`)
  sql(`DELETE FROM products WHERE business_id=${bid}`)
  sql(`DELETE FROM brands WHERE business_id=${bid}`)
  sql(`DELETE FROM clients WHERE business_id=${bid}`)
}

test.beforeAll(async () => {
  test.setTimeout(180_000) // primer arranque del dev server: compila rutas y corre los scripts con ts-node
  fs.mkdirSync(CAPTURAS, { recursive: true })
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT '${NAME}', 'zzkredix@example.test', '${SLUG}', 0, '${NAME}', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${SLUG}')`)
  bid = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  assertTenant()
  // El simulado acepta SOLO este negocio (como ACTIVOPOS_BUSINESS_IDS en Kredix).
  sim = await iniciarKredixSimulado({ port: PORT, secret: SECRET, businessIds: [bid] })
  for (const [email, nombre, rol] of [['zzkredix-admin@example.test', 'ZZ Kredix Admin', 'admin'], ['zzkredix-cajera@example.test', 'ZZ Kredix Cajera', 'cashier']]) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at) SELECT ${bid}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  }
  adminId = Number(one(`SELECT id FROM users WHERE email='zzkredix-admin@example.test'`))
  cajeroId = Number(one(`SELECT id FROM users WHERE email='zzkredix-cajera@example.test'`))
  sql(`UPDATE users SET is_active=1 WHERE business_id=${bid}`)
  sql(`INSERT INTO payment_methods (business_id, name, type, currency, is_active, is_financing, sort_order)
       SELECT ${bid}, v.n, v.t, v.c, 1, 0, v.o FROM (SELECT 'Efectivo USD' n, 'cash' t, 'USD' c, 1 o UNION ALL SELECT 'Zelle','zelle','USD',2 UNION ALL SELECT 'Pago Móvil','transfer','VES',3) v
       WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id=${bid})`)
  efectivoId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Efectivo USD'`))
  zelleId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Zelle'`))
  pagoMovilId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} AND name='Pago Móvil'`))
  purgar()
  sql(`UPDATE businesses SET kredix_enabled=0, active=1, subscription_active=1, settings='{}' WHERE id=${bid}`)

  // Activación con el script real (dry-run primero: no cambia nada).
  const ts = ['ts-node', '-r', 'tsconfig-paths/register', 'scripts/activar-kredix.ts', `--business=${bid}`]
  const dry = execFileSync('npx', ts, { encoding: 'utf8', env })
  expect(dry).toContain('[dry-run]')
  expect(one(`SELECT kredix_enabled FROM businesses WHERE id=${bid}`)).toBe('0')
  execFileSync('npx', [...ts, '--ejecutar'], { encoding: 'utf8', env })
  expect(one(`SELECT kredix_enabled FROM businesses WHERE id=${bid}`)).toBe('1')
  kredixPmId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} AND is_kredix=1`))
  expect(kredixPmId).toBeGreaterThan(0)
  expect(one(`SELECT type FROM payment_methods WHERE id=${kredixPmId}`)).toBe('other')

  const a = await api()
  rate = (await (await a.get('/api/rates/bcv')).json() as { rate: number }).rate
  sql(`INSERT INTO brands (business_id, name, search_term) VALUES (${bid}, 'Garmin', 'garmin')`)
  marcaGarmin = Number(one(`SELECT id FROM brands WHERE business_id=${bid} AND name='Garmin'`))
  for (const [nombre, precio] of [['ZZK Bicicleta Urbana', 300], ['ZZK Garmin Forerunner 265', 449], ['ZZK Edge 1050', 599]] as const) {
    const r = await a.post('/api/products', { data: { name: nombre, price_per_unit_usd: precio, cost_per_unit_usd: precio / 2, stock_quantity: 50, ...(nombre.includes('Garmin') ? { brand_id: marcaGarmin } : {}) } })
    expect(r.status(), await r.text()).toBe(201)
  }
  biciId = Number(one(`SELECT id FROM products WHERE business_id=${bid} AND name='ZZK Bicicleta Urbana'`))
  garminId = Number(one(`SELECT id FROM products WHERE business_id=${bid} AND name='ZZK Garmin Forerunner 265'`))
  edgeId = Number(one(`SELECT id FROM products WHERE business_id=${bid} AND name='ZZK Edge 1050'`))
  sql(`UPDATE products SET brand_id=${marcaGarmin} WHERE id=${garminId}`)
  abriCaja = await openOwnCashRegister(a)
  await a.dispose()

  sim.clientes.push(
    { id: 500, nombre: 'Ana Pérez', cedula: 'V-12345678', telefono: '04141234567', saldo_usd: 120, en_mora: true, dias_sin_pagar: 21, creditos_activos: 1, ficha_completa: true },
    { id: 501, nombre: 'Luis Gómez', cedula: 'V-7654321', telefono: '04245550000', saldo_usd: 0, en_mora: false, dias_sin_pagar: null, creditos_activos: 0, ficha_completa: false },
  )
})

test.afterAll(async () => {
  if (abriCaja) { const a = await api(); await closeOwnCashRegister(a); await a.dispose() }
  purgar()
  await sim.cerrar()
})

test('acción masiva: marcar Garmin «lleva serial» por marca', async () => {
  const a = await api()
  const m = await (await a.get('/api/integraciones/kredix/productos-serial')).json() as { marcas: { id: number; con_serial: number }[] }
  expect(m.marcas.find(x => x.id === marcaGarmin)?.con_serial).toBe(0)
  const r = await a.post('/api/integraciones/kredix/productos-serial', { data: { brand_id: marcaGarmin, lleva_serial: true } })
  expect((await r.json() as { actualizados: number }).actualizados).toBe(1)
  expect(one(`SELECT lleva_serial FROM products WHERE id=${garminId}`)).toBe('1')
  expect(one(`SELECT lleva_serial FROM products WHERE id=${biciId}`)).toBe('0')
  // Probar conexión: firma aceptada por el simulado.
  const p = await (await a.post('/api/integraciones/kredix/probar')).json() as { conectado: boolean }
  expect(p.conectado).toBe(true)
  expect(sim.firmasOk).toBeGreaterThan(0)
  expect(sim.firmasMal).toBe(0)
  await a.dispose()
})

test('(d) 409 posibles duplicados → elegir candidato; cédula existente no duplica', async () => {
  const a = await api('cashier')
  const dup = await a.post('/api/integraciones/kredix/clientes', { data: { nombre: 'Ana P', telefono: '0414-1234567' } })
  expect(dup.status()).toBe(409)
  const d = await dup.json() as { candidatos: { id: number }[] }
  expect(d.candidatos.map(c => c.id)).toContain(500)
  // Elegir el candidato: vincula y crea/actualiza el cliente local con los datos de Kredix (maestro).
  const v = await a.post('/api/integraciones/kredix/vincular', { data: { kredix_cliente_id: 500 } })
  expect(v.status()).toBe(200)
  const vin = await v.json() as { cliente: { id: number; name: string; kredix_cliente_id: number; cedula: string } }
  expect(vin.cliente.kredix_cliente_id).toBe(500)
  expect(vin.cliente.name).toBe('Ana Pérez')
  anaLocalId = vin.cliente.id
  // Misma cédula (con otro formato) → Kredix devuelve el existente (ya_existia), no crea.
  const misma = await a.post('/api/integraciones/kredix/clientes', { data: { nombre: 'Ana', cedula: '12.345.678' } })
  expect(misma.status()).toBe(200)
  expect((await misma.json() as { kredix: { id: number; ya_existia: boolean } }).kredix).toMatchObject({ id: 500, ya_existia: true })
  // «Es otra persona»: confirmar_nuevo crea aunque se parezca.
  const nuevo = await a.post('/api/integraciones/kredix/clientes', { data: { nombre: 'Ana P', telefono: '0414-1234567', confirmar_nuevo: true } })
  expect(nuevo.status()).toBe(201)
  // Búsqueda híbrida (un solo input).
  const b = await (await a.get('/api/integraciones/kredix/clientes/buscar?q=ana 1234')).json() as { clientes: { id: number; client_id_local: number | null }[] }
  expect(b.clientes.find(c => c.id === 500)?.client_id_local).toBe(anaLocalId)
  await a.dispose()
})

test('(a) Crédito Kredix con inicial mixta → venta paid, efectivo solo sube la inicial, envío firmado y enviado', async () => {
  const a = await api()
  const antes = await efectivoEsperado(a)
  const total = 300 + 449
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }, { product_id: garminId, quantity: 1, sale_mode: 'unit' }],
    status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: anaLocalId,
    payments: [pago(efectivoId, 100), pago(kredixPmId, total - 100)],
    kredix: { client_id: anaLocalId, credito: { plazo_meses: 4, frecuencia_pago: 'quincenal' }, lineas: [{ indice: 1, product_id: garminId, lleva_serial: true, seriales: ['SN-ZZK-0001'] }] },
  } })
  expect(r.status(), await r.text()).toBe(201)
  const j = await r.json() as { sale: { id: number; status: string }; kredix: { estado: string } }
  ventaCreditoId = j.sale.id
  expect(j.sale.status).toBe('paid')
  expect(j.kredix.estado).toBe('enviado')
  const ref = `ap:${bid}:sale:${ventaCreditoId}`
  expect(envio(ref).estado).toBe('enviado')
  const recibida = sim.ventas.get(ref)!
  expect(recibida.body).toMatchObject({ tipo: 'credito', cliente_id: 500, plazo_meses: 4, frecuencia_pago: 'quincenal', inicial: { monto_usd: 100, metodo: 'efectivo' }, tasa_cambio: rate })
  const prods = recibida.body.productos as { lleva_serial: boolean; seriales: string[] }[]
  expect(prods.find(p => p.lleva_serial)?.seriales).toEqual(['SN-ZZK-0001'])
  // Efectivo esperado: SOLO la inicial en efectivo.
  expect(Math.abs(await efectivoEsperado(a) - antes - 100 * rate)).toBeLessThan(0.05)
  // Stock descontado y venta fuera de CxC (status paid, no credit).
  expect(stock(biciId)).toBe(49)
  expect(one(`SELECT status FROM sales WHERE id=${ventaCreditoId}`)).toBe('paid')
  expect(sim.firmasMal).toBe(0)
  // Badge de la venta.
  const env = await (await a.get(`/api/integraciones/kredix/ventas/${ventaCreditoId}`)).json() as { envios: { estado: string; url: string }[] }
  expect(env.envios[0]).toMatchObject({ estado: 'enviado' })
  await a.dispose()
})

test('(b) Garmin de contado con serial → envío contado; sin cliente no deja cobrar', async () => {
  const a = await api()
  const sinCliente = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(zelleId, 449, 'ZZK-REF-1')],
  } })
  expect(sinCliente.status()).toBe(422)
  expect((await sinCliente.json() as { code: string }).code).toBe('kredix_cliente')
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(zelleId, 449, 'ZZK-REF-2')],
    kredix: { client_id: anaLocalId, lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: ['SN-ZZK-0002'] }] },
  } })
  expect(r.status(), await r.text()).toBe(201)
  ventaGarminId = (await r.json() as { sale: { id: number } }).sale.id
  const body = sim.ventas.get(`ap:${bid}:sale:${ventaGarminId}`)!.body
  expect(body.tipo).toBe('contado')
  expect(body.inicial).toBeUndefined()
  expect((body.productos as { seriales: string[] }[])[0].seriales).toEqual(['SN-ZZK-0002'])
  // Una venta SIN productos con serial ni Crédito Kredix no se envía.
  const normal = await a.post('/api/sales', { data: { items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', payments: [pago(efectivoId, 300)] } })
  expect(normal.status()).toBe(201)
  expect(one(`SELECT COUNT(*) FROM kredix_envios WHERE sale_id=${(await normal.json() as { sale: { id: number } }).sale.id}`)).toBe('0')
  await a.dispose()
})

test('(c) Kredix caído → la venta cierra, envío en error; el cron lo pasa a enviado sin duplicar', async () => {
  const a = await api()
  // Cliente local SIN vínculo (Kredix caído en el cobro): se acepta con cédula; el envío lo crea en Kredix al reintentar.
  sql(`INSERT INTO clients (business_id, name, cedula, phone, origin, updated_at) VALUES (${bid}, 'ZZK Pedro Local', 'V-22222222', '04120000001', 'pos', NOW(3))`)
  const pedroId = Number(one(`SELECT id FROM clients WHERE business_id=${bid} AND name='ZZK Pedro Local'`))
  sim.caido = true
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(kredixPmId, 300)], kredix: { client_id: pedroId, credito: { plazo_meses: 2, frecuencia_pago: 'semanal' } },
  } })
  expect(r.status(), await r.text()).toBe(201)
  const j = await r.json() as { sale: { id: number; status: string }; kredix: { estado: string; mensaje: string } }
  expect(j.sale.status).toBe('paid')
  expect(j.kredix.estado).toBe('error')
  expect(j.kredix.mensaje).toContain('Se enviará a Kredix')
  const ref = `ap:${bid}:sale:${j.sale.id}`
  expect(envio(ref).estado).toBe('error')
  // Aviso del Escritorio.
  expect((await (await a.get('/api/integraciones/kredix/resumen')).json() as { error: number }).error).toBeGreaterThanOrEqual(1)

  sim.caido = false
  sql(`UPDATE kredix_envios SET proximo_intento=NOW(3) - INTERVAL 1 MINUTE WHERE referencia_externa='${ref}'`)
  const sinSecreto = await a.post('/api/integraciones/kredix/reintentar')
  expect(sinSecreto.status()).toBe(401)
  const cron = await pwRequest.newContext({ baseURL: BASE })
  const c = await cron.post('/api/integraciones/kredix/reintentar', { headers: { Authorization: `Bearer ${CRON}` } })
  expect(c.status(), await c.text()).toBe(200)
  expect(envio(ref).estado).toBe('enviado')
  expect(Number(one(`SELECT kredix_cliente_id FROM clients WHERE id=${pedroId}`))).toBeGreaterThan(0)
  expect(sim.ventas.get(ref)?.veces).toBe(1)
  // Reenvío forzado de la MISMA referencia: Kredix responde ya_recibida y no crea otra compra.
  sql(`UPDATE kredix_envios SET estado='error', proximo_intento=NOW(3) - INTERVAL 1 MINUTE WHERE referencia_externa='${ref}'`)
  await cron.post('/api/integraciones/kredix/reintentar', { headers: { Authorization: `Bearer ${CRON}` } })
  expect(envio(ref).estado).toBe('enviado')
  expect(sim.ventas.get(ref)?.veces).toBe(2)
  expect(Array.from(sim.ventas.keys()).filter(k => k === ref)).toHaveLength(1)
  await cron.dispose()
  await a.dispose()
})

test('(e) devolución → evento encolado y enviado, stock restituido; la parte Kredix se reembolsa sin tocar el efectivo', async () => {
  const a = await api()
  const antesStock = stock(garminId)
  const lineaGarmin = Number(one(`SELECT id FROM sale_items WHERE sale_id=${ventaGarminId}`))
  const r = await a.post('/api/returns', { data: { sale_id: ventaGarminId, reason: 'Cliente cambió de modelo', items: [{ product_id: garminId, qty: 1, sale_item_id: lineaGarmin }], refund_payment_method_id: zelleId } })
  expect(r.status(), await r.text()).toBe(201)
  const j = await r.json() as { kredix_aviso: string; return: { id: number } }
  expect(j.kredix_aviso).toContain('Kredix lo recibirá como pendiente')
  const evento = `ap:${bid}:return:${j.return.id}`
  expect(envio(evento).estado).toBe('enviado')
  expect(sim.eventos.get(evento)?.body).toMatchObject({ tipo: 'devolucion', lineas: [{ linea_ap: lineaGarmin, cantidad: 1 }] })
  expect(stock(garminId)).toBe(antesStock + 1)

  // Devolución de la bici de la venta a crédito, reembolsada con el método Crédito Kredix: el efectivo esperado no cambia.
  const efAntes = await efectivoEsperado(a)
  const lineaBici = Number(one(`SELECT id FROM sale_items WHERE sale_id=${ventaCreditoId} AND product_id=${biciId}`))
  const r2_ = await a.post('/api/returns', { data: { sale_id: ventaCreditoId, reason: 'Devolución parcial a crédito', items: [{ product_id: biciId, qty: 1, sale_item_id: lineaBici }], refund_payment_method_id: kredixPmId } })
  expect(r2_.status(), await r2_.text()).toBe(201)
  expect(Math.abs(await efectivoEsperado(a) - efAntes)).toBeLessThan(0.01)
  expect(one(`SELECT status FROM sales WHERE id=${ventaCreditoId}`)).toBe('partial_return')

  // Anulación → evento anulacion.
  const v = await a.patch(`/api/sales/${ventaGarminId}/void`, { data: { reason: 'Anulación de prueba ZZK' } })
  expect(v.status(), await v.text()).toBe(200)
  expect(sim.eventos.get(`ap:${bid}:void:${ventaGarminId}`)?.body).toMatchObject({ tipo: 'anulacion' })
  await a.dispose()
})

test('(f) cajero sin permiso no ve ni usa el método; negocio sin flag → 404', async () => {
  const c = await api('cashier')
  const pms = await (await c.get('/api/payment-methods')).json() as { methods: { id: number }[] }
  expect(pms.methods.map(m => m.id)).not.toContain(kredixPmId)
  const r = await c.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(kredixPmId, 300)], kredix: { client_id: anaLocalId, credito: { plazo_meses: 2, frecuencia_pago: 'semanal' } },
  } })
  expect(r.status()).toBe(403)
  // Endpoints de admin: el cajero no entra.
  expect((await c.get('/api/integraciones/kredix/envios')).status()).toBe(403)
  // El admin enciende el permiso en Configuración › Integraciones › Kredix y el cajero ya lo ve.
  const a = await api()
  expect((await a.patch('/api/integraciones/kredix/config', { data: { cajeros_credito: true } })).status()).toBe(200)
  const pms2 = await (await c.get('/api/payment-methods')).json() as { methods: { id: number }[] }
  expect(pms2.methods.map(m => m.id)).toContain(kredixPmId)
  expect((await a.patch('/api/integraciones/kredix/config', { data: { cajeros_credito: false } })).status()).toBe(200)
  await a.dispose()
  await c.dispose()

  // Negocio SIN flag (el 267 de pruebas, solo lectura): todos los endpoints del puente → 404.
  const zzd = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(212, 'admin', 267, 'ZZ D Admin')}` } })
  expect(one(`SELECT kredix_enabled FROM businesses WHERE id=267`)).toBe('0')
  for (const ruta of ['/api/integraciones/kredix/estado', '/api/integraciones/kredix/envios', '/api/integraciones/kredix/config', '/api/integraciones/kredix/clientes/buscar?q=ana', '/api/integraciones/kredix/resumen']) {
    expect((await zzd.get(ruta)).status(), ruta).toBe(404)
  }
  expect((await zzd.post('/api/integraciones/kredix/vincular', { data: { kredix_cliente_id: 500 } })).status()).toBe(404)
  await zzd.dispose()
})

test('(g) backfill: venta con serial nunca enviada → dry-run la lista, --ejecutar la encola como contado sin seriales', async () => {
  const a = await api()
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(efectivoId, 449)], kredix: { client_id: anaLocalId, lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: ['SN-ZZK-0099'] }] },
  } })
  const id = (await r.json() as { sale: { id: number } }).sale.id
  // Simula una venta previa al puente: sin fila en el outbox.
  sql(`DELETE FROM kredix_envios WHERE sale_id=${id}`)
  sim.ventas.delete(`ap:${bid}:sale:${id}`)
  const args = ['ts-node', '-r', 'tsconfig-paths/register', 'scripts/kredix-backfill.ts', `--business=${bid}`, '--desde=2026-01-01']
  const dry = execFileSync('npx', args, { encoding: 'utf8', env })
  expect(dry).toContain(`#${id}`)
  expect(one(`SELECT COUNT(*) FROM kredix_envios WHERE sale_id=${id}`)).toBe('0')
  execFileSync('npx', [...args, '--ejecutar'], { encoding: 'utf8', env })
  expect(one(`SELECT estado FROM kredix_envios WHERE sale_id=${id}`)).toBe('pendiente')
  const cron = await pwRequest.newContext({ baseURL: BASE })
  await cron.post('/api/integraciones/kredix/reintentar', { headers: { Authorization: `Bearer ${CRON}` } })
  await cron.dispose()
  const body = sim.ventas.get(`ap:${bid}:sale:${id}`)!.body
  expect(body.tipo).toBe('contado')
  expect((body.productos as { seriales: string[] }[])[0].seriales).toEqual([])
  expect(sim.ventas.get(`ap:${bid}:sale:${id}`)!.respuesta.seriales_pendientes).toBe(1)
  await a.dispose()
})

test('(b2) casilla POR LÍNEA: 2 Garmin nuevos + 1 usado destildado + 1 sin default tildado; cantidad no entera no cobra', async () => {
  const a = await api()
  // Cantidad 1,5 en una línea tildada → no cobra (un serial por unidad entera).
  const decimal = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1.5, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(efectivoId, 450)], kredix: { client_id: anaLocalId, lineas: [{ indice: 0, product_id: biciId, lleva_serial: true, seriales: [] }] },
  } })
  expect(decimal.status()).toBe(422)
  expect(await decimal.json()).toMatchObject({ code: 'kredix_seriales' })
  expect(one(`SELECT lleva_serial FROM products WHERE id=${biciId}`)).toBe('0')

  // Una línea que no corresponde a la venta (ticket cambiado) → 422, nunca se reparten seriales a ciegas.
  const cambiado = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(zelleId, 449, 'ZZK-B2-X')], kredix: { client_id: anaLocalId, lineas: [{ indice: 0, product_id: biciId, lleva_serial: true, seriales: [] }] },
  } })
  expect(cambiado.status()).toBe(422)
  expect(await cambiado.json()).toMatchObject({ code: 'kredix_lineas' })

  expect(one(`SELECT lleva_serial FROM products WHERE id=${edgeId}`)).toBe('0')
  const total = 449 * 2 + 449 + 599
  const r = await a.post('/api/sales', { data: {
    items: [
      { product_id: garminId, quantity: 2, sale_mode: 'unit' },   // dos nuevos: tildada (default), 2 seriales
      { product_id: garminId, quantity: 1, sale_mode: 'unit' },   // usado: destildado aunque el producto lleva serial
      { product_id: edgeId, quantity: 1, sale_mode: 'unit' },     // sin default: el cajero lo tilda y deja el serial para después
    ],
    status: 'paid', origin: 'pos', price_mode: 'bcv', payments: [pago(zelleId, total, 'ZZK-B2')],
    kredix: { client_id: anaLocalId, lineas: [
      { indice: 0, product_id: garminId, lleva_serial: true, seriales: ['sn-b2-001', 'SN-B2-002'] },
      { indice: 1, product_id: garminId, lleva_serial: false, seriales: [] },
      { indice: 2, product_id: edgeId, lleva_serial: true, seriales: [''] },
    ] },
  } })
  expect(r.status(), await r.text()).toBe(201)
  const id = (await r.json() as { sale: { id: number } }).sale.id
  const body = sim.ventas.get(`ap:${bid}:sale:${id}`)!.body
  const prods = body.productos as { linea_ap: number; cantidad: number; lleva_serial: boolean; seriales: string[] }[]
  expect(body.tipo).toBe('contado')
  expect(prods.map(p => [p.cantidad, p.lleva_serial, p.seriales])).toEqual([[2, true, ['SN-B2-001', 'SN-B2-002']], [1, false, []], [1, true, ['']]])
  const lineas = sql(`SELECT id FROM sale_items WHERE sale_id=${id} ORDER BY id`).split('\n').filter(Boolean).map(Number)
  expect(prods.map(p => p.linea_ap)).toEqual(lineas)
  expect(sim.ventas.get(`ap:${bid}:sale:${id}`)!.respuesta.seriales_pendientes).toBe(1)
  // Aprendizaje SOLO al marcar: el Edge (tildado) queda marcado; el Forerunner destildado en una línea NO se desmarca.
  expect(one(`SELECT lleva_serial FROM products WHERE id=${edgeId}`)).toBe('1')
  expect(one(`SELECT lleva_serial FROM products WHERE id=${garminId}`)).toBe('1')
  // Ticket térmico: estado del serial por línea.
  const t = await (await a.get(`/api/sales/${id}/ticket-data`)).json() as { ticket: { sale: { items: { kredix_serial?: string }[] } } }
  expect(t.ticket.sale.items.map(i => i.kredix_serial ?? null)).toEqual(['Serial registrado en Kredix', null, 'Serial pendiente en Kredix'])

  // Solo un Garmin usado destildado (default) y SIN cliente → cobra y no se envía (Kredix exige cliente_id).
  const usadoSinCliente = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', payments: [pago(efectivoId, 449)],
    kredix: { lineas: [{ indice: 0, product_id: garminId, lleva_serial: false, seriales: [] }] },
  } })
  expect(usadoSinCliente.status(), await usadoSinCliente.text()).toBe(201)
  expect(one(`SELECT COUNT(*) FROM kredix_envios WHERE sale_id=${(await usadoSinCliente.json() as { sale: { id: number } }).sale.id}`)).toBe('0')
  // El mismo usado destildado CON cliente → se registra en Kredix con lleva_serial:false.
  const usado = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', payments: [pago(efectivoId, 449)],
    kredix: { client_id: anaLocalId, lineas: [{ indice: 0, product_id: garminId, lleva_serial: false, seriales: [] }] },
  } })
  const usadoId = (await usado.json() as { sale: { id: number } }).sale.id
  expect((sim.ventas.get(`ap:${bid}:sale:${usadoId}`)!.body.productos as { lleva_serial: boolean }[])[0].lleva_serial).toBe(false)
  await a.dispose()
})

test('(h) descuento por pago en divisa y cargo % con Crédito Kredix → Σ productos = total y deuda en Kredix = parte Kredix', async () => {
  const a = await api()
  sql(`UPDATE businesses SET settings=JSON_SET(COALESCE(settings,'{}'), '$.cobro_precios', JSON_OBJECT('descuento_divisa', JSON_OBJECT('activo', true, 'pct', 10))) WHERE id=${bid}`)
  try {
    // Descuento divisa 10 % sobre lo pagado en efectivo USD: el total de la venta baja; la parte Kredix es exacta.
    const kredixUsd = 600.37
    const r = await a.post('/api/sales', { data: {
      items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }, { product_id: garminId, quantity: 1, sale_mode: 'unit' }],
      status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: anaLocalId, descuento_divisa: { pct: 10 },
      payments: [pago(efectivoId, 749 - kredixUsd), pago(kredixPmId, kredixUsd)],
      kredix: { client_id: anaLocalId, credito: { plazo_meses: 3, frecuencia_pago: 'quincenal' }, lineas: [{ indice: 1, product_id: garminId, lleva_serial: true, seriales: ['SN-ZZK-H1'] }] },
    } })
    expect(r.status(), await r.text()).toBe(201)
    const venta = (await r.json() as { sale: { id: number; total_usd: string | number } }).sale
    expect(Number(venta.total_usd)).toBeLessThan(749) // hubo descuento
    const body = sim.ventas.get(`ap:${bid}:sale:${venta.id}`)!.body
    const k = deudaKredix(body)
    expect(k.total).toBe(r2(Number(venta.total_usd)))
    expect(k.deuda).toBe(kredixUsd)

    // Cargo global 7 % (pago mixto efectivo + Crédito Kredix): mismo invariante.
    const total = r2((449 * 3) * 1.07)
    const kredix2 = r2(total - 113.11)
    const c = await a.post('/api/sales', { data: {
      items: [{ product_id: garminId, quantity: 3, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', cargo_pct: 7,
      payments: [pago(efectivoId, 113.11), pago(kredixPmId, kredix2)],
      kredix: { client_id: anaLocalId, credito: { plazo_meses: 4, frecuencia_pago: 'mensual' }, lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: ['SN-ZZK-H2', '', 'SN-ZZK-H3'] }] },
    } })
    expect(c.status(), await c.text()).toBe(201)
    const v2 = (await c.json() as { sale: { id: number; total_usd: string | number } }).sale
    expect(Number(v2.total_usd)).toBe(total)
    const k2 = deudaKredix(sim.ventas.get(`ap:${bid}:sale:${v2.id}`)!.body)
    expect(k2.total).toBe(total)
    expect(k2.deuda).toBe(kredix2)
    expect(k2.inicial).toBe(113.11)
  } finally {
    sql(`UPDATE businesses SET settings=JSON_REMOVE(settings, '$.cobro_precios') WHERE id=${bid}`)
  }
  await a.dispose()
})

test('(i) reglas reales de Kredix: plazo fuera del tramo o tramo con requiere_abono sin inicial → no cobra', async () => {
  const a = await api()
  const original = sim.reglas.plazos_por_monto
  sim.reglas.plazos_por_monto = [{ monto_min: 0, monto_max: 999999, plazo_min_meses: 2, plazo_max_meses: 6, requiere_abono: true }]
  try {
    const p = await (await a.post('/api/integraciones/kredix/probar')).json() as { reglas: { plazos_por_monto: unknown[]; metodos_inicial: string[] } }
    expect(p.reglas.plazos_por_monto).toHaveLength(1) // el parseo entiende la forma real
    expect(p.reglas.metodos_inicial).toContain('pago_movil')
    const venta = (pagos: ReturnType<typeof pago>[], plazo: number) => a.post('/api/sales', { data: {
      items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', payments: pagos,
      kredix: { client_id: anaLocalId, credito: { plazo_meses: plazo, frecuencia_pago: 'semanal' } },
    } })
    const sinInicial = await venta([pago(kredixPmId, 300)], 3)
    expect(sinInicial.status()).toBe(422)
    expect(await sinInicial.json()).toMatchObject({ code: 'kredix_inicial' })
    const fuera = await venta([pago(efectivoId, 50), pago(kredixPmId, 250)], 12)
    expect(fuera.status()).toBe(422)
    expect(await fuera.json()).toMatchObject({ code: 'kredix_plazo' })
    const ok = await venta([pago(efectivoId, 50), pago(kredixPmId, 250)], 6)
    expect(ok.status(), await ok.text()).toBe(201)
    // Mapeo de métodos: Kredix no acepta un método fuera de metodos_inicial.
    sim.reglas.metodos_inicial = ['efectivo', 'zelle']
    await a.post('/api/integraciones/kredix/probar')
    const mal = await a.patch('/api/integraciones/kredix/config', { data: { mapeo_metodos: { [String(pagoMovilId)]: 'pago_movil' } } })
    expect(mal.status()).toBe(422)
  } finally {
    sim.reglas.plazos_por_monto = original
    sim.reglas.metodos_inicial = ['efectivo', 'zelle', 'binance', 'transferencia', 'pago_movil', 'punto_venta']
    await a.post('/api/integraciones/kredix/probar')
  }
  await a.dispose()
})

test('(j) pedido del catálogo con un Garmin → el cobro de Pedidos encola y envía a Kredix; Crédito Kredix no se cobra ahí', async () => {
  const a = await api()
  const n = `ZZK-${Date.now() % 100000}`
  sql(`INSERT INTO orders (business_id, order_number, status, origin, total_usd, total_bs, rate_used, client_id, client_name, client_phone, updated_at)
       VALUES (${bid}, '${n}', 'received', 'catalog', 449, ${r2(449 * rate)}, ${rate}, ${anaLocalId}, 'Ana Pérez', '04141234567', NOW(3))`)
  const orderId = Number(one(`SELECT id FROM orders WHERE business_id=${bid} AND order_number='${n}'`))
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd) VALUES (${orderId}, ${garminId}, 'ZZK Garmin Forerunner 265', 1, 449, 449)`)
  const ctx = await (await a.get(`/api/integraciones/kredix/cobro-contexto?order_id=${orderId}`)).json() as { lineas: { product_id: number }[]; cliente: { id: number } }
  expect(ctx.lineas.map(l => l.product_id)).toEqual([garminId])
  expect(ctx.cliente.id).toBe(anaLocalId)
  const conKredix = await a.post(`/api/orders/${orderId}/cobrar`, { data: { payment_method_id: kredixPmId } })
  expect(conKredix.status()).toBe(422)
  const r = await a.post(`/api/orders/${orderId}/cobrar`, { data: {
    payment_method_id: zelleId, reference: 'ZZK-PED-1',
    kredix: { lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: ['SN-ZZK-PED1'] }] },
  } })
  expect(r.status(), await r.text()).toBe(200)
  const j = await r.json() as { sale_id: number; kredix: { estado: string } }
  expect(j.kredix.estado).toBe('enviado')
  const body = sim.ventas.get(`ap:${bid}:sale:${j.sale_id}`)!.body
  expect(body).toMatchObject({ tipo: 'contado', cliente_id: 500 })
  expect((body.productos as { seriales: string[] }[])[0].seriales).toEqual(['SN-ZZK-PED1'])
  await a.dispose()
})

test('(k) crédito local de ActivoPOS con un Garmin y el puente encendido → bloqueado', async () => {
  const a = await api()
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'credit', origin: 'credit', price_mode: 'bcv',
    client_id: anaLocalId, credit_days: 15,
  } })
  expect(r.status()).toBe(422)
  expect((await r.json() as { error: string }).error).toBe('Este producto se financia con Crédito Kredix.')
  // Sin serial, el crédito local sigue igual.
  const bici = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'credit', origin: 'credit', price_mode: 'bcv', client_id: anaLocalId, credit_days: 15,
  } })
  expect(bici.status(), await bici.text()).toBe(201)
  await a.dispose()
})

/* ── Adenda v1.2: «Financiar con plan» (cuotas con fecha y mora) ── */

const sumaCents = (xs: number[]): number => xs.reduce((a, x) => a + Math.round(x * 100), 0)
const masDias = (fecha: string, dias: number): string => {
  const [y, m, d] = fecha.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
}

test('(l) plan: crédito 6 cuotas mora 5 % → payload con plan y cuotas exactas; sin plan no viaja; con contado imposible; tope 36', async () => {
  const a = await api()
  // Con plan: 2 bicis ($600), inicial $50 en efectivo, $550 a Crédito Kredix en 6 cuotas quincenales con 5 % de mora.
  const r = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 2, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: anaLocalId,
    payments: [pago(efectivoId, 50), pago(kredixPmId, 550)],
    kredix: { client_id: anaLocalId, credito: { plazo_meses: 3, frecuencia_pago: 'quincenal', plan: { numero_cuotas: 6, porcentaje_mora: 5 } } },
  } })
  expect(r.status(), await r.text()).toBe(201)
  const j = await r.json() as { sale: { id: number }; kredix: { estado: string } }
  expect(j.kredix.estado).toBe('enviado')
  const ref = `ap:${bid}:sale:${j.sale.id}`
  const v = sim.ventas.get(ref)!
  expect(v.body).toMatchObject({ tipo: 'credito', plazo_meses: 3, frecuencia_pago: 'quincenal', plan: { numero_cuotas: 6, porcentaje_mora: 5 }, inicial: { monto_usd: 50 } })
  // Kredix: 6 cuotas que suman EXACTO lo financiado (550), piso a centavos y la última absorbe; vence cada 15 días desde la fecha.
  const cuotas = (v.respuesta.plan as { cuotas: { numero: number; monto_usd: number; vence: string }[] }).cuotas
  expect(cuotas.map(c => c.monto_usd)).toEqual([91.66, 91.66, 91.66, 91.66, 91.66, 91.7])
  expect(sumaCents(cuotas.map(c => c.monto_usd))).toBe(deudaKredix(v.body).deuda * 100)
  expect(cuotas.map(c => c.vence)).toEqual([1, 2, 3, 4, 5, 6].map(n => masDias(String(v.body.fecha), 15 * n)))
  // Recibo: térmico (ticket-data) y HTML con «Financiado por Kredix · 6 cuotas» y sus cuotas; ficha de la venta (Historial).
  const t = await (await a.get(`/api/sales/${j.sale.id}/ticket-data`)).json() as { ticket: { sale: { kredix_plan?: { numero_cuotas: number; cuotas: { monto_usd: number }[] | null } } } }
  expect(t.ticket.sale.kredix_plan?.numero_cuotas).toBe(6)
  expect(t.ticket.sale.kredix_plan?.cuotas?.length).toBe(6)
  const html = await (await a.get(`/api/sales/${j.sale.id}/ticket`)).text()
  expect(html).toContain('Financiado por Kredix · 6 cuotas')
  expect((html.match(/data-ticket-kredix-cuota/g) ?? []).length).toBe(6)
  const ficha = await (await a.get(`/api/integraciones/kredix/ventas/${j.sale.id}`)).json() as { envios: { plan: { numero_cuotas: number; porcentaje_mora: number; cuotas: unknown[] | null } | null }[] }
  expect(ficha.envios[0].plan).toMatchObject({ numero_cuotas: 6, porcentaje_mora: 5 })
  expect(ficha.envios[0].plan?.cuotas).toHaveLength(6)

  // Interruptor apagado → crédito simple: el payload NO lleva `plan` y el recibo no habla de cuotas.
  const s = await a.post('/api/sales', { data: {
    items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: anaLocalId,
    payments: [pago(kredixPmId, 300)], kredix: { client_id: anaLocalId, credito: { plazo_meses: 2, frecuencia_pago: 'mensual' } },
  } })
  expect(s.status(), await s.text()).toBe(201)
  const simple = (await s.json() as { sale: { id: number } }).sale.id
  expect('plan' in sim.ventas.get(`ap:${bid}:sale:${simple}`)!.body).toBe(false)
  const ts = await (await a.get(`/api/sales/${simple}/ticket-data`)).json() as { ticket: { sale: { kredix_plan?: unknown } } }
  expect(ts.ticket.sale.kredix_plan ?? null).toBeNull()

  // Plan con una venta de contado (Garmin con serial, sin Crédito Kredix) → 422 y nada se cobra.
  const ventasAntes = Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${bid}`))
  const c = await a.post('/api/sales', { data: {
    items: [{ product_id: garminId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
    payments: [pago(zelleId, 449, 'ZZK-PLAN-CONTADO')],
    kredix: { client_id: anaLocalId, credito: { plazo_meses: 2, frecuencia_pago: 'mensual', plan: { numero_cuotas: 3, porcentaje_mora: 5 } }, lineas: [{ indice: 0, product_id: garminId, lleva_serial: true, seriales: [''] }] },
  } })
  expect(c.status()).toBe(422)
  expect((await c.json() as { code: string }).code).toBe('kredix_plan')
  expect(Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${bid}`))).toBe(ventasAntes)

  // Tope: 37 cuotas o mora > 100 → no pasa la validación (mismas reglas que el formulario de Kredix).
  for (const plan of [{ numero_cuotas: 37, porcentaje_mora: 5 }, { numero_cuotas: 6, porcentaje_mora: 101 }, { numero_cuotas: 0, porcentaje_mora: 5 }]) {
    const x = await a.post('/api/sales', { data: {
      items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv', client_id: anaLocalId,
      payments: [pago(kredixPmId, 300)], kredix: { client_id: anaLocalId, credito: { plazo_meses: 2, frecuencia_pago: 'mensual', plan } },
    } })
    expect(x.status(), JSON.stringify(plan)).toBeGreaterThanOrEqual(400)
    expect(x.status(), JSON.stringify(plan)).toBeLessThan(500)
  }
  expect(Number(one(`SELECT COUNT(*) FROM sales WHERE business_id=${bid}`))).toBe(ventasAntes)
  await a.dispose()
})

test('(m) % de mora sugerido: se guarda en Configuración (0–100) y el cobro lo recibe', async () => {
  const a = await api()
  expect((await (await a.get(`/api/integraciones/kredix/cobro-contexto?product_ids=${biciId}`)).json() as { mora_sugerida: number }).mora_sugerida).toBe(0)
  expect((await a.patch('/api/integraciones/kredix/config', { data: { mora_sugerida: 101 } })).status()).toBe(400)
  expect((await a.patch('/api/integraciones/kredix/config', { data: { mora_sugerida: 7.5 } })).status()).toBe(200)
  expect(sql(`SELECT JSON_EXTRACT(settings,'$.kredix.mora_sugerida') FROM businesses WHERE id=${bid}`)).toBe('7.5')
  const c = await api('cashier')
  expect((await (await c.get(`/api/integraciones/kredix/cobro-contexto?product_ids=${biciId}`)).json() as { mora_sugerida: number }).mora_sugerida).toBe(7.5)
  // Reglas: cuotas_max de Kredix llega al cobro.
  expect((await (await c.get('/api/integraciones/kredix/reglas')).json() as { reglas: { plan: { cuotas_max: number } } }).reglas.plan.cuotas_max).toBe(36)
  expect((await a.patch('/api/integraciones/kredix/config', { data: { mora_sugerida: 0 } })).status()).toBe(200)
  await c.dispose(); await a.dispose()
})

/* ── UI: cobro con Kredix (POS), seriales y bandeja. Capturas 1280 y 390 en tests/__capturas__/puente-kredix ── */

async function abrirPos(browser: Browser, width: number, height: number): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width, height }, isMobile: width < 768, hasTouch: width < 768 })
  await ctx.addCookies([{ name: 'activopos_session', value: await token(adminId, 'admin', bid, 'ZZ Kredix Admin'), url: BASE }])
  const page = await ctx.newPage()
  await page.goto('/pos')
  await expect(page.getByPlaceholder('Buscar producto o código...').first()).toBeVisible({ timeout: 30_000 })
  return page
}

async function agregar(page: Page, nombre: string): Promise<void> {
  const box = page.getByPlaceholder('Buscar producto o código...').first()
  await box.fill(nombre)
  await page.getByTestId('product-card').filter({ hasText: nombre }).first().click()
}

async function abrirCobro(page: Page): Promise<ReturnType<Page['getByRole']>> {
  const barra = page.getByTestId('pos-cart-bar')
  if (await barra.isVisible().catch(() => false)) await barra.click()
  await page.getByRole('button', { name: 'Procesar Pago' }).last().click()
  const dlg = page.getByRole('dialog', { name: 'Procesar Pago' })
  await expect(dlg).toBeVisible()
  return dlg
}

for (const vp of [{ w: 1280, h: 900 }, { w: 390, h: 844 }]) {
  test(`UI ${vp.w}: Garmin con serial y Crédito Kredix con inicial mixta desde el POS`, async ({ browser }) => {
    const page = await abrirPos(browser, vp.w, vp.h)
    await agregar(page, 'ZZK Garmin Forerunner 265')
    let dlg = await abrirCobro(page)
    const panel = dlg.getByTestId('kredix-panel')
    await expect(panel).toBeVisible({ timeout: 15_000 })
    await expect(panel).toContainText('Garantía en Kredix')
    // Sin cliente de Kredix no se puede confirmar.
    await dlg.getByRole('button', { name: /^Zelle$/ }).click()
    await expect(dlg.getByRole('button', { name: 'Confirmar Venta' })).toBeDisabled()
    await expect(dlg.getByTestId('kredix-falta')).toContainText('cliente de Kredix')
    await dlg.getByTestId('kredix-buscar').fill('Ana')
    await dlg.getByTestId('kredix-elegir-500').click()
    await expect(dlg.getByTestId('kredix-cliente-vinculado')).toContainText('Ana Pérez')
    await expect(dlg.getByTestId('kredix-cliente-vinculado')).toContainText('En mora')
    await expect(dlg.getByTestId('kredix-linea-0').getByRole('button', { name: 'Lleva serial (garantía)' })).toHaveAttribute('aria-pressed', 'true')
    await dlg.getByTestId('kredix-serial-0-0').fill(`sn-zzk-ui-${vp.w}`)
    await dlg.getByPlaceholder('Número de confirmación o referencia').fill(`ZZK-UI-${vp.w}`)
    await page.screenshot({ path: path.join(CAPTURAS, `cobro-serial-${vp.w}.png`), fullPage: false })
    const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(desborde).toBeLessThanOrEqual(1)
    await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('success-kredix')).toContainText('Registrado en Kredix', { timeout: 20_000 })
    const contado = one(`SELECT e.sale_id FROM kredix_envios e JOIN sales s ON s.id=e.sale_id WHERE s.business_id=${bid} AND e.tipo='venta' ORDER BY e.id DESC LIMIT 1`)
    const body = sim.ventas.get(`ap:${bid}:sale:${contado}`)!.body
    expect(body.tipo).toBe('contado')
    expect((body.productos as { seriales: string[] }[])[0].seriales).toEqual([`SN-ZZK-UI-${vp.w}`])
    await page.getByRole('button', { name: 'Nueva venta' }).click()

    // Crédito Kredix con inicial mixta: $49 en efectivo y el resto a Kredix («Nueva venta» limpia el cliente: se vuelve a elegir).
    await agregar(page, 'ZZK Garmin Forerunner 265')
    dlg = await abrirCobro(page)
    await dlg.getByRole('button', { name: 'Pago mixto' }).click()
    await dlg.getByRole('button', { name: /Efectivo USD/ }).click()
    await dlg.getByTestId(`mixto-monto-${efectivoId}`).fill('49')
    await dlg.getByRole('button', { name: /Crédito Kredix/ }).click()
    await dlg.getByTestId(`mixto-monto-${kredixPmId}`).fill('400')
    await expect(dlg.getByTestId('kredix-panel')).toContainText('Crédito Kredix')
    await dlg.getByTestId('kredix-buscar').fill('12345678')
    await dlg.getByTestId('kredix-elegir-500').click()
    await expect(dlg.getByTestId('kredix-cliente-vinculado')).toContainText('Ana Pérez')
    await expect(dlg.getByTestId('kredix-plazo')).toHaveValue('4', { timeout: 15_000 })
    await dlg.getByTestId('kredix-frecuencia').selectOption('quincenal')
    await dlg.getByTestId('kredix-serial-0-0').fill(`SN-ZZK-CR-${vp.w}`)
    await page.screenshot({ path: path.join(CAPTURAS, `cobro-credito-${vp.w}.png`), fullPage: false })
    await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('success-kredix')).toContainText('Registrado en Kredix', { timeout: 20_000 })
    const credito = one(`SELECT e.sale_id FROM kredix_envios e JOIN sales s ON s.id=e.sale_id WHERE s.business_id=${bid} AND e.tipo='venta' ORDER BY e.id DESC LIMIT 1`)
    expect(one(`SELECT status FROM sales WHERE id=${credito}`)).toBe('paid')
    expect(sim.ventas.get(`ap:${bid}:sale:${credito}`)!.body).toMatchObject({ tipo: 'credito', inicial: { monto_usd: 49, metodo: 'efectivo' }, plazo_meses: 4, frecuencia_pago: 'quincenal', cliente_id: 500 })
    await page.context().close()
  })
}

for (const vp of [{ w: 1280, h: 900 }, { w: 390, h: 844 }]) {
  test(`UI ${vp.w}: casilla «Lleva serial» por línea — 2 Garmin nuevos + 1 usado destildado`, async ({ browser }) => {
    const page = await abrirPos(browser, vp.w, vp.h)
    await agregar(page, 'ZZK Garmin Forerunner 265')
    await agregar(page, 'ZZK Garmin Forerunner 265')
    await agregar(page, 'ZZK Edge 1050')
    const dlg = await abrirCobro(page)
    await expect(dlg.getByTestId('kredix-lineas')).toBeVisible({ timeout: 15_000 })
    const l0 = dlg.getByTestId('kredix-linea-0'), l1 = dlg.getByTestId('kredix-linea-1')
    await expect(l0).toContainText('× 2')
    // Pre-tildadas por el default del producto (el Edge lo aprendió al marcarlo en (b2)).
    await expect(l0.getByRole('button', { name: 'Lleva serial (garantía)' })).toHaveAttribute('aria-pressed', 'true')
    await expect(l1.getByRole('button', { name: 'Lleva serial (garantía)' })).toHaveAttribute('aria-pressed', 'true')
    // El Edge de esta venta es usado: se destilda y desaparecen sus campos.
    await l1.getByRole('button', { name: 'Lleva serial (garantía)' }).click()
    await expect(l1.getByRole('button', { name: 'Lleva serial (garantía)' })).toHaveAttribute('aria-pressed', 'false')
    await expect(dlg.getByTestId('kredix-serial-1-0')).toHaveCount(0)
    await dlg.getByRole('button', { name: /^Zelle$/ }).click()
    await dlg.getByPlaceholder('Número de confirmación o referencia').fill(`ZZK-LIN-${vp.w}`)
    await dlg.getByTestId('kredix-buscar').fill('Ana')
    await dlg.getByTestId('kredix-elegir-500').click()
    await expect(dlg.getByTestId('kredix-cliente-vinculado')).toContainText('Ana Pérez')
    await dlg.getByTestId('kredix-serial-0-0').fill(`lin-${vp.w}-a`)
    await dlg.getByTestId('kredix-serial-0-1').fill(`lin-${vp.w}-b`)
    await dlg.getByTestId('kredix-lineas').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(CAPTURAS, `cobro-lineas-${vp.w}.png`), fullPage: false })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
    await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('success-kredix')).toContainText('Registrado en Kredix', { timeout: 20_000 })
    const id = one(`SELECT e.sale_id FROM kredix_envios e JOIN sales s ON s.id=e.sale_id WHERE s.business_id=${bid} AND e.tipo='venta' ORDER BY e.id DESC LIMIT 1`)
    const prods = sim.ventas.get(`ap:${bid}:sale:${id}`)!.body.productos as { cantidad: number; lleva_serial: boolean; seriales: string[] }[]
    expect(prods.map(p => [p.cantidad, p.lleva_serial, p.seriales])).toEqual([[2, true, [`LIN-${vp.w}-A`, `LIN-${vp.w}-B`]], [1, false, []]])
    // Destildar no desmarca el producto.
    expect(one(`SELECT lleva_serial FROM products WHERE id=${edgeId}`)).toBe('1')
    await page.context().close()
  })
}

for (const vp of [{ w: 1280, h: 900 }, { w: 390, h: 844 }]) {
  test(`UI ${vp.w}: bandeja de envíos en Configuración › Integraciones › Kredix`, async ({ browser }) => {
    // Un envío rechazado para que la bandeja muestre los tres estados (lo deja así un 409 del simulado).
    sql(`INSERT INTO clients (business_id, name, phone, origin, updated_at) SELECT ${bid}, 'ZZK Ana Parecida', '04141234567', 'pos', NOW(3) FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM clients WHERE business_id=${bid} AND name='ZZK Ana Parecida')`)
    const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: vp.w, height: vp.h }, isMobile: vp.w < 768, hasTouch: vp.w < 768 })
    await ctx.addCookies([{ name: 'activopos_session', value: await token(adminId, 'admin', bid, 'ZZ Kredix Admin'), url: BASE }])
    if (vp.w === 1280) {
      const a = await api()
      const parecida = Number(one(`SELECT id FROM clients WHERE business_id=${bid} AND name='ZZK Ana Parecida'`))
      const r = await a.post('/api/sales', { data: { items: [{ product_id: biciId, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', price_mode: 'bcv',
        payments: [pago(kredixPmId, 300)], kredix: { client_id: parecida, credito: { plazo_meses: 2, frecuencia_pago: 'mensual' } } } })
      expect((await r.json() as { kredix: { estado: string } }).kredix.estado).toBe('rechazado')
      await a.dispose()
    }
    const page = await ctx.newPage()
    await page.goto('/configuracion?tab=kredix')
    const tab = page.getByTestId('tab-kredix')
    await expect(tab).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('kredix-bandeja')).toBeVisible()
    await expect(page.getByTestId('kredix-bandeja')).toContainText('Rechazado')
    await page.getByTestId('kredix-probar').click()
    await expect(tab).toContainText('Conectado con Kredix')
    await page.getByTestId('kredix-bandeja').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(CAPTURAS, `bandeja-${vp.w}.png`), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
    // Aviso del Escritorio para el admin.
    await page.goto('/escritorio')
    await expect(page.getByTestId('kredix-aviso-escritorio')).toBeVisible({ timeout: 30_000 })
    await ctx.close()
  })
}

for (const vp of [{ w: 1280, h: 900 }, { w: 390, h: 844 }]) {
  test(`UI ${vp.w}: «Financiar con plan» — mora sugerida de Configuración, vista previa exacta y recibo con 6 cuotas`, async ({ browser }) => {
    // % de mora sugerido desde el control de Configuración (regla «nada solo por SQL»).
    const page = await abrirPos(browser, vp.w, vp.h)
    await page.goto('/configuracion?tab=kredix')
    const mora = page.getByTestId('kredix-mora-sugerida')
    await expect(mora).toBeVisible({ timeout: 30_000 })
    await mora.fill('5')
    await mora.blur()
    await expect.poll(() => sql(`SELECT JSON_EXTRACT(settings,'$.kredix.mora_sugerida') FROM businesses WHERE id=${bid}`), { timeout: 10_000 }).toBe('5')

    await page.goto('/pos')
    await expect(page.getByPlaceholder('Buscar producto o código...').first()).toBeVisible({ timeout: 30_000 })
    await agregar(page, 'ZZK Bicicleta Urbana')
    await agregar(page, 'ZZK Bicicleta Urbana')
    const dlg = await abrirCobro(page)
    await dlg.getByRole('button', { name: 'Pago mixto' }).click()
    await dlg.getByRole('button', { name: /Efectivo USD/ }).click()
    await dlg.getByTestId(`mixto-monto-${efectivoId}`).fill('50')
    await dlg.getByRole('button', { name: /Crédito Kredix/ }).click()
    await dlg.getByTestId(`mixto-monto-${kredixPmId}`).fill('550')
    await dlg.getByTestId('kredix-buscar').fill('Ana')
    await dlg.getByTestId('kredix-elegir-500').click()
    await expect(dlg.getByTestId('kredix-cliente-vinculado')).toContainText('Ana Pérez')
    await dlg.getByTestId('kredix-frecuencia').selectOption('quincenal')
    // Apagado por defecto (crédito simple).
    const sw = dlg.getByTestId('kredix-plan').getByRole('button', { name: 'Financiar con plan (cuotas con fecha y mora)' })
    await expect(sw).toHaveAttribute('aria-pressed', 'false')
    await expect(dlg.getByTestId('kredix-plan-cuotas')).toHaveCount(0)
    await sw.click()
    await expect(dlg.getByTestId('kredix-plan-mora')).toHaveValue('5')
    await dlg.getByTestId('kredix-plan-cuotas').fill('6')
    const preview = dlg.getByTestId('kredix-plan-preview')
    await expect(preview.locator('li')).toHaveCount(6)
    const montos = await preview.locator('[data-testid$="-usd"]').allInnerTexts()
    const cents = montos.reduce((acc, t) => acc + Math.round(Number(t.replace(/[^\d,]/g, '').replace(',', '.')) * 100), 0)
    expect(cents).toBe(55000)
    await expect(dlg.getByTestId('kredix-cuota-6-usd')).toHaveText('$91,70')
    await dlg.getByTestId('kredix-plan').scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(CAPTURAS, `cobro-plan-${vp.w}.png`), fullPage: false })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
    await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('success-kredix')).toContainText('Registrado en Kredix', { timeout: 20_000 })
    const id = one(`SELECT e.sale_id FROM kredix_envios e JOIN sales s ON s.id=e.sale_id WHERE s.business_id=${bid} AND e.tipo='venta' ORDER BY e.id DESC LIMIT 1`)
    expect(sim.ventas.get(`ap:${bid}:sale:${id}`)!.body).toMatchObject({ tipo: 'credito', frecuencia_pago: 'quincenal', plan: { numero_cuotas: 6, porcentaje_mora: 5 }, inicial: { monto_usd: 50 } })
    const html = await (await page.request.get(`/api/sales/${id}/ticket`)).text()
    expect(html).toContain('Financiado por Kredix · 6 cuotas')
    await page.context().close()
    sql(`UPDATE businesses SET settings=JSON_SET(settings,'$.kredix.mora_sugerida',0) WHERE id=${bid}`)
  })
}
