import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import * as XLSX from 'xlsx'
import { sql } from './alta-helpers'
import {
  ADMIN_ID, BASE, BUSINESS_ID as BID, CASHIER_ID, apiAs, assertOwnTenant, cashSnapshot, ensureOwnCategory,
  login, purgeCashSince, removeOwnCategory, tokenFor, type CashSnapshot,
} from './d-tenant'

/**
 * Cierre de la certificación de PRODUCTOS: los 8 P1 + P2-7 (claude/CERTIFICACION_Productos.md).
 * Una prueba por hallazgo, cada una falla sin su fix. P1-4 (combo devuelto / anulado) vive en `npm run test:consistency` (e15).
 * Tenant propio 267 "ZZ D Pruebas" (nunca 33, 55 ni 87). Datos "ZZ P1 …", borrados al final.
 */
const TAG = String(Date.now()).slice(-6)
const N = (s: string): string => `ZZ P1 ${s} ${TAG}`
const CAP = 'tests/__capturas__/productos-p1'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let admin: APIRequestContext
let cashier: APIRequestContext
let snap: CashSnapshot = { register: 0, log: 0, sale: 0 }
let abriCaja = false
let ownCat = 0
const id: Record<string, number> = {}

const stock = (pid: number): number =>
  Number(sql(`SELECT COALESCE(SUM(quantity)-SUM(waste),0) FROM inventory_entries WHERE business_id=${BID} AND product_id=${pid} AND entry_type<>'reservation'`))
const efectivo = (): number => Number(sql(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`))
const rate = (): number => Number(sql(`SELECT rate FROM dollar_rates WHERE is_active=1 AND source='bcv' AND (business_id=${BID} OR business_id IS NULL) ORDER BY business_id IS NULL, id DESC LIMIT 1`))

function cleanup(): void {
  const ids = sql(`SELECT id FROM products WHERE business_id=${BID} AND name LIKE 'ZZ P1 %'`).split('\n').filter(Boolean).join(',')
  if (!ids) return
  const s = sql(`SELECT DISTINCT sale_id FROM sale_items WHERE product_id IN (${ids})`).split('\n').filter(Boolean).join(',')
  if (s) {
    sql(`DELETE ri FROM return_items ri JOIN returns r ON r.id=ri.return_id WHERE r.sale_id IN (${s})`)
    sql(`DELETE FROM returns WHERE sale_id IN (${s})`)
    sql(`DELETE FROM sale_payments WHERE sale_id IN (${s})`)
    sql(`DELETE FROM sale_items WHERE sale_id IN (${s})`)
    sql(`DELETE FROM sales WHERE business_id=${BID} AND id IN (${s})`)
  }
  sql(`DELETE FROM inventory_entries WHERE product_id IN (${ids})`)
  sql(`DELETE FROM product_components WHERE parent_id IN (${ids}) OR component_id IN (${ids})`)
  sql(`DELETE FROM product_variants WHERE product_id IN (${ids})`)
  sql(`DELETE FROM product_collections WHERE product_id IN (${ids})`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND id IN (${ids})`)
}

async function crear(data: Record<string, unknown>): Promise<{ id: number; variants: Array<{ id: number; valor: string }> }> {
  const r = await admin.post('/api/products', { data: { is_fixed_price: true, cost_per_unit_usd: 2, category_id: ownCat, ...data } })
  expect(r.status(), await r.text()).toBe(201)
  return ((await r.json()) as { product: { id: number; variants: Array<{ id: number; valor: string }> } }).product
}

/** Producto por unidad con costo 2 y stock 10 (lo usan P1-2, el editor y el toggle). Se crea una sola vez. */
async function ensureMov(): Promise<number> {
  id.mov ??= (await crear({ name: N('Mov'), price_per_unit_usd: 5, cost_per_unit_usd: 2, stock_quantity: 10 })).id
  return id.mov
}

/** Producto por peso $8/kg con 10.5 kg. La carga va por /stock (no por el alta) para no depender del fix P1-6. */
async function ensurePeso(): Promise<number> {
  if (id.peso) return id.peso
  id.peso = (await crear({ name: N('Peso'), sale_mode: 'weight', unit_type: 'weight', unit_label: 'kg', unit_step: 0.001, price_per_kg_usd: 8, price_per_unit_usd: null })).id
  const s = await admin.post(`/api/products/${id.peso}/stock`, { data: { type: 'entry', quantity: 10.5 } })
  expect(s.status(), await s.text()).toBeLessThan(300)
  return id.peso
}

async function venta(items: Array<Record<string, unknown>>, totalUsd: number): Promise<number> {
  const payments = [{ payment_method_id: efectivo(), amount_usd: totalUsd, amount_bs: Math.round(totalUsd * rate() * 100) / 100 }]
  const r = await admin.post('/api/sales', { data: { items, status: 'paid', origin: 'pos', payments } })
  expect(r.status(), await r.text()).toBe(201)
  return ((await r.json()) as { sale: { id: number } }).sale.id
}

async function abrirListado(page: Page): Promise<void> {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/productos')
  await page.waitForLoadState('networkidle')
}

async function buscar(page: Page, q: string): Promise<void> {
  const box = page.getByPlaceholder(/Nombre, SKU/).first()
  const resp = page.waitForResponse(r => r.url().includes('/api/products?') && r.url().includes('search='), { timeout: 15_000 }).catch(() => null)
  await box.fill(q)
  await resp
}

const fila = (page: Page, name: string) => page.locator('tbody tr', { hasText: name })

test.beforeAll(async () => {
  assertOwnTenant()
  cleanup()
  snap = cashSnapshot()
  admin = await apiAs(ADMIN_ID)
  // Cajero REAL: el rol va en el JWT (apiAs firma siempre 'admin').
  cashier = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await tokenFor(CASHIER_ID, 'cashier')}` } })
  ownCat = ensureOwnCategory()
  if (Number(sql(`SELECT COUNT(*) FROM cash_registers WHERE business_id=${BID} AND closed_at IS NULL`)) === 0) {
    const open = await admin.post('/api/cash/open', { data: { opening_amount_usd: 0, opening_amount_bs: 0, close_notes: 'ZZ productos-p1' } })
    expect(open.status(), await open.text()).toBe(201)
    abriCaja = true
  }
})

test.afterAll(async () => {
  cleanup()
  removeOwnCategory()
  if (abriCaja && admin) await admin.post('/api/cash/close', { data: { closing_amount_usd: 0, closing_amount_bs: 0, close_notes: 'ZZ productos-p1' } })
  purgeCashSince(snap)
  await admin?.dispose()
  await cashier?.dispose()
})

test('P1-1) GET /api/products: el cajero no recibe el costo de las variantes; el admin sí', async () => {
  const p = await crear({ name: N('Var'), price_per_unit_usd: 10, has_variants: true, variants: [
    { tipo: 'talla', valor: 'S', stock: 3, cost_usd: 4 },
  ] })
  id.variantes = p.id
  const q = `/api/products?search=${encodeURIComponent(N('Var'))}`
  type Res = { products: Array<{ id: number; cost_per_unit_usd: number | null; variants: Array<{ cost_usd: number | null }> }> }
  const asCashier = (await (await cashier.get(q)).json()) as Res
  const asAdmin = (await (await admin.get(q)).json()) as Res
  const c = asCashier.products.find(x => x.id === p.id)!
  const a = asAdmin.products.find(x => x.id === p.id)!
  expect(c.cost_per_unit_usd).toBeNull()
  expect(c.variants.map(v => v.cost_usd), 'costo de la talla visto por el cajero').toEqual([null])
  expect(a.variants.map(v => v.cost_usd), 'el admin sí lo ve').toEqual([4])
})

test('P1-2) movimientos solo admin (403 al cajero) y recent sin costo para el cajero', async () => {
  const p = { id: await ensureMov() }
  const movC = await cashier.get(`/api/inventory/product/${p.id}/movements`)
  expect(movC.status(), 'el cajero no ve costo ni proveedor de las entradas').toBe(403)
  const movA = await admin.get(`/api/inventory/product/${p.id}/movements`)
  expect(movA.status()).toBe(200)

  await venta([{ product_id: p.id, quantity: 1, sale_mode: 'unit', discount_usd: 0 }], 5)
  type Recent = { products: Array<{ id: number; cost_per_unit_usd: number | null }> }
  const recC = (await (await cashier.get('/api/products/recent')).json()) as Recent
  const recA = (await (await admin.get('/api/products/recent')).json()) as Recent
  expect(recC.products.find(x => x.id === p.id), 'recent trae el producto vendido').toBeTruthy()
  expect(recC.products.find(x => x.id === p.id)!.cost_per_unit_usd, 'recent: costo redactado al cajero').toBeNull()
  expect(recA.products.find(x => x.id === p.id)!.cost_per_unit_usd).toBe(2)
})

test('P1-3) SheetJS ≥ 0.20.2: la plantilla se descarga, se importa un .xlsx real y el export lo devuelve', async () => {
  const [maj, min, pat] = (XLSX.version as string).split('.').map(Number)
  expect(maj * 10_000 + min * 100 + pat, `xlsx ${XLSX.version} (CVE-2023-30533 / CVE-2024-22363)`).toBeGreaterThanOrEqual(2002)

  const tpl = await admin.get('/api/products/import-excel/template')
  expect(tpl.status()).toBe(200)
  const wb = XLSX.read(await tpl.body())
  expect(wb.SheetNames[0]).toBe('Productos')
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets.Productos, { header: 1 })
  const headers = rows[0] as string[]
  const row = headers.map(h => ({ nombre: N('Excel'), sku: `P1X-${TAG}`, precio_usd: 7.5, costo_usd: 3, stock: 4, categoria: 'ZZ D Cat', tipo_producto: 'simple', modo_venta: 'unidad', unidad: 'und' } as Record<string, unknown>)[h] ?? '')
  const out = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(out, XLSX.utils.aoa_to_sheet([headers, row]), 'Productos')
  const buffer = XLSX.write(out, { type: 'buffer', bookType: 'xlsx' }) as Buffer

  const imp = await admin.post('/api/products/import-excel', {
    multipart: { file: { name: 'p1.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer } },
  })
  expect(imp.status(), await imp.text()).toBe(200)
  const pid = Number(sql(`SELECT id FROM products WHERE business_id=${BID} AND name='${N('Excel')}'`))
  expect(pid, 'el import creó el producto').toBeGreaterThan(0)
  expect(Number(sql(`SELECT price_per_unit_usd FROM products WHERE id=${pid}`))).toBe(7.5)
  expect(stock(pid)).toBe(4)

  const exp = await admin.get('/api/products/export')
  expect(exp.status()).toBe(200)
  const ewb = XLSX.read(await exp.body())
  const erows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ewb.Sheets[ewb.SheetNames[0]])
  expect(erows.some(r => r.nombre === N('Excel')), 'el export trae el producto importado').toBe(true)
})

test('P1-6) por peso: stock inicial decimal y unit_step 0.1 por defecto; por unidad sigue entero', async () => {
  const p = await crear({ name: N('Peso Alta'), sale_mode: 'weight', unit_type: 'weight', unit_label: 'kg', price_per_kg_usd: 8, price_per_unit_usd: null, stock_quantity: 2.5 })
  expect(stock(p.id), 'stock inicial 2.5 kg').toBe(2.5)
  expect(Number(sql(`SELECT unit_step FROM products WHERE id=${p.id}`)), 'unit_step por defecto en peso').toBe(0.1)
  const unidad = await admin.post('/api/products', { data: { name: N('Und'), price_per_unit_usd: 1, is_fixed_price: true, stock_quantity: 2.5 } })
  expect(unidad.status(), 'un producto por unidad no acepta stock decimal').toBe(400)
  const und = await crear({ name: N('Und Ok'), price_per_unit_usd: 1, stock_quantity: 3 })
  expect(Number(sql(`SELECT unit_step FROM products WHERE id=${und.id}`))).toBe(1)
})

test('P1-8b) el alta guarda el precio propio de cada talla en la misma operación', async () => {
  const p = await crear({ name: N('Talla Precio'), price_per_unit_usd: 10, has_variants: true, variants: [
    { tipo: 'talla', valor: 'S', stock: 1, price_usd: 12, divisa_price_usd: 11 },
    { tipo: 'talla', valor: 'M', stock: 1 },
  ] })
  const rows = sql(`SELECT valor, IFNULL(price_usd,'-'), IFNULL(divisa_price_usd,'-') FROM product_variants WHERE product_id=${p.id} ORDER BY valor DESC`)
  expect(rows.split('\n')).toEqual(['S\t12\t11', 'M\t-\t-'])
})

test('P1-5 + P1-8c) listado: precio por kg (no $0.00), Bs en Divisa / Full / Utilidad y la KPI cuenta los de peso', async ({ page }) => {
  // Divisa en el de peso para ver las tres columnas con Bs
  sql(`UPDATE products SET wholesale_price_per_kg_usd=7 WHERE id=${await ensurePeso()}`)
  await abrirListado(page)
  await buscar(page, N('Peso'))
  const row = fila(page, N('Peso')).filter({ hasNotText: 'Alta' })
  await expect(row).toHaveCount(1)
  const full = row.locator('td[data-label="Full / Cashea"]')
  await expect(full).toContainText('$8.00 /kg')
  await expect(full).toContainText('Bs.')
  await expect(row.locator('td[data-label="Divisa"]')).toContainText('Bs.')
  await expect(row.locator('td[data-label="Utilidad"]')).toContainText('$6.00')
  await expect(row.locator('td[data-label="Utilidad"]')).toContainText('Bs.')
  await page.screenshot({ path: `${CAP}-listado-1280.png` })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${CAP}-listado-375.png` })

  // KPI "Estimado de venta" = Σ precio de lista × stock, contando los de peso (precio por kg)
  await page.setViewportSize({ width: 1280, height: 900 })
  await buscar(page, '')
  type P = { price_per_unit_usd: number | null; price_per_kg_usd: number | null; stock: { net_qty: number } }
  const list = ((await (await admin.get('/api/products')).json()) as { products: P[] }).products
  const esperado = list.reduce((t, p) => t + (p.stock.net_qty > 0 ? Number(p.price_per_unit_usd ?? p.price_per_kg_usd ?? 0) * p.stock.net_qty : 0), 0)
  const fmt = '$' + esperado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  await expect(page.getByText('Estimado de venta').locator('xpath=following-sibling::span[1]')).toHaveText(fmt)
})

test('P1-5) editor: precio y utilidad con su equivalente en Bs', async ({ page }) => {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/productos/${await ensureMov()}/editar`)
  await page.getByRole('tab', { name: 'Precio' }).click()
  await expect(page.getByTestId('precio-bs')).toContainText('Bs.')
  await page.locator('#np-wholesale').fill('4.5')
  await expect(page.getByTestId('divisa-input-bs')).toContainText('Bs.')
  // Costo y utilidad viven en "Calcular con el sistema"
  await page.getByLabel('Calcular con el sistema').check({ force: true })
  await expect(page.getByTestId('costo-bs')).toContainText('Bs.')
  await expect(page.getByTestId('utilidad-bs')).toContainText('Bs.')
  await expect(page.getByTestId('divisa-bs')).toContainText('Bs.')
  await page.screenshot({ path: `${CAP}-editor-1280.png` })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${CAP}-editor-375.png` })
})

test('P1-7) búsqueda del listado: la carga inicial lenta no pisa la búsqueda, y el filtro en cliente es instantáneo', async ({ page }) => {
  await crear({ name: N('Dbg Uno'), price_per_unit_usd: 1 })
  await crear({ name: N('Dbg Dos'), price_per_unit_usd: 1 })
  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  // Carrera: la carga SIN filtro tarda 2.5 s y llega después de la búsqueda.
  await page.route(/\/api\/products\?(?!.*search=)/, async route => { await new Promise(r => setTimeout(r, 2500)); await route.continue().catch(() => {}) })
  await page.goto('/productos')
  await buscar(page, N('Dbg Uno'))
  await page.waitForTimeout(3500)
  await expect(fila(page, 'ZZ P1 Dbg')).toHaveCount(1)
  await expect(fila(page, N('Dbg Uno'))).toHaveCount(1)
  await page.unroute(/\/api\/products\?(?!.*search=)/)

  // Instantáneo: con la búsqueda del servidor demorada 4 s, la tabla ya se filtra en cliente.
  await buscar(page, `ZZ P1 Dbg`)
  await expect(fila(page, 'ZZ P1 Dbg')).toHaveCount(2)
  await page.route(/\/api\/products\?.*search=/, async route => { await new Promise(r => setTimeout(r, 4000)); await route.continue().catch(() => {}) })
  await page.getByPlaceholder(/Nombre, SKU/).first().fill(`ZZ P1 Dbg Dos ${TAG}`)
  await expect(fila(page, 'ZZ P1 Dbg'), 'filtrado antes de que responda el servidor').toHaveCount(1, { timeout: 1500 })
  await expect(fila(page, N('Dbg Dos'))).toHaveCount(1)
})

test('P1-8a) el toggle Activo revierte si el PATCH falla (sin fachada)', async ({ page }) => {
  await ensureMov()
  await abrirListado(page)
  await buscar(page, N('Mov'))
  const row = fila(page, N('Mov'))
  const box = row.locator('td[data-label="Activo"] input[type="checkbox"]')
  await expect(box).toBeChecked()
  await page.route(`**/api/products/${id.mov}`, route => route.request().method() === 'PATCH'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'ZZ falla simulada' }) })
    : route.continue())
  await row.locator('td[data-label="Activo"] label').click()
  await expect(page.getByText('ZZ falla simulada')).toBeVisible()
  await expect(box, 'vuelve a activo: el servidor no guardó').toBeChecked()
  expect(sql(`SELECT is_available FROM products WHERE id=${id.mov}`)).toBe('1')
})

test('P2-7) el recibo de un producto por peso dice "0,5 kg × nombre"', async () => {
  const saleId = await venta([{ product_id: await ensurePeso(), quantity: 0.5, sale_mode: 'weight', discount_usd: 0 }], 4)
  const html = await (await admin.get(`/api/sales/${saleId}/ticket`)).text()
  expect(html).toContain('0,5 kg &times; ZZ P1 Peso')
})
