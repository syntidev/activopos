import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { readFileSync } from 'fs'
import path from 'path'
import { sql } from './alta-helpers'
import {
  BASE, BUSINESS_ID as BID, apiAs, assertOwnTenant, cashSnapshot, ensureOwnCategory, login, purgeCashSince, removeOwnCategory, type CashSnapshot,
} from './d-tenant'
import { layoutSaleTicket, renderPreview } from '../src/lib/printing/escpos'
import type { ThermalTicketData } from '../src/types/thermal'

/**
 * Cierre de los P2 de la certificación de PRODUCTOS (claude/CERTIFICACION_Productos.md, sección P2).
 * Una prueba por punto; cada una falla sin su fix. Tenant propio 267 "ZZ D Pruebas" (nunca 33, 55 ni 87).
 * Datos "ZZ P2 …", borrados al final.
 */
const TAG = String(Date.now()).slice(-6)
const N = (s: string): string => `ZZ P2 ${s} ${TAG}`
const FOTO = `/storage/tenants/${BID}/products/zz-p2.webp`

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let admin: APIRequestContext
let ownCat = 0
let snap: CashSnapshot = { register: 0, log: 0, sale: 0 }
let abriCaja = false

function cleanup(): void {
  const ids = sql(`SELECT id FROM products WHERE business_id=${BID} AND name LIKE 'ZZ P2 %'`).split('\n').filter(Boolean).join(',')
  if (ids) {
    const s = sql(`SELECT DISTINCT sale_id FROM sale_items WHERE product_id IN (${ids})`).split('\n').filter(Boolean).join(',')
    if (s) {
      sql(`DELETE FROM sale_payments WHERE sale_id IN (${s})`)
      sql(`DELETE FROM sale_items WHERE sale_id IN (${s})`)
      sql(`DELETE FROM sales WHERE business_id=${BID} AND id IN (${s})`)
    }
    sql(`DELETE FROM inventory_entries WHERE product_id IN (${ids})`)
    sql(`DELETE FROM product_variants WHERE product_id IN (${ids})`)
    sql(`DELETE FROM products WHERE business_id=${BID} AND id IN (${ids})`)
  }
  sql(`DELETE FROM categories WHERE business_id=${BID} AND name LIKE 'ZZ P2 %'`)
}

async function crear(data: Record<string, unknown>): Promise<number> {
  const r = await admin.post('/api/products', { data: { is_fixed_price: true, cost_per_unit_usd: 2, price_per_unit_usd: 5, category_id: ownCat, ...data } })
  expect(r.status(), await r.text()).toBe(201)
  return ((await r.json()) as { product: { id: number } }).product.id
}

test.beforeAll(async () => {
  assertOwnTenant()
  cleanup()
  snap = cashSnapshot()
  ownCat = ensureOwnCategory()
  admin = await apiAs()
})

test.afterAll(async () => {
  cleanup()
  removeOwnCategory()
  if (abriCaja && admin) await admin.post('/api/cash/close', { data: { closing_amount_usd: 0, closing_amount_bs: 0, close_notes: 'ZZ productos-p2' } })
  purgeCashSince(snap)
  await admin?.dispose()
})

test('P2-1) fotos solo del negocio (máx. 6, ≤300) y color de categoría hex', async () => {
  // POST: URL externa, ruta de otro negocio, 7 fotos y ruta >300 → 422 con issues.
  for (const images of [
    ['https://evil.example/p.gif'],
    ['/storage/tenants/1/products/x.webp'],
    [`/storage/tenants/${BID}/../1/x.webp`],
    Array.from({ length: 7 }, (_, i) => `/storage/tenants/${BID}/products/${i}.webp`),
    [`/storage/tenants/${BID}/${'a'.repeat(300)}.webp`],
  ]) {
    const r = await admin.post('/api/products', { data: { name: N('Foto mala'), price_per_unit_usd: 5, images } })
    expect(r.status(), JSON.stringify(images).slice(0, 80)).toBe(422)
    expect(((await r.json()) as { issues: unknown[] }).issues.length).toBeGreaterThan(0)
  }
  expect(sql(`SELECT COUNT(*) FROM products WHERE business_id=${BID} AND name='${N('Foto mala')}'`)).toBe('0')

  // Ruta propia → 201; PATCH con URL externa → 422 y la foto no cambia; conservar la que ya tenía → 200.
  const id = await crear({ name: N('Foto'), images: [FOTO] })
  const mala = await admin.patch(`/api/products/${id}`, { data: { images: [FOTO, 'https://evil.example/p.gif'] } })
  expect(mala.status()).toBe(422)
  expect(sql(`SELECT images FROM products WHERE id=${id}`)).toBe(JSON.stringify([FOTO]))
  // Un dato viejo ya guardado (p. ej. foto de demo) no bloquea editar el resto.
  sql(`UPDATE products SET images='["https://images.example/demo.jpg"]' WHERE id=${id}`)
  const vieja = await admin.patch(`/api/products/${id}`, { data: { name: N('Foto 2'), images: ['https://images.example/demo.jpg'] } })
  expect(vieja.status(), await vieja.text()).toBe(200)

  // Categoría: color no hex → 400 en POST y PATCH; image_url externa → 422.
  const cp = await admin.post('/api/categories', { data: { name: N('Cat'), color: 'red' } })
  expect(cp.status()).toBe(400)
  const ok = await admin.post('/api/categories', { data: { name: N('Cat'), color: '#112233' } })
  expect(ok.status()).toBe(201)
  const catId = ((await ok.json()) as { category: { id: number } }).category.id
  const color = await admin.patch(`/api/categories/${catId}`, { data: { color: 'javascript:alert(1)' } })
  expect(color.status()).toBe(400)
  const img = await admin.patch(`/api/categories/${catId}`, { data: { image_url: 'https://evil.example/c.png' } })
  expect(img.status()).toBe(422)
  const imgOk = await admin.patch(`/api/categories/${catId}`, { data: { image_url: `/storage/tenants/${BID}/categories/c.webp`, color: '#AABBCC' } })
  expect(imgOk.status(), await imgOk.text()).toBe(200)
  expect(sql(`SELECT CONCAT(color,' ',image_url) FROM categories WHERE id=${catId}`)).toBe(`#AABBCC /storage/tenants/${BID}/categories/c.webp`)
})

test('P2-2) topes Zod: precio, stock, sort_order y notes fuera de rango → validación, nunca 500', async () => {
  const id = await crear({ name: N('Topes'), stock_quantity: 3 })
  const antes = sql(`SELECT COUNT(*) FROM inventory_entries WHERE product_id=${id}`)

  // El caso de la certificación: quantity 1e20 daba 500.
  const big = await admin.post(`/api/products/${id}/stock`, { data: { type: 'entry', quantity: 1e20 } })
  expect(big.status()).toBe(422)
  expect(((await big.json()) as { issues: unknown[] }).issues.length).toBeGreaterThan(0)
  expect((await admin.post(`/api/products/${id}/stock`, { data: { type: 'adjust', quantity: -1_000_001 } })).status()).toBe(422)
  expect((await admin.post(`/api/products/${id}/stock`, { data: { type: 'entry', quantity: 1, cost_per_unit: 2e6 } })).status()).toBe(422)
  expect(sql(`SELECT COUNT(*) FROM inventory_entries WHERE product_id=${id}`), 'ningún movimiento fuera de rango').toBe(antes)

  // Producto: cada campo fuera de rango → 400 (Zod), no 200 ni 500.
  for (const data of [
    { price_per_unit_usd: 1_000_001 }, { cost_per_unit_usd: 1e20 }, { wholesale_price_usd: 2e6 },
    { stock_quantity: 1_000_001 }, { min_stock: 1e9 }, { sort_order: 100_001 }, { sort_order: -1 }, { notes: 'x'.repeat(501) },
  ]) {
    const r = await admin.patch(`/api/products/${id}`, { data })
    expect(r.status(), JSON.stringify(data).slice(0, 60)).toBe(400)
  }
  expect((await admin.post('/api/products', { data: { name: N('Topes alta'), price_per_unit_usd: 1e20 } })).status()).toBe(400)
  expect((await admin.post('/api/products', { data: { name: N('Topes alta'), price_per_unit_usd: 5, notes: 'x'.repeat(501) } })).status()).toBe(400)
  expect((await admin.post('/api/categories', { data: { name: N('Cat orden'), sort_order: 1e9 } })).status()).toBe(400)

  // Límites exactos sí pasan.
  const borde = await admin.patch(`/api/products/${id}`, { data: { price_per_unit_usd: 1_000_000, sort_order: 100_000, notes: 'x'.repeat(500) } })
  expect(borde.status(), await borde.text()).toBe(200)
  expect(sql(`SELECT CONCAT(CAST(price_per_unit_usd AS UNSIGNED),' ',sort_order) FROM products WHERE id=${id}`)).toBe('1000000 100000')
})

test('P2-3) ajustes de stock concurrentes: el existente final es uno de los pedidos (producto y variante)', async () => {
  const net = (pid: number): number =>
    Number(sql(`SELECT COALESCE(SUM(quantity)-SUM(waste),0) FROM inventory_entries WHERE product_id=${pid} AND entry_type<>'reservation'`))
  const metas = Array.from({ length: 8 }, (_, i) => 20 + i * 7)

  // Producto sin variantes: 8 ediciones a la vez con existencias distintas. Leer y escribir en transacciones
  // separadas sumaba deltas calculados sobre la misma lectura vieja (p. ej. 10 → 20 y 10 → 27 = 37).
  const pid = await crear({ name: N('Ajuste'), stock_quantity: 10 })
  const rs = await Promise.all(metas.map(m => admin.patch(`/api/products/${pid}`, { data: { stock_quantity: m } })))
  for (const r of rs) expect(r.status()).toBe(200)
  expect(metas, `stock final ${net(pid)}`).toContain(net(pid))

  // Variante: el stock de la fila y la suma de movimientos deben coincidir.
  const r = await admin.post('/api/products', { data: {
    name: N('Ajuste var'), price_per_unit_usd: 5, category_id: ownCat, has_variants: true,
    variants: [{ tipo: 'talla', valor: 'S', stock: 5 }],
  } })
  expect(r.status(), await r.text()).toBe(201)
  const p = ((await r.json()) as { product: { id: number; variants: Array<{ id: number }> } }).product
  const vid = p.variants[0].id
  const rv = await Promise.all(metas.map(m => admin.patch(`/api/products/${p.id}/variants/${vid}`, { data: { stock: m } })))
  for (const x of rv) expect(x.status()).toBe(200)
  const fila = Number(sql(`SELECT stock FROM product_variants WHERE id=${vid}`))
  expect(metas).toContain(fila)
  expect(net(p.id), 'movimientos = stock de la variante').toBe(fila)
})

test('P2-6) search?limit=abc usa el valor por defecto (no una lista vacía)', async () => {
  await crear({ name: N('Buscable'), stock_quantity: 1 })
  const q = encodeURIComponent(N('Buscable'))
  const nombres = async (limit: string): Promise<string[]> => {
    const r = await admin.get(`/api/products/search?q=${q}&limit=${limit}`)
    expect(r.status()).toBe(200)
    return ((await r.json()) as { products: Array<{ name: string }> }).products.map(p => p.name)
  }
  for (const limit of ['abc', '', '-5', '0']) expect(await nombres(limit), `limit=${limit}`).toContain(N('Buscable'))
  expect(await nombres('1')).toHaveLength(1)
})

test('P2-7) producto por peso: el ticket HTML y el ESC/POS dicen "0,5 kg × nombre"', async () => {
  if (Number(sql(`SELECT COUNT(*) FROM cash_registers WHERE business_id=${BID} AND closed_at IS NULL`)) === 0) {
    const open = await admin.post('/api/cash/open', { data: { opening_amount_usd: 0, opening_amount_bs: 0 } })
    expect(open.status(), await open.text()).toBe(201)
    abriCaja = true
  }
  const pid = await crear({
    name: N('Queso'), sale_mode: 'weight', unit_type: 'weight', unit_label: 'kg', unit_step: 0.001,
    price_per_kg_usd: 8, price_per_unit_usd: null,
  })
  expect((await admin.post(`/api/products/${pid}/stock`, { data: { type: 'entry', quantity: 10.5 } })).status()).toBe(201)
  const efectivo = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`))
  const rate = Number(sql(`SELECT rate FROM dollar_rates WHERE is_active=1 AND source='bcv' AND (business_id=${BID} OR business_id IS NULL) ORDER BY business_id IS NULL, id DESC LIMIT 1`))
  const v = await admin.post('/api/sales', { data: {
    items: [{ product_id: pid, quantity: 0.5, sale_mode: 'weight', discount_usd: 0 }], status: 'paid', origin: 'pos',
    payments: [{ payment_method_id: efectivo, amount_usd: 4, amount_bs: Math.round(4 * rate * 100) / 100 }],
  } })
  expect(v.status(), await v.text()).toBe(201)
  const saleId = ((await v.json()) as { sale: { id: number } }).sale.id

  const html = await (await admin.get(`/api/sales/${saleId}/ticket`)).text()
  expect(html).toContain(`0,5 kg &times; ${N('Queso')}`)

  const data = (await (await admin.get(`/api/sales/${saleId}/ticket-data`)).json()) as { ticket: ThermalTicketData }
  expect(data.ticket.sale.items[0].unit_label).toBe('kg')
  for (const paper of ['58mm', '80mm'] as const) {
    const txt = renderPreview(layoutSaleTicket(data.ticket, paper), paper)
    expect(txt.replace(/\s+/g, ' '), paper).toContain(`0.5 kg x ${N('Queso')}`)
  }
})

test('P2-10) los tipos del listado, editar y ProductModal viven en src/types/products.ts', () => {
  const leer = (f: string): string => readFileSync(path.join(__dirname, '..', f), 'utf8')
  // Declaraciones de tipo locales (interface X / type X =), sin contar re-exports `export type { … } from`.
  const locales = (f: string): string[] =>
    [...leer(f).matchAll(/^\s*(?:export\s+)?(?:interface\s+(\w+)|type\s+(\w+)\s*[=<])/gm)].map(m => m[1] ?? m[2])
  expect(locales('src/app/(dashboard)/productos/page.tsx')).toEqual([])
  expect(locales('src/app/(dashboard)/productos/[id]/editar/page.tsx')).toEqual([])
  // Las props del componente se quedan con el componente.
  expect(locales('src/components/products/ProductModal.tsx')).toEqual(['ProductModalProps'])
  const tipos = leer('src/types/products.ts')
  for (const t of ['ProductFormData', 'EditableProduct', 'ModalCategory', 'ProductVariantInput', 'ProductListItem', 'ProductListCategory', 'ProductCollectionOption']) {
    expect(tipos, t).toMatch(new RegExp(`export (interface|type) ${t}\\b`))
  }
})

test('P2-11) listado, editar y nuevo avisan con Toast cuando una carga falla', async ({ page }) => {
  await login(page)
  const falla = (p: Page, url: string | RegExp): Promise<void> =>
    p.route(url, r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"ZZ falla"}' }))

  // Listado: productos y categorías.
  await falla(page, /\/api\/products\?/)
  await falla(page, '**/api/products/categories')
  await page.goto('/productos')
  await expect(page.getByText('No se pudo cargar la lista de productos', { exact: false }).first()).toBeVisible()
  await expect(page.getByText('No se pudieron cargar las categorías.').first()).toBeVisible()
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // Editar: colecciones (antes se veía la sección vacía sin explicación).
  const id = await crear({ name: N('Editar aviso') })
  await falla(page, '**/api/collections')
  await page.goto(`/productos/${id}/editar`)
  await expect(page.getByText('No se pudieron cargar las colecciones de este producto.').first()).toBeVisible()
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // Nuevo: verificación del plan y categorías.
  await falla(page, '**/api/plan/check')
  await falla(page, '**/api/products/categories')
  await page.goto('/productos/nuevo')
  await expect(page.getByText('No se pudo verificar el plan del catálogo', { exact: false }).first()).toBeVisible()
  await expect(page.getByText('No se pudieron cargar las categorías.').first()).toBeVisible()
})
