import { expect, test, type APIResponse, type Page } from '@playwright/test'
import { BASE, ensureBusiness, ensureUser, login, seedCarta, sql, type CartaSeed } from './helpers/restaurante-kds'

/**
 * Restaurante · variantes — la cuenta de mesa elige variante (ej. Ceviche 100/200/300 g), cobra SU precio y el cobro descuenta SU stock.
 * El precio sale siempre del servidor (lib/pricing.ts, igual que el POS): nada del cuerpo cuenta.
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

let A = 0
let admin = 0, cashier = 0, waiter = 0, cook = 0
let carta: CartaSeed
const tables: number[] = []
let pmUsd = 0
let ceviche = 0, camiseta = 0, servicio = 0, barril = 0
const v: Record<string, number> = {}

type Json = Record<string, unknown>
const call = (page: Page, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, data?: Json): Promise<APIResponse> => page.request.fetch(`${BASE}${url}`, { method, data })
const body = async (r: APIResponse): Promise<Json> => (await r.json()) as Json
const as = (page: Page, role: 'admin' | 'cashier' | 'waiter' | 'kitchen', uid: number): ReturnType<typeof login> => login(page.context(), A, role, uid)
const newProduct = (name: string, base: number, mode: 'unit' | 'service' = 'unit'): number => {
  sql(`INSERT INTO products (business_id,category_id,name,sale_mode,price_per_unit_usd,cost_per_unit_usd,active,updated_at) VALUES (${A},${carta.categoryId},'${name}','${mode}',${base},1,1,NOW(3))`)
  return Number(sql(`SELECT id FROM products WHERE business_id=${A} AND name='${name}'`))
}
const newVariant = (product: number, valor: string, cols: { price?: number; extra?: number; stock: number; active?: boolean }): number => {
  sql(`INSERT INTO product_variants (product_id,tipo,valor,precio_extra,price_usd,stock,is_active,sort_order) VALUES (${product},'personalizado','${valor}',${cols.extra ?? 0},${cols.price ?? 'NULL'},${cols.stock},${cols.active === false ? 0 : 1},0)`)
  return Number(sql(`SELECT id FROM product_variants WHERE product_id=${product} AND valor='${valor}'`))
}
async function openAccount(page: Page): Promise<number> {
  await as(page, 'waiter', waiter)
  const r = await call(page, 'POST', '/api/restaurante/cuentas', { table_id: tables.shift(), guests: 2 })
  expect(r.status()).toBe(201)
  return ((await body(r)).account as { id: number }).id
}
const add = (page: Page, id: number, data: Json): Promise<APIResponse> => call(page, 'POST', `/api/restaurante/cuentas/${id}/items`, { quantity: 1, ...data })
const lastItem = async (page: Page, id: number): Promise<{ subtotal_usd: number; variant_label: string | null; price_per_unit_usd: number }> => {
  const acc = (await body(await call(page, 'GET', `/api/restaurante/cuentas/${id}`))).account as { items: Array<{ subtotal_usd: number; variant_label: string | null; price_per_unit_usd: number }> }
  return acc.items[acc.items.length - 1]
}

test.beforeAll(() => {
  A = ensureBusiness('zzkds-d', true)
  admin = ensureUser(A, 'admin', 'Admin Variantes')
  cashier = ensureUser(A, 'cashier', 'Cajera Variantes')
  waiter = ensureUser(A, 'waiter', 'Maria V')
  cook = ensureUser(A, 'kitchen', 'Cocina Variantes')
  carta = seedCarta(A)
  // Base 5 a propósito: si se cobrara el precio base, el test lo delata.
  ceviche = newProduct('ZZ Ceviche de Cochino', 5)
  v.c100 = newVariant(ceviche, '100gr', { price: 8, stock: 10 })
  v.c200 = newVariant(ceviche, '200gr', { price: 14, stock: 10 })
  v.c300 = newVariant(ceviche, '300gr', { price: 20, stock: 5 })
  v.c400 = newVariant(ceviche, '400gr', { price: 26, stock: 5, active: false })
  camiseta = newProduct('ZZ Camiseta', 10)
  v.camM = newVariant(camiseta, 'M', { extra: 2, stock: 3 })
  // Stock 0 a propósito: el servicio no lleva inventario (se vende igual); el producto de unidad sí (se agota).
  servicio = newProduct('ZZ Clase de cocina', 10, 'service')
  v.clase = newVariant(servicio, 'Grupal', { price: 10, stock: 0 })
  barril = newProduct('ZZ Cerveza de barril', 4)
  v.barril = newVariant(barril, '1 litro', { price: 4, stock: 0 })
  if (!Number(sql(`SELECT COUNT(*) FROM payment_methods WHERE business_id=${A} AND name='ZZ Efectivo USD'`))) {
    sql(`INSERT INTO payment_methods (business_id,name,type,is_active,is_financing) VALUES (${A},'ZZ Efectivo USD','cash',1,0)`)
  }
  pmUsd = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${A} AND name='ZZ Efectivo USD'`))
  sql(`UPDATE cash_registers SET closed_at = UTC_TIMESTAMP(3) WHERE business_id=${A} AND closed_at IS NULL`)
  sql(`INSERT INTO cash_registers (business_id,cashier_id,opening_amount_bs,opening_amount_usd,rate_at_open,opened_at) VALUES (${A},${cashier},0,0,36,UTC_TIMESTAMP(3) - INTERVAL 1 MINUTE)`)
})

test('0 · preparación: mesa y cocina', async ({ page }) => {
  await as(page, 'admin', admin)
  const area = ((await body(await call(page, 'POST', '/api/restaurante/areas', { name: 'Salón' }))).area as { id: number }).id
  // Una mesa por prueba: cada cuenta queda abierta y ocupa la suya.
  for (const label of ['V1', 'V2', 'V3', 'V4', 'V5']) {
    tables.push(((await body(await call(page, 'POST', '/api/restaurante/mesas', { area_id: area, label, capacity: 4 }))).tables as Array<{ id: number }>)[0].id)
  }
  const cocina = ((await body(await call(page, 'POST', '/api/restaurante/estaciones', { name: 'Cocina', warn_min: 10, critical_min: 20 }))).station as { id: number }).id
  expect((await call(page, 'PUT', '/api/restaurante/ruteo', { category_id: carta.categoryId, station_id: null, requires_preparation: true })).status()).toBe(200)
  expect((await call(page, 'PATCH', `/api/restaurante/estaciones/${cocina}`, { user_ids: [cook] })).status()).toBe(200)
})

test('la carta trae las variantes activas con etiqueta, precio y stock (sin la inactiva ni costos)', async ({ page }) => {
  await as(page, 'waiter', waiter)
  const cat = await body(await call(page, 'GET', '/api/restaurante/productos?q=Ceviche'))
  const p = (cat.products as Array<{ variants: Array<{ id: number; label: string; price_usd: number; stock: number }> }>)[0]
  expect(p.variants.map(x => [x.label, x.price_usd, x.stock])).toEqual([['100gr', 8, 10], ['200gr', 14, 10], ['300gr', 20, 5]])
  expect(JSON.stringify(cat)).not.toMatch(/cost/)
})

test('agregar con variante cobra el precio de la variante y guarda la etiqueta', async ({ page }) => {
  const id = await openAccount(page)
  expect((await add(page, id, { product_id: ceviche, variant_id: v.c200, quantity: 2 })).status()).toBe(201)
  const it = await lastItem(page, id)
  expect(it).toMatchObject({ price_per_unit_usd: 14, subtotal_usd: 28, variant_label: '200gr' })
  expect(sql(`SELECT CONCAT(variant_id,'|',variant_label) FROM order_items WHERE order_id=${id}`)).toBe(`${v.c200}|200gr`)
  // Un precio en el cuerpo se descarta.
  expect((await add(page, id, { product_id: ceviche, variant_id: v.c100, price_per_unit_usd: 0.01 })).status()).toBe(201)
  expect((await lastItem(page, id)).price_per_unit_usd).toBe(8)
})

test('variante sin precio propio: precio base + precio_extra (misma regla del POS)', async ({ page }) => {
  const id = await openAccount(page)
  expect((await add(page, id, { product_id: camiseta, variant_id: v.camM })).status()).toBe(201)
  expect((await lastItem(page, id)).price_per_unit_usd).toBe(12)
})

test('producto con variantes sin variant_id da 422; variante ajena, inactiva o en producto sin variantes da 422', async ({ page }) => {
  const id = await openAccount(page)
  const sin = await add(page, id, { product_id: ceviche })
  expect(sin.status()).toBe(422)
  expect((await body(sin)).error).toBe('Elige el tamaño o presentación')
  expect((await add(page, id, { product_id: ceviche, variant_id: v.camM })).status()).toBe(422)   // variante de otro producto
  expect((await add(page, id, { product_id: ceviche, variant_id: v.c400 })).status()).toBe(422)   // inactiva
  expect((await add(page, id, { product_id: carta.pasta, variant_id: v.c100 })).status()).toBe(422) // producto sin variantes
  expect((await add(page, id, { product_id: carta.pasta })).status()).toBe(201)                    // sin variantes: sigue igual
})

test('cocina ve «Ceviche de Cochino · 200gr» y el cobro descuenta el stock de la variante', async ({ page }) => {
  const id = await openAccount(page)
  expect((await add(page, id, { product_id: ceviche, variant_id: v.c200 })).status()).toBe(201)
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/enviar`, {})).status()).toBe(200)
  await as(page, 'kitchen', cook)
  const board = await body(await call(page, 'GET', '/api/restaurante/kds?station=todas'))
  const names = (board.tickets as Array<{ items: Array<{ product_name: string }> }>).flatMap(t => t.items.map(i => i.product_name))
  expect(names).toContain('ZZ Ceviche de Cochino · 200gr')

  await as(page, 'cashier', cashier)
  const stockBefore = Number(sql(`SELECT stock FROM product_variants WHERE id=${v.c200}`))
  const charge = await body(await call(page, 'POST', `/api/restaurante/cuentas/${id}/cobrar`, {}))
  const sale = (charge.sales as Array<{ id: number; total_bs: number }>)[0]
  expect(sql(`SELECT variant_id FROM sale_items WHERE sale_id=${sale.id}`)).toBe(String(v.c200))
  const paid = await call(page, 'PATCH', `/api/sales/${sale.id}/pay`, { payments: [{ payment_method_id: pmUsd, amount_usd: 14, amount_bs: sale.total_bs }] })
  expect(paid.status()).toBe(200)
  expect(Number(sql(`SELECT stock FROM product_variants WHERE id=${v.c200}`))).toBe(stockBefore - 1)
  // El recibo une la etiqueta por variant_id (no se repite en el nombre).
  const ticket = await body(await call(page, 'GET', `/api/sales/${sale.id}/ticket-data`))
  expect(JSON.stringify(ticket)).toContain('"variant_label":"200gr"')
})

test('stock 0: el servicio no lleva inventario (se vende) y el producto con inventario se agota (mismo criterio del POS)', async ({ page }) => {
  await as(page, 'waiter', waiter)
  const flags = async (q: string): Promise<boolean> => ((await body(await call(page, 'GET', `/api/restaurante/productos?q=${encodeURIComponent(q)}`))).products as Array<{ tracks_stock: boolean }>)[0].tracks_stock
  expect(await flags('Clase de cocina')).toBe(false)
  expect(await flags('Cerveza de barril')).toBe(true)
  expect(await flags('Ceviche')).toBe(true)

  // En pantalla: la variante en 0 del servicio se puede elegir y agregar; la del producto con inventario sale "Agotada" y deshabilitada.
  const id = await openAccount(page)
  await page.goto(`/restaurante/cuenta/${id}`)
  const dlg = page.getByRole('dialog')
  await page.getByRole('button', { name: /^Agregar ítem/ }).click()
  await dlg.getByRole('searchbox', { name: 'Buscar producto' }).fill('Clase de cocina')
  await dlg.getByRole('button', { name: /Clase de cocina/ }).click()
  const grupal = dlg.getByRole('radio', { name: /Grupal/ })
  await expect(grupal).toBeEnabled()
  await grupal.click()
  await dlg.getByRole('button', { name: /^Agregar ·/ }).click()
  await expect(page.getByText('Clase de cocina · Grupal').first()).toBeVisible({ timeout: 10_000 })

  await page.getByRole('button', { name: /^Agregar ítem/ }).click()
  await dlg.getByRole('searchbox', { name: 'Buscar producto' }).fill('Cerveza de barril')
  await dlg.getByRole('button', { name: /Cerveza de barril/ }).click()
  const litro = dlg.getByRole('radio', { name: /1 litro/ })
  await expect(litro).toBeDisabled()
  await expect(litro).toContainText('Agotada')
})
