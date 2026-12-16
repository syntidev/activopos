import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, unlinkSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import sharp from 'sharp'
import { sql } from './alta-helpers'
import {
  ADMIN_ID, BASE, BUSINESS_ID as BID, CASHIER_ID, SLUG, apiAs, assertOwnTenant, cashSnapshot, ensureOwnCategory,
  login, purgeCashSince, removeOwnCategory, type CashSnapshot,
} from './d-tenant'

/**
 * Certificación del módulo PRODUCTOS (CLI-C, 2026-12-16). Tenant propio 267 "ZZ D Pruebas" (nunca 33, 55 ni 87).
 * Recorre: crear (UI) con imagen → editar (UI) → ocultar del catálogo (UI) → variantes → venta por peso → favorito (UI)
 * → búsqueda híbrida (UI + API) → stock solo con paid → devolución que repone / no repone → regresión P0 categoría ajena.
 * Todo se verifica contra la DB. Datos "ZZ Cert Prod …", borrados al final (también las fotos en disco).
 */
const TAG = String(Date.now()).slice(-6)
const N = (s: string): string => `ZZ Cert Prod ${s} ${TAG}`
const SKU_JUAN = `R047-${TAG}`
const CAP = 'tests/__capturas__/cert-productos'
const ROOT = path.join(__dirname, '..')
const FOREIGN_BID = 80 // negocio demo de la nube (no 33/55/87): dueño de la categoría "ajena" del caso P0

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 60_000 })

let admin: APIRequestContext
let cashier: APIRequestContext
let snap: CashSnapshot = { register: 0, log: 0, sale: 0 }
let abriCaja = false
let ownCat = 0
let foreignCat = 0
let foto = ''
const id: Record<string, number> = {}
const vid: Record<string, number> = {}
const uploaded: string[] = []

const stock = (pid: number): number =>
  Number(sql(`SELECT COALESCE(SUM(quantity)-SUM(waste),0) FROM inventory_entries WHERE business_id=${BID} AND product_id=${pid} AND entry_type<>'reservation'`))
const stockTalla = (v: number): number => Number(sql(`SELECT stock FROM product_variants WHERE id=${v}`))
const efectivo = (): number => Number(sql(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`))
const rate = (): number => Number(sql(`SELECT rate FROM dollar_rates WHERE is_active=1 AND source='bcv' AND (business_id=${BID} OR business_id IS NULL) ORDER BY business_id IS NULL, id DESC LIMIT 1`))

function cleanup(): void {
  const ids = sql(`SELECT id FROM products WHERE business_id=${BID} AND name LIKE 'ZZ Cert Prod%'`).split('\n').filter(Boolean).join(',')
  if (ids) {
    const s = sql(`SELECT DISTINCT sale_id FROM sale_items WHERE product_id IN (${ids})`).split('\n').filter(Boolean).join(',')
    if (s) {
      sql(`DELETE ri FROM return_items ri JOIN returns r ON r.id=ri.return_id WHERE r.sale_id IN (${s})`)
      sql(`DELETE FROM returns WHERE sale_id IN (${s})`)
      sql(`DELETE FROM sale_payments WHERE sale_id IN (${s})`)
      sql(`DELETE FROM sale_items WHERE sale_id IN (${s})`)
      sql(`DELETE FROM sales WHERE business_id=${BID} AND id IN (${s})`)
    }
    sql(`DELETE FROM inventory_entries WHERE product_id IN (${ids})`)
    sql(`DELETE FROM product_variants WHERE product_id IN (${ids})`)
    sql(`DELETE FROM product_collections WHERE product_id IN (${ids})`)
    sql(`DELETE FROM products WHERE business_id=${BID} AND id IN (${ids})`)
  }
  sql(`DELETE FROM categories WHERE business_id=${FOREIGN_BID} AND name LIKE 'ZZ Cert Ajena%'`)
}

async function crear(data: Record<string, unknown>): Promise<{ id: number; variants: Array<{ id: number; valor: string }> }> {
  const r = await admin.post('/api/products', { data: { is_fixed_price: true, cost_per_unit_usd: 2, ...data } })
  expect(r.status(), await r.text()).toBe(201)
  return ((await r.json()) as { product: { id: number; variants: Array<{ id: number; valor: string }> } }).product
}

async function venta(items: Array<Record<string, unknown>>, status: 'paid' | 'pending' | 'quote', totalUsd: number): Promise<number> {
  const payments = status === 'paid'
    ? [{ payment_method_id: efectivo(), amount_usd: totalUsd, amount_bs: Math.round(totalUsd * rate() * 100) / 100 }]
    : []
  const r = await admin.post('/api/sales', { data: { items, status, origin: 'pos', payments } })
  expect(r.status(), await r.text()).toBe(201)
  return ((await r.json()) as { sale: { id: number } }).sale.id
}

async function shot(page: Page, name: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 600 ? 812 : 900 })
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${CAP}-${name}-${width}.png`, fullPage: false })
}

async function buscarEnListado(page: Page, q: string): Promise<void> {
  const box = page.getByPlaceholder(/Nombre, SKU/).first()
  await box.fill('')
  const resp = page.waitForResponse(r => r.url().includes('/api/products') && r.request().method() === 'GET' && r.url().includes('search='), { timeout: 15_000 }).catch(() => null)
  await box.fill(q)
  await resp
}

test.beforeAll(async () => {
  assertOwnTenant()
  cleanup()
  snap = cashSnapshot()
  admin = await apiAs(ADMIN_ID)
  cashier = await apiAs(CASHIER_ID)
  ownCat = ensureOwnCategory()
  sql(`INSERT INTO categories (business_id, name, active, sort_order, requires_preparation) VALUES (${FOREIGN_BID}, 'ZZ Cert Ajena ${TAG}', 1, 0, 0)`)
  foreignCat = Number(sql(`SELECT id FROM categories WHERE business_id=${FOREIGN_BID} AND name='ZZ Cert Ajena ${TAG}'`))
  if (Number(sql(`SELECT COUNT(*) FROM cash_registers WHERE business_id=${BID} AND closed_at IS NULL`)) === 0) {
    const open = await admin.post('/api/cash/open', { data: { opening_amount_usd: 0, opening_amount_bs: 0, close_notes: 'ZZ cert-productos' } })
    expect(open.status(), await open.text()).toBe(201)
    abriCaja = true
  }
  const dir = mkdtempSync(path.join(tmpdir(), 'cert-prod-'))
  foto = path.join(dir, 'foto.png')
  await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 30, g: 90, b: 200 } } }).png().toFile(foto)
})

test.afterAll(async () => {
  cleanup()
  removeOwnCategory()
  for (const u of uploaded) { const f = path.join(ROOT, u.replace(/^\//, '')); if (existsSync(f)) unlinkSync(f) }
  if (abriCaja && admin) await admin.post('/api/cash/close', { data: { closing_amount_usd: 0, closing_amount_bs: 0, close_notes: 'ZZ cert-productos' } })
  purgeCashSince(snap)
  await admin?.dispose()
  await cashier?.dispose()
})

test('1) crear desde la UI con imagen WebP, stock inicial y visible en catálogo', async ({ page }) => {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/productos/nuevo')
  await page.locator('#np-name').fill(N('Juan'))
  await page.locator('#np-sku').fill(SKU_JUAN)
  await page.getByRole('tab', { name: 'Precio' }).click()
  await page.locator('#np-price').fill('12')
  await page.getByRole('tab', { name: 'Inventario y variantes' }).click()
  await page.locator('#np-stock').fill('20')
  await page.getByRole('tab', { name: 'Imágenes' }).click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Foto 1', exact: true }).click()])
  const up = page.waitForResponse(r => r.url().includes('/api/upload/image') && r.request().method() === 'POST')
  await chooser.setFiles(foto)
  const upRes = await up
  expect(upRes.status()).toBe(201)
  const url = ((await upRes.json()) as { url: string }).url
  uploaded.push(url)
  await page.getByRole('tab', { name: 'Catálogo' }).click()
  await page.locator('#np-category').selectOption(String(ownCat))
  await page.locator('#np-catalog-vis').selectOption('visible')
  await shot(page, 'editor-nuevo', 1280)
  const post = page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Guardar producto' }).click()
  const res = await post
  expect(res.status(), await res.text()).toBe(201)
  id.juan = ((await res.json()) as { product: { id: number } }).product.id
  await page.waitForURL(/\/productos$/)

  expect(url, 'la imagen queda en el almacenamiento del propio negocio y en WebP').toMatch(new RegExp(`^/storage/tenants/${BID}/.+\\.webp$`))
  expect(existsSync(path.join(ROOT, url.replace(/^\//, ''))), 'el archivo existe en disco').toBe(true)
  expect(sql(`SELECT CONCAT_WS('|', name, sku, category_id, catalog_visibility, ROUND(price_per_unit_usd,2)) FROM products WHERE id=${id.juan} AND business_id=${BID}`))
    .toBe(`${N('Juan')}|${SKU_JUAN}|${ownCat}|visible|12.00`)
  expect(sql(`SELECT images FROM products WHERE id=${id.juan}`)).toContain(url)
  expect(stock(id.juan), 'stock inicial 20 en inventory_entries').toBe(20)
  const cat = (await (await pageRequestPublic(page)).json()) as { products: Array<{ id: number }> }
  expect(cat.products.some(p => p.id === id.juan), 'visible en el catálogo público').toBe(true)
})

async function pageRequestPublic(page: Page): Promise<Awaited<ReturnType<APIRequestContext['get']>>> {
  return page.request.get(`/api/catalog/${SLUG}`, { headers: { cookie: '' } })
}

test('2) editar desde la UI: el precio nuevo queda en la DB', async ({ page }) => {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/productos/${id.juan}/editar`)
  await expect(page.locator('#np-name')).toHaveValue(N('Juan'), { timeout: 20_000 })
  await shot(page, 'editor', 1280)
  await shot(page, 'editor', 375)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.getByRole('tab', { name: 'Precio' }).click()
  await page.locator('#np-price').fill('15')
  const patch = page.waitForResponse(r => r.url().endsWith(`/api/products/${id.juan}`) && r.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  expect((await patch).status()).toBe(200)
  await page.waitForURL(/\/productos$/)
  expect(Number(sql(`SELECT price_per_unit_usd FROM products WHERE id=${id.juan}`))).toBe(15)
  expect(stock(id.juan), 'editar el precio no toca el stock').toBe(20)
})

test('3) ocultar del catálogo desde la UI: sale del catálogo público', async ({ page }) => {
  await login(page)
  await page.goto(`/productos/${id.juan}/editar`)
  await expect(page.locator('#np-name')).toHaveValue(N('Juan'), { timeout: 20_000 })
  await page.getByRole('tab', { name: 'Catálogo' }).click()
  await page.locator('#np-catalog-vis').selectOption('hidden')
  const patch = page.waitForResponse(r => r.url().endsWith(`/api/products/${id.juan}`) && r.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  expect((await patch).status()).toBe(200)
  expect(sql(`SELECT catalog_visibility FROM products WHERE id=${id.juan}`)).toBe('hidden')
  const cat = (await (await pageRequestPublic(page)).json()) as { products: Array<{ id: number }> }
  expect(cat.products.some(p => p.id === id.juan), 'oculto: no aparece en el catálogo público').toBe(false)
})

test('4) variantes por talla: alta, editor muestra las tallas y la venta descuenta solo esa talla', async ({ page }) => {
  const t = await crear({
    name: N('Talla'), price_per_unit_usd: 40, has_variants: true, category_id: ownCat,
    variants: ['S', 'M'].map(valor => ({ tipo: 'talla', valor, stock: 5, sku: `ZZCPT${TAG}${valor}` })),
  })
  id.talla = t.id
  for (const v of t.variants) vid[v.valor] = v.id
  expect(Number(sql(`SELECT COUNT(*) FROM product_variants WHERE product_id=${id.talla}`))).toBe(2)

  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/productos/${id.talla}/editar`)
  await expect(page.locator('#np-name')).toHaveValue(N('Talla'), { timeout: 20_000 })
  await page.getByRole('tab', { name: 'Inventario y variantes' }).click()
  const panel = page.getByRole('tabpanel').filter({ hasText: /talla/i }).first()
  await expect(panel).toContainText('S')
  await expect(panel).toContainText('M')
  await shot(page, 'variantes', 1280)
  await shot(page, 'variantes', 375)

  await venta([{ product_id: id.talla, variant_id: vid.M, quantity: 1, sale_mode: 'unit', discount_usd: 0 }], 'paid', 40)
  expect(stockTalla(vid.M)).toBe(4)
  expect(stockTalla(vid.S), 'la otra talla no se toca').toBe(5)
})

test('5) venta por peso: 0.5 kg descuenta 0.5 del stock decimal', async () => {
  id.peso = (await crear({ name: N('Peso'), sale_mode: 'weight', unit_type: 'weight', unit_label: 'kg', unit_step: 0.001, price_per_kg_usd: 8, price_per_unit_usd: null, stock_quantity: 0 })).id
  // stock_quantity del alta es entero; el inventario por peso se carga en kg por /stock
  const s = await admin.post(`/api/products/${id.peso}/stock`, { data: { type: 'entry', quantity: 10.5 } })
  expect(s.status(), await s.text()).toBeLessThan(300)
  expect(stock(id.peso)).toBe(10.5)
  await venta([{ product_id: id.peso, quantity: 0.5, sale_mode: 'weight', discount_usd: 0 }], 'paid', 4)
  expect(stock(id.peso)).toBe(10)
  const v = Number(sql(`SELECT MAX(sale_id) FROM sale_items WHERE product_id=${id.peso}`))
  expect(Number(sql(`SELECT total_usd FROM sales WHERE id=${v}`)), 'qty × precio/kg = 0.5 × 8').toBe(4)
})

test('6) favorito ⭐ desde el listado: queda en la DB', async ({ page }) => {
  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/productos')
  await page.waitForLoadState('networkidle') // la carga inicial sin filtro debe terminar antes de buscar (ver P1 carrera)
  await buscarEnListado(page, N('Juan'))
  const fav = page.getByRole('button', { name: `Favorito del POS: ${N('Juan')}` })
  await expect(fav).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 })
  const patch = page.waitForResponse(r => r.url().includes(`/api/products/${id.juan}`) && r.request().method() === 'PATCH')
  await fav.click()
  expect((await patch).status()).toBe(200)
  await expect(fav).toHaveAttribute('aria-pressed', 'true')
  expect(sql(`SELECT is_favorite FROM products WHERE id=${id.juan}`)).toBe('1')
})

test('7) búsqueda híbrida: "juan 047" (nombre + SKU), acentos y mayúsculas, en UI y API', async ({ page }) => {
  id.cafe = (await crear({ name: N('Café Montaña'), price_per_unit_usd: 3, stock_quantity: 4 })).id
  await login(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/productos')
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(N('Juan')).first()).toBeVisible({ timeout: 15_000 })
  await shot(page, 'listado', 1280)
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.getByText(N('Juan')).first()).toBeVisible({ timeout: 15_000 })
  await shot(page, 'listado', 375)
  await page.setViewportSize({ width: 1280, height: 900 })
  const tabla = page.getByRole('table', { name: 'Lista de productos' })

  await buscarEnListado(page, `juan 047-${TAG}`)
  await expect(tabla).toContainText(N('Juan'), { timeout: 15_000 })
  await expect(tabla).not.toContainText(N('Café Montaña'))
  await page.waitForLoadState('networkidle')
  await expect(tabla).not.toContainText(N('Café Montaña'))
  await shot(page, 'busqueda', 1280)
  await shot(page, 'busqueda', 375)
  await page.setViewportSize({ width: 1280, height: 900 })

  await buscarEnListado(page, `CAFE montana ${TAG}`)
  await expect(tabla).toContainText(N('Café Montaña'), { timeout: 15_000 })
  await expect(tabla).not.toContainText(N('Juan'))

  const api = async (q: string): Promise<number[]> => {
    const r = await admin.get(`/api/products?search=${encodeURIComponent(q)}`)
    expect(r.status()).toBe(200)
    return ((await r.json()) as { products: Array<{ id: number }> }).products.map(p => p.id)
  }
  expect(await api(`juan 047-${TAG}`)).toContain(id.juan)
  expect(await api(`cafe MONTANA ${TAG}`)).toContain(id.cafe)
  expect(await api(`juan montaña ${TAG}`), 'AND entre palabras: nadie tiene "juan" y "montaña"').toHaveLength(0)
  const pos = await cashier.get(`/api/products/search?q=${encodeURIComponent(`montana ${TAG}`)}`)
  expect(((await pos.json()) as { products: Array<{ id: number }> }).products.map(p => p.id), 'mismo criterio en la búsqueda del POS').toContain(id.cafe)
})

test('8) stock: cotización y pendiente NO descuentan; solo paid descuenta', async () => {
  const antes = stock(id.juan)
  await venta([{ product_id: id.juan, quantity: 2, sale_mode: 'unit', discount_usd: 0 }], 'quote', 30)
  expect(stock(id.juan), 'cotización no toca stock').toBe(antes)
  const pend = await venta([{ product_id: id.juan, quantity: 2, sale_mode: 'unit', discount_usd: 0 }], 'pending', 30)
  expect(sql(`SELECT status FROM sales WHERE id=${pend}`)).toBe('pending')
  expect(stock(id.juan), 'ticket abierto (pending) no toca stock').toBe(antes)
  const total = Number(sql(`SELECT total_usd FROM sales WHERE id=${pend}`))
  const pay = await admin.patch(`/api/sales/${pend}/pay`, {
    data: { payments: [{ payment_method_id: efectivo(), amount_usd: total, amount_bs: Math.round(total * rate() * 100) / 100 }] },
  })
  expect(pay.status(), await pay.text()).toBe(200)
  expect(sql(`SELECT status FROM sales WHERE id=${pend}`)).toBe('paid')
  expect(stock(id.juan), 'al pasar a paid descuenta 2').toBe(antes - 2)
  id.ventaJuan = pend
})

test('9) devolución: restores_stock=true repone; restores_stock=false no repone', async () => {
  const sid = id.ventaJuan
  const item = Number(sql(`SELECT id FROM sale_items WHERE sale_id=${sid} AND product_id=${id.juan}`))
  const antes = stock(id.juan)
  const r1 = await admin.post('/api/returns', {
    data: { sale_id: sid, reason: 'cert-productos repone', restores_stock: true, refund_payment_method_id: efectivo(), items: [{ product_id: id.juan, qty: 1, sale_item_id: item }] },
  })
  expect(r1.status(), await r1.text()).toBe(201)
  expect(stock(id.juan), 'repone 1').toBe(antes + 1)
  const r2 = await admin.post('/api/returns', {
    data: { sale_id: sid, reason: 'cert-productos merma', restores_stock: false, refund_payment_method_id: efectivo(), items: [{ product_id: id.juan, qty: 1, sale_item_id: item }] },
  })
  expect(r2.status(), await r2.text()).toBe(201)
  expect(stock(id.juan), 'sin reponer: queda igual').toBe(antes + 1)
  expect(sql(`SELECT status FROM sales WHERE id=${sid}`)).toBe('returned')
})

test('10) P0 regresión: category_id de otro negocio se rechaza (POST y PATCH) y no se filtra', async () => {
  const p = await admin.patch(`/api/products/${id.juan}`, { data: { category_id: foreignCat } })
  expect(p.status(), await p.text()).toBe(422)
  expect(Number(sql(`SELECT category_id FROM products WHERE id=${id.juan}`)), 'la categoría no cambió').toBe(ownCat)
  const c = await admin.post('/api/products', { data: { name: N('Ajena'), price_per_unit_usd: 1, is_fixed_price: true, category_id: foreignCat } })
  expect(c.status(), await c.text()).toBe(422)
  expect(Number(sql(`SELECT COUNT(*) FROM products WHERE business_id=${BID} AND name='${N('Ajena')}'`))).toBe(0)
  const ok = await admin.patch(`/api/products/${id.juan}`, { data: { category_id: ownCat } })
  expect(ok.status(), 'la categoría propia sigue funcionando').toBe(200)
})
