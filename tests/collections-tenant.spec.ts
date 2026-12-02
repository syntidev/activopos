import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { ownBusiness } from './helpers/own-business'

/**
 * GET /api/products/[id]/collections debe verificar que el producto es del tenant ANTES de leer ProductCollection (que no tiene
 * business_id): un producto de otro negocio responde 404, no sus colecciones.
 *
 * Tenant propio ZZA (CLI-A = 216): crea un producto, una colección y su enlace con prefijo 'ZZA Col' y los borra al final.
 * Del otro tenant SOLO se lee un id (SELECT) y se hace GET/POST que deben dar 404: nunca se escribe en datos ajenos.
 * E2E_BASE_URL obligatoria (servidor de ESTA carpeta).
 */
const BASE = process.env.E2E_BASE_URL ?? ''
if (!BASE) throw new Error('collections-tenant.spec: falta E2E_BASE_URL (servidor de ESTA carpeta, p. ej. http://localhost:3001).')
const { businessId: BID, adminId: ADMIN, cashierId: CASHIER } = ownBusiness()
const TAG = `ZZA Col ${String(Date.now()).slice(-6)}`

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let admin: APIRequestContext
let cashier: APIRequestContext
let ownProduct = 0
let ownCollection = 0
let foreignProduct = 0

const ctx = async (userId: number, role: string) => {
  const jwt = await new SignJWT({ userId, businessId: BID, role, name: 'ZZA Col' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${jwt}` } })
}

test.beforeAll(async () => {
  admin = await ctx(ADMIN, 'admin')
  cashier = await ctx(CASHIER, 'cashier')
  // Producto de OTRO negocio que tenga colecciones enlazadas (solo lectura): es el caso que antes filtraba datos.
  foreignProduct = Number(sql(`SELECT COALESCE(MIN(pc.product_id),0) FROM product_collections pc JOIN products p ON p.id=pc.product_id WHERE p.business_id<>${BID}`))
  expect(foreignProduct, 'la base necesita un producto ajeno con colecciones para esta prueba').toBeGreaterThan(0)
  sql(`INSERT INTO products (business_id, name, updated_at) VALUES (${BID}, '${TAG}', NOW(3))`)
  ownProduct = Number(sql(`SELECT id FROM products WHERE business_id=${BID} AND name='${TAG}'`))
  sql(`INSERT INTO collections (business_id, name, slug) VALUES (${BID}, '${TAG}', 'zza-col-${TAG.slice(-6)}')`)
  ownCollection = Number(sql(`SELECT id FROM collections WHERE business_id=${BID} AND name='${TAG}'`))
  sql(`INSERT INTO product_collections (product_id, collection_id) VALUES (${ownProduct}, ${ownCollection})`)
})

test.afterAll(async () => {
  sql(`DELETE FROM product_collections WHERE product_id=${ownProduct} AND collection_id=${ownCollection}`)
  sql(`DELETE FROM collections WHERE id=${ownCollection} AND business_id=${BID} AND name='${TAG}'`)
  sql(`DELETE FROM products WHERE id=${ownProduct} AND business_id=${BID} AND name='${TAG}'`)
  await admin.dispose()
  await cashier.dispose()
})

test('GET de un producto de otro tenant → 404 (admin y cajero), sin colecciones', async () => {
  for (const who of [admin, cashier]) {
    const r = await who.get(`/api/products/${foreignProduct}/collections`)
    expect(r.status()).toBe(404)
    expect(await r.json()).not.toHaveProperty('collection_ids')
  }
})

test('GET de un id inexistente → 404', async () => {
  expect((await admin.get('/api/products/999999999/collections')).status()).toBe(404)
})

test('un cajero propio sigue funcionando: GET de su producto → 200 con sus colecciones', async () => {
  const r = await cashier.get(`/api/products/${ownProduct}/collections`)
  expect(r.status()).toBe(200)
  expect((await r.json()).collection_ids).toEqual([ownCollection])
})

test('POST sigue igual: producto ajeno → 404 (admin), cajero propio → 403', async () => {
  expect((await admin.post(`/api/products/${foreignProduct}/collections`, { data: { collection_ids: [] } })).status()).toBe(404)
  expect((await cashier.post(`/api/products/${ownProduct}/collections`, { data: { collection_ids: [] } })).status()).toBe(403)
})
