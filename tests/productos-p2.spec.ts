import { test, expect, type APIRequestContext } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, BUSINESS_ID as BID, apiAs, assertOwnTenant, ensureOwnCategory, removeOwnCategory } from './d-tenant'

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
  ownCat = ensureOwnCategory()
  admin = await apiAs()
})

test.afterAll(async () => {
  cleanup()
  removeOwnCategory()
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
