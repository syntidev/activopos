/**
 * Puente Kredix ↔ ActivoPOS (fase 1) contra un Kredix SIMULADO que implementa el contrato y verifica la firma (tests/helpers/kredix-simulado.ts).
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
import { iniciarKredixSimulado, type KredixSimulado } from './helpers/kredix-simulado'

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
let biciId = 0, garminId = 0, marcaGarmin = 0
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
  for (const [nombre, precio] of [['ZZK Bicicleta Urbana', 300], ['ZZK Garmin Forerunner 265', 449]] as const) {
    const r = await a.post('/api/products', { data: { name: nombre, price_per_unit_usd: precio, cost_per_unit_usd: precio / 2, stock_quantity: 10, ...(nombre.includes('Garmin') ? { brand_id: marcaGarmin } : {}) } })
    expect(r.status(), await r.text()).toBe(201)
  }
  biciId = Number(one(`SELECT id FROM products WHERE business_id=${bid} AND name='ZZK Bicicleta Urbana'`))
  garminId = Number(one(`SELECT id FROM products WHERE business_id=${bid} AND name='ZZK Garmin Forerunner 265'`))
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
    kredix: { client_id: anaLocalId, credito: { plazo_meses: 4, frecuencia_pago: 'quincenal' }, seriales: [{ product_id: garminId, seriales: ['SN-ZZK-0001'] }] },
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
  expect(stock(biciId)).toBe(9)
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
    kredix: { client_id: anaLocalId, seriales: [{ product_id: garminId, seriales: ['SN-ZZK-0002'] }] },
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
    payments: [pago(efectivoId, 449)], kredix: { client_id: anaLocalId, seriales: [{ product_id: garminId, seriales: ['SN-ZZK-0099'] }] },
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
    await dlg.getByTestId(`kredix-serial-${garminId}:0`).fill(`SN-ZZK-UI-${vp.w}`)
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
    await expect(dlg.getByTestId('kredix-frecuencia')).toHaveValue('quincenal')
    await dlg.getByTestId(`kredix-serial-${garminId}:0`).fill(`SN-ZZK-CR-${vp.w}`)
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
