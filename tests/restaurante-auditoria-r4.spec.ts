import { expect, test, type Page } from '@playwright/test'
import { equalParts } from '../src/lib/restaurante'
import { BASE, ensureBusiness, ensureUser, login, seedCarta, sql, type CartaSeed } from './helpers/restaurante-kds'

/**
 * Restaurante R4 — correcciones de la auditoría de CLI-C (A1, M1–M5, B1–B3). Solo activopos_kds, negocio ZZ propio.
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

const r2 = (n: number): number => Math.round(n * 100) / 100
let A = 0, admin = 0, cashier = 0, waiter = 0, waiter2 = 0, areaId = 0, rate = 0, pmUsd = 0, chicle = 0
let carta: CartaSeed
let tableSeq = 300
const pool: Array<{ id: number; label: string }> = []

type Json = Record<string, unknown>
const call = (page: Page, method: 'GET' | 'POST' | 'PATCH', url: string, data?: Json) => page.request.fetch(`${BASE}${url}`, { method, data })
const json = async <T>(r: Awaited<ReturnType<typeof call>>): Promise<T> => (await r.json()) as T
const as = async (role: 'admin' | 'cashier' | 'waiter', ctx: Parameters<typeof login>[0], uid: number) => login(ctx, A, role, uid)
const bs = (usd: number): number => r2(usd * rate)
interface SaleRef { id: number; ticket_number: string; total_usd: number; total_bs: number }
interface Mesa { id: number; label: string; status: string; unbilled_alert: boolean; cleaning_pending: boolean }

const freeTable = (): { id: number; label: string } => { const t = pool.shift(); if (!t) throw new Error('Sin mesas libres'); return t }
/** Abre una cuenta (a nombre de `waiterId` si lo abre admin/cajero; el mesonero siempre abre a su nombre) con ítems ya enviados. */
async function account(page: Page, items: Array<[number, number]>, waiterId = waiter): Promise<number> {
  const t = freeTable()
  const id = (await json<{ account: { id: number } }>(await call(page, 'POST', '/api/restaurante/cuentas', { table_id: t.id, guests: 2, waiter_id: waiterId }))).account.id
  for (const [product_id, quantity] of items) expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/items`, { product_id, quantity })).status()).toBe(201)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/enviar`, {})).status()).toBe(200)
  return id
}
const charge = async (page: Page, accId: number): Promise<SaleRef> => (await json<{ sales: SaleRef[] }>(await call(page, 'POST', `/api/restaurante/cuentas/${accId}/cobrar`, {}))).sales[0]
const payCash = (page: Page, s: SaleRef) => call(page, 'PATCH', `/api/sales/${s.id}/pay`, { payments: [{ payment_method_id: pmUsd, amount_usd: s.total_usd, amount_bs: s.total_bs }] })
const tip = (page: Page, saleId: number, amount_usd: number) => call(page, 'POST', '/api/restaurante/propinas', { sale_id: saleId, payment_method_id: pmUsd, amount_usd })
const mesas = async (page: Page): Promise<Mesa[]> => (await json<{ tables: Mesa[] }>(await call(page, 'GET', '/api/restaurante/mesas'))).tables
const efectivo = async (page: Page): Promise<number> => (await json<{ turnoStats: { efectivoEsperado: number } }>(await call(page, 'GET', '/api/cash/status'))).turnoStats.efectivoEsperado
const accStatus = (id: number): string => sql(`SELECT account_status FROM orders WHERE id=${id}`)

test.beforeAll(() => {
  // zzkds-e: solo la comparten specs con el ensureBusiness compartido (borra ventas y mesas unidas). zzkds-a ya llega al tope de 10 usuarios;
  // zzkds-a/b/c las limpia el ensureBusiness local de restaurante-plano, que no conoce esas tablas.
  A = ensureBusiness('zzkds-e', true)
  admin = ensureUser(A, 'admin', 'Admin Aud')
  cashier = ensureUser(A, 'cashier', 'Cajera Aud')
  waiter = ensureUser(A, 'waiter', 'Maria Aud')
  waiter2 = ensureUser(A, 'waiter', 'Luis Aud')
  carta = seedCarta(A)
  sql(`INSERT INTO products (business_id,category_id,name,sale_mode,price_per_unit_usd,cost_per_unit_usd,active,updated_at) VALUES (${A},${carta.categoryId},'ZZ Chicle','unit',0.04,0.01,1,NOW(3))`)
  chicle = Number(sql(`SELECT id FROM products WHERE business_id=${A} AND name='ZZ Chicle'`))
  if (!Number(sql(`SELECT COUNT(*) FROM payment_methods WHERE business_id=${A} AND name='ZZ Efectivo USD'`))) {
    sql(`INSERT INTO payment_methods (business_id,name,type,is_active,is_financing) VALUES (${A},'ZZ Efectivo USD','cash',1,0)`)
  }
  pmUsd = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${A} AND name='ZZ Efectivo USD'`))
  sql(`UPDATE cash_registers SET closed_at = UTC_TIMESTAMP(3) WHERE business_id=${A} AND closed_at IS NULL`)
  sql(`INSERT INTO cash_registers (business_id,cashier_id,opening_amount_bs,opening_amount_usd,rate_at_open,opened_at) VALUES (${A},${cashier},0,0,36,UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE)`)
})

test('0 · preparación: salón, mesas y tasa', async ({ page, context }) => {
  await as('admin', context, admin)
  areaId = (await json<{ area: { id: number } }>(await call(page, 'POST', '/api/restaurante/areas', { name: 'Salón' }))).area.id
  for (let i = 0; i < 40; i++) {
    const label = String(++tableSeq)
    pool.push({ id: (await json<{ tables: Array<{ id: number }> }>(await call(page, 'POST', '/api/restaurante/mesas', { area_id: areaId, label, capacity: 4 }))).tables[0].id, label })
  }
  rate = Math.round(Number((await json<{ rate: number }>(await call(page, 'GET', '/api/rates/bcv'))).rate) * 10000) / 10000
  expect(rate).toBeGreaterThan(0)
})

test('A1 · dos propinas simultáneas: una sola inserción (duplicado) y la suma nunca supera el total', async ({ page, context }) => {
  await as('cashier', context, cashier)
  const sale = await charge(page, await account(page, [[carta.pasta, 1]])) // $14
  expect((await payCash(page, sale)).status()).toBe(200)
  const dup = await Promise.all([tip(page, sale.id, 3), tip(page, sale.id, 3)])
  expect(dup.map(r => r.status()).sort()).toEqual([201, 409])
  expect(sql(`SELECT COUNT(*) FROM sale_tips WHERE sale_id=${sale.id}`)).toBe('1')
  // Quedan $11: 6 + 7 a la vez no caben juntas (3 + 6 + 7 = 16 > 14). Solo una entra.
  const sum = await Promise.all([tip(page, sale.id, 6), tip(page, sale.id, 7)])
  expect(sum.map(r => r.status()).sort()).toEqual([201, 422])
  expect(Number(sql(`SELECT SUM(amount_usd) FROM sale_tips WHERE sale_id=${sale.id}`))).toBeLessThanOrEqual(14)
})

test('M1 · partes iguales en centavos enteros: barrido $0.01–$50.00 × 2–10 partes', () => {
  // Se acumulan los fallos y se afirma UNA vez al final: 45 mil `expect` tardaban 28 minutos.
  let cases = 0
  const bad: string[] = []
  for (let cents = 1; cents <= 5000; cents++) {
    for (let n = 2; n <= 10; n++) {
      const parts = equalParts(cents / 100, n)
      if (cents < n) { if (parts !== null) bad.push(`${cents}/${n}: debía ser null`); continue }
      if (parts === null) { bad.push(`${cents}/${n}: null`); continue }
      const c = parts.map(p => Math.round(p * 100))
      if (c.reduce((a, b) => a + b, 0) !== cents) bad.push(`${cents}/${n}: la suma no es exacta`) // suma exacta
      if (Math.min(...c) < 1) bad.push(`${cents}/${n}: hay una parte de $0`) // ninguna parte de $0
      if (Math.max(...c) - Math.min(...c) > 1) bad.push(`${cents}/${n}: diferencia mayor a 1 centavo`) // diferencia máxima de 1 centavo
      cases++
    }
  }
  expect(bad.slice(0, 5)).toEqual([])
  expect(cases).toBeGreaterThan(40000)
})

test('M1 · total menor que el número de partes → 422 y no queda ninguna venta creada', async ({ page, context }) => {
  await as('cashier', context, cashier)
  const acc = await account(page, [[chicle, 1]]) // $0.04 = 4 centavos
  const bad = await call(page, 'POST', `/api/restaurante/cuentas/${acc}/dividir`, { kind: 'equal', parts: 5 })
  expect(bad.status()).toBe(422)
  expect(sql(`SELECT COUNT(*) FROM sales WHERE table_order_id=${acc}`)).toBe('0')
  const ok = await json<{ parts: Array<{ usd: number }> }>(await call(page, 'POST', `/api/restaurante/cuentas/${acc}/dividir`, { kind: 'equal', parts: 4 }))
  expect(ok.parts.map(p => p.usd)).toEqual([0.01, 0.01, 0.01, 0.01])
})

test('M2 · reconciliación perezosa: /pay cobró sin /sincronizar y el GET del plano y de cuentas cierra la cuenta', async ({ page, context }) => {
  await as('cashier', context, cashier)
  const acc = await account(page, [[carta.pasta, 1]])
  const sale = await charge(page, acc)
  expect((await payCash(page, sale)).status()).toBe(200)
  expect(accStatus(acc)).toBe('bill_requested') // nadie sincronizó
  const label = sql(`SELECT t.label FROM orders o JOIN dining_tables t ON t.id=o.table_id WHERE o.id=${acc}`)
  expect((await mesas(page)).find(t => t.label === label)?.status).toBe('por_limpiar') // el GET del plano la cierra
  expect(accStatus(acc)).toBe('closed')
  expect(sql(`SELECT COUNT(*) FROM table_events WHERE order_id=${acc} AND type='close'`)).toBe('1')
  // Idempotente: otra lectura no duplica el cierre.
  await mesas(page)
  expect(sql(`SELECT COUNT(*) FROM table_events WHERE order_id=${acc} AND type='close'`)).toBe('1')
  // GET de cuentas: lo mismo, y no cierra una cuenta con una venta aún pendiente.
  const acc2 = await account(page, [[carta.pasta, 1], [carta.cerveza, 2]])
  const first = Number(sql(`SELECT id FROM order_items WHERE order_id=${acc2} ORDER BY id LIMIT 1`))
  const last = Number(sql(`SELECT id FROM order_items WHERE order_id=${acc2} ORDER BY id DESC LIMIT 1`))
  const split = await json<{ sales: SaleRef[] }>(await call(page, 'POST', `/api/restaurante/cuentas/${acc2}/dividir`, { kind: 'items', groups: [[{ item_id: first }], [{ item_id: last }]] }))
  expect((await payCash(page, split.sales[0])).status()).toBe(200)
  await call(page, 'GET', '/api/restaurante/cuentas?status=abiertas')
  expect(accStatus(acc2)).toBe('bill_requested') // la otra venta sigue pendiente
  expect((await payCash(page, split.sales[1])).status()).toBe(200)
  const cerradas = await json<{ cuentas: Array<{ id: number }> }>(await call(page, 'GET', '/api/restaurante/cuentas?status=cerradas'))
  expect(cerradas.cuentas.some(c => c.id === acc2)).toBe(true)
  expect(accStatus(acc2)).toBe('closed')
})

test('M3 · cuenta cerrada con venta anulada: alerta en el plano sin cambiar estados; B3 reabrir una cuenta unida limpia todas las mesas', async ({ page, context }) => {
  await as('admin', context, admin)
  const a = await account(page, [[carta.pasta, 1]])
  const b = await account(page, [[carta.cerveza, 2]])
  const tableB = Number(sql(`SELECT table_id FROM orders WHERE id=${b}`))
  const tableA = Number(sql(`SELECT table_id FROM orders WHERE id=${a}`))
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${a}/juntar`, { source_id: b })).status()).toBe(200)
  await as('cashier', context, cashier)
  const sale = await charge(page, a)
  expect((await payCash(page, sale)).status()).toBe(200)
  expect((await mesas(page)).find(t => t.id === tableA)?.unbilled_alert).toBe(false) // cuenta cobrada completa: sin alerta
  await as('admin', context, admin)
  expect((await call(page, 'PATCH', `/api/sales/${sale.id}/void`, { reason: 'Anulada por la auditoría de R4' })).status()).toBe(200)
  const after = await mesas(page)
  const mA = after.find(t => t.id === tableA)!
  expect(mA.unbilled_alert).toBe(true) // alerta visible
  expect(mA.status).toBe('por_limpiar') // y no se tocó ningún estado
  expect(accStatus(a)).toBe('closed')
  // B3: al reabrir se limpian la mesa principal y la unida.
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${a}/reabrir`, {})).status()).toBe(200)
  expect(sql(`SELECT GROUP_CONCAT(cleaning_pending) FROM dining_tables WHERE id IN (${tableA},${tableB})`)).toBe('0,0')
})

test('M4 · el mesonero solo junta o transfiere cuentas donde waiter_id es él; admin y cajero, cualquiera', async ({ page, context }) => {
  await as('waiter', context, waiter)
  const open = async (): Promise<number> => (await json<{ account: { id: number } }>(await call(page, 'POST', '/api/restaurante/cuentas', { table_id: freeTable().id, guests: 2 }))).account.id
  const mine = await open(), mine2 = await open()
  await as('waiter', context, waiter2)
  const theirs = await open()
  await as('waiter', context, waiter)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${theirs}/transferir`, { table_id: freeTable().id })).status()).toBe(403)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${mine}/juntar`, { source_id: theirs })).status()).toBe(403) // origen ajeno
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${theirs}/juntar`, { source_id: mine })).status()).toBe(403) // destino ajeno
  expect(accStatus(theirs)).toBe('open')
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${mine}/juntar`, { source_id: mine2 })).status()).toBe(200) // propias
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${mine}/transferir`, { table_id: freeTable().id })).status()).toBe(200)
  await as('cashier', context, cashier)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${theirs}/transferir`, { table_id: freeTable().id })).status()).toBe(200)
})

test('B1 · propina mínima $0.01 tras redondear · B2 · transferir a mesa reservada o por limpiar exige confirmar', async ({ page, context }) => {
  await as('cashier', context, cashier)
  const sale = await charge(page, await account(page, [[carta.pasta, 1]]))
  expect((await payCash(page, sale)).status()).toBe(200)
  expect((await tip(page, sale.id, 0.004)).status()).toBe(400) // se redondea a $0.00
  expect((await tip(page, sale.id, 0.005)).status()).toBe(201)
  expect(sql(`SELECT amount_usd FROM sale_tips WHERE sale_id=${sale.id}`)).toBe('0.01')

  const acc = await account(page, [[carta.cerveza, 1]])
  const reservada = freeTable(), sucia = freeTable()
  sql(`UPDATE dining_tables SET reserved_for='Rosa', reserved_at=UTC_TIMESTAMP(3) WHERE id=${reservada.id}`)
  sql(`UPDATE dining_tables SET cleaning_pending=1 WHERE id=${sucia.id}`)
  for (const t of [reservada, sucia]) {
    const sin = await call(page, 'POST', `/api/restaurante/cuentas/${acc}/transferir`, { table_id: t.id })
    expect(sin.status()).toBe(409)
    expect((await json<{ code: string }>(sin)).code).toBe('NEEDS_TABLE_CONFIRM')
  }
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${acc}/transferir`, { table_id: reservada.id, confirm: true })).status()).toBe(200)
  expect(sql(`SELECT reserved_for IS NULL FROM dining_tables WHERE id=${reservada.id}`)).toBe('1') // la reserva se quitó
})

test('M5 · propina en efectivo cuenta aunque la venta se anule, y el historial de caja la acota a su turno', async ({ page, context }) => {
  await as('cashier', context, cashier)
  const before = await efectivo(page)
  const sale = await charge(page, await account(page, [[carta.pasta, 1]]))
  expect((await payCash(page, sale)).status()).toBe(200)
  expect((await tip(page, sale.id, 3)).status()).toBe(201)
  expect(await efectivo(page)).toBeCloseTo(before + bs(14) + bs(3), 1)
  await as('admin', context, admin)
  expect((await call(page, 'PATCH', `/api/sales/${sale.id}/void`, { reason: 'Venta anulada con propina cobrada' })).status()).toBe(200)
  await as('cashier', context, cashier)
  expect(await efectivo(page)).toBeCloseTo(before + bs(3), 1) // la venta sale del cajón; la propina se queda
  // Historial: al cerrar el turno, el efectivo esperado coincide con el del estado en vivo (incluye la propina de ese turno).
  const live = await efectivo(page)
  sql(`UPDATE cash_registers SET closed_at = UTC_TIMESTAMP(3) WHERE business_id=${A} AND closed_at IS NULL`)
  const regId = Number(sql(`SELECT id FROM cash_registers WHERE business_id=${A} ORDER BY id DESC LIMIT 1`))
  await as('admin', context, admin) // el historial de caja es solo de administrador
  const hist = await json<{ history: Array<{ id: number; efectivoEsperado: number }> }>(await call(page, 'GET', '/api/cash/history'))
  expect(hist.history.find(h => h.id === regId)?.efectivoEsperado).toBeCloseTo(live, 1)
})
