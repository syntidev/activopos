import { request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from '../alta-helpers'

/**
 * Tenant PROPIO del Modo Caja restaurante: "ZZ Caja Pruebas" (slug zzcaja-pruebas). Nunca toca los negocios 33, 55, 87
 * ni el 267 de CLI-D: se crea por SQL si falta (idempotente) y todo lo que el spec escribe vive en él.
 */
export const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
export const SLUG = 'zzcaja-pruebas'
const NAME = 'ZZ Caja Pruebas'
const ADMIN_EMAIL = 'zzcaja-admin@example.test'

const one = (q: string): string => sql(q).split('\n')[0] ?? ''

export interface CajaTenant { businessId: number; adminId: number }

export function ensureCajaTenant(): CajaTenant {
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT '${NAME}', 'zzcaja@example.test', '${SLUG}', 0, '${NAME}', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${SLUG}')`)
  const businessId = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  assertCajaTenant(businessId)
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${businessId}, 'ZZ Caja Admin', '${ADMIN_EMAIL}', '!no-login', 'admin', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${ADMIN_EMAIL}')`)
  const adminId = Number(one(`SELECT id FROM users WHERE email='${ADMIN_EMAIL}'`))
  sql(`INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
       SELECT ${businessId}, v.name, v.type, 1, 0, v.ord FROM (
         SELECT 'Efectivo USD' AS name, 'cash' AS type, 1 AS ord UNION ALL SELECT 'Pago Móvil', 'transfer', 2
       ) v WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id=${businessId})`)
  return { businessId, adminId }
}

export function assertCajaTenant(businessId: number): void {
  const name = one(`SELECT name FROM businesses WHERE id=${businessId}`)
  if (!name.startsWith('ZZ Caja')) throw new Error(`El negocio ${businessId} ("${name}") no es el tenant de pruebas ZZ Caja: no se escribe en él`)
}

/** settings del tenant: modo cuentas + sinónimo del negocio "beff" = "beef". */
export function setModo(businessId: number, activo: boolean): void {
  assertCajaTenant(businessId)
  const settings = JSON.stringify({ pos_modo_cuentas: activo, search_synonyms: [['beff', 'beef']] })
  sql(`UPDATE businesses SET settings='${settings}' WHERE id=${businessId}`)
}

async function token(t: CajaTenant): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId: t.adminId, businessId: t.businessId, role: 'admin', name: 'ZZ Caja Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}

export async function loginCaja(page: Page, t: CajaTenant): Promise<void> {
  await page.context().addCookies([{ name: 'activopos_session', value: await token(t), url: BASE }])
}

export async function apiCaja(t: CajaTenant): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(t)}` } })
}

/** Borra TODO lo transaccional del tenant (es solo de pruebas): ventas, pedidos, cajas, bitácora, productos y categorías. */
export function purgeCajaTenant(businessId: number): void {
  assertCajaTenant(businessId)
  const sales = sql(`SELECT id FROM sales WHERE business_id=${businessId}`).split('\n').filter(Boolean)
  if (sales.length > 0) {
    const l = sales.join(',')
    sql(`DELETE FROM sale_payments WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sale_abonos WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sale_items WHERE sale_id IN (${l})`)
    sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${businessId}`)
    sql(`DELETE FROM sales WHERE business_id=${businessId}`)
  }
  const orders = sql(`SELECT id FROM orders WHERE business_id=${businessId}`).split('\n').filter(Boolean)
  if (orders.length > 0) sql(`DELETE FROM order_items WHERE order_id IN (${orders.join(',')})`)
  sql(`DELETE FROM orders WHERE business_id=${businessId}`)
  sql(`DELETE FROM cash_movements WHERE business_id=${businessId}`)
  sql(`DELETE FROM cash_registers WHERE business_id=${businessId}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${businessId}`)
  sql(`DELETE FROM notifications WHERE business_id=${businessId}`)
  const prods = sql(`SELECT id FROM products WHERE business_id=${businessId}`).split('\n').filter(Boolean)
  if (prods.length > 0) {
    const l = prods.join(',')
    sql(`DELETE FROM inventory_entries WHERE product_id IN (${l})`)
    sql(`DELETE FROM product_variants WHERE product_id IN (${l})`)
    sql(`DELETE FROM product_collections WHERE product_id IN (${l})`)
    sql(`DELETE FROM products WHERE business_id=${businessId}`)
  }
  sql(`DELETE FROM categories WHERE business_id=${businessId}`)
}

export interface Menu { smash: number; beef: number; extra: number; coca: number; papas: number }

/** Menú de hamburguesería: 2 platos, bebida, acompañante y un producto "Extra" con variantes Huevo y Queso. */
export async function seedMenu(api: APIRequestContext, businessId: number): Promise<Menu> {
  const cat = (name: string, orden: number): number => {
    sql(`INSERT INTO categories (business_id, name, sort_order, active) VALUES (${businessId}, '${name}', ${orden}, 1)`)
    return Number(one(`SELECT MAX(id) FROM categories WHERE business_id=${businessId} AND name='${name}'`))
  }
  const hamb = cat('Hamburguesas', 1)
  const beb = cat('Bebidas', 2)
  const acomp = cat('Acompañantes', 3)
  const extras = cat('Extras', 4)
  const crear = async (data: Record<string, unknown>): Promise<number> => {
    const r = await api.post('/api/products', { data: { cost_per_unit_usd: 1, stock_quantity: 200, ...data } })
    if (r.status() !== 201) throw new Error(`No se creó ${String(data.name)}: ${r.status()} ${await r.text()}`)
    const body = await r.json() as { product?: { id: number } }
    if (!body.product) throw new Error('Respuesta sin producto')
    return body.product.id
  }
  const smash = await crear({ name: 'Smash Burger', price_per_unit_usd: 8, category_id: hamb })
  const beef = await crear({ name: 'Beef Burger', price_per_unit_usd: 9.5, category_id: hamb })
  const coca = await crear({ name: 'Coca Cola', price_per_unit_usd: 2, category_id: beb })
  const papas = await crear({ name: 'Papas Rústicas', price_per_unit_usd: 3.5, category_id: acomp })
  const extra = await crear({
    name: 'Extra', price_per_unit_usd: 0, category_id: extras, has_variants: true,
    variants: [{ tipo: 'personalizado', valor: 'Huevo', precio_extra: 1, stock: 200 }, { tipo: 'personalizado', valor: 'Queso', precio_extra: 1.5, stock: 200 }],
  })
  return { smash, beef, extra, coca, papas }
}

/** Pedido web del catálogo en "received" sin pago: debe salir en "Por cobrar". */
export function seedPedidoWeb(businessId: number, productId: number): string {
  const numero = `ZZW-${Date.now() % 100000}`
  sql(`INSERT INTO orders (business_id, order_number, status, origin, client_name, client_phone, payment_kind, total_usd, total_bs, rate_used, send_to_kds, created_at, updated_at)
       VALUES (${businessId}, '${numero}', 'received', 'catalog', 'Lucía Web', '04145550000', 'bs', 8.00, 320.00, 40.0000, 0, NOW(3), NOW(3))`)
  const id = Number(one(`SELECT id FROM orders WHERE order_number='${numero}' AND business_id=${businessId}`))
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, course) VALUES (${id}, ${productId}, 'Smash Burger', 1, 8, 8, 1)`)
  return numero
}
