import { request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from '../alta-helpers'

/**
 * Tenant PROPIO de la pestaña Favoritos del POS: "ZZ Favoritos Pruebas" (slug zzfav-pruebas). Nunca toca los negocios
 * 33, 55, 87 ni otros tenants ZZ: se crea por SQL si falta (idempotente) y todo lo que el spec escribe vive en él.
 */
export const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const SLUG = 'zzfav-pruebas'
const NAME = 'ZZ Favoritos Pruebas'
const ADMIN_EMAIL = 'zzfav-admin@example.test'
const CAJERO_EMAIL = 'zzfav-cajero@example.test'

const one = (q: string): string => sql(q).split('\n')[0] ?? ''

export interface FavTenant { businessId: number; adminId: number; cajeroId: number }

export function ensureFavTenant(): FavTenant {
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT '${NAME}', 'zzfav@example.test', '${SLUG}', 0, '${NAME}', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${SLUG}')`)
  const businessId = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  assertFavTenant(businessId)
  for (const [email, nombre, rol] of [[ADMIN_EMAIL, 'ZZ Fav Admin', 'admin'], [CAJERO_EMAIL, 'ZZ Fav Cajera', 'cashier']]) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${businessId}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  }
  sql(`INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
       SELECT ${businessId}, 'Efectivo USD', 'cash', 1, 0, 1 FROM DUAL
       WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id=${businessId})`)
  return {
    businessId,
    adminId:  Number(one(`SELECT id FROM users WHERE email='${ADMIN_EMAIL}'`)),
    cajeroId: Number(one(`SELECT id FROM users WHERE email='${CAJERO_EMAIL}'`)),
  }
}

export function assertFavTenant(businessId: number): void {
  const name = one(`SELECT name FROM businesses WHERE id=${businessId}`)
  if (!name.startsWith('ZZ Favoritos')) throw new Error(`El negocio ${businessId} ("${name}") no es el tenant de pruebas ZZ Favoritos: no se escribe en él`)
}

export function setSettings(businessId: number, settings: Record<string, unknown>): void {
  assertFavTenant(businessId)
  sql(`UPDATE businesses SET settings='${JSON.stringify(settings)}' WHERE id=${businessId}`)
}

async function token(t: FavTenant, rol: 'admin' | 'cashier'): Promise<string> {
  assertFavTenant(t.businessId)
  const userId = rol === 'admin' ? t.adminId : t.cajeroId
  return new SignJWT({ userId, businessId: t.businessId, role: rol, name: rol === 'admin' ? 'ZZ Fav Admin' : 'ZZ Fav Cajera' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}

export async function loginFav(page: Page, t: FavTenant, rol: 'admin' | 'cashier' = 'admin'): Promise<void> {
  await page.context().clearCookies()
  await page.context().addCookies([{ name: 'activopos_session', value: await token(t, rol), url: BASE }])
}

export async function apiFav(t: FavTenant, rol: 'admin' | 'cashier' = 'admin'): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(t, rol)}` } })
}

/** Borra TODO lo transaccional del tenant (es solo de pruebas). */
export function purgeFavTenant(businessId: number): void {
  assertFavTenant(businessId)
  const sales = sql(`SELECT id FROM sales WHERE business_id=${businessId}`).split('\n').filter(Boolean)
  if (sales.length > 0) {
    const l = sales.join(',')
    const rets = sql(`SELECT id FROM returns WHERE sale_id IN (${l})`).split('\n').filter(Boolean)
    if (rets.length > 0) sql(`DELETE FROM return_items WHERE return_id IN (${rets.join(',')})`)
    sql(`DELETE FROM returns WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sale_payments WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sale_abonos WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sale_items WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sales WHERE business_id=${businessId}`)
  }
  sql(`DELETE FROM cash_movements WHERE business_id=${businessId}`)
  sql(`DELETE FROM cash_registers WHERE business_id=${businessId}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${businessId}`)
  sql(`DELETE FROM notifications WHERE business_id=${businessId}`)
  const prods = sql(`SELECT id FROM products WHERE business_id=${businessId}`).split('\n').filter(Boolean)
  if (prods.length > 0) {
    const l = prods.join(',')
    sql(`DELETE FROM inventory_entries WHERE product_id IN (${l})`)
    sql(`DELETE FROM product_variants WHERE product_id IN (${l})`)
    sql(`DELETE FROM products WHERE business_id=${businessId}`)
  }
  sql(`DELETE FROM categories WHERE business_id=${businessId}`)
}

export interface MenuFav {
  desayuno: number[]
  almuerzo: number[]
  devuelto: number
  parcial:  number
  agotado:  number
  oculto:   number
  nombres:  Map<number, string>
}

const DESAYUNO = ['ZZ Arepa', 'ZZ Empanada', 'ZZ Cachapa', 'ZZ Café', 'ZZ Jugo', 'ZZ Pan dulce']
const ALMUERZO = ['ZZ Pabellón', 'ZZ Pasta', 'ZZ Pollo', 'ZZ Sopa', 'ZZ Ensalada', 'ZZ Parrilla']

export async function seedMenuFav(api: APIRequestContext, businessId: number): Promise<MenuFav> {
  assertFavTenant(businessId)
  sql(`INSERT INTO categories (business_id, name, sort_order, active) VALUES (${businessId}, 'Comida', 1, 1)`)
  const cat = Number(one(`SELECT MAX(id) FROM categories WHERE business_id=${businessId}`))
  const nombres = new Map<number, string>()
  const crear = async (name: string, extra: Record<string, unknown> = {}): Promise<number> => {
    const r = await api.post('/api/products', { data: { name, price_per_unit_usd: 3, cost_per_unit_usd: 1, stock_quantity: 200, category_id: cat, ...extra } })
    if (r.status() !== 201) throw new Error(`No se creó ${name}: ${r.status()} ${await r.text()}`)
    const id = (await r.json() as { product: { id: number } }).product.id
    nombres.set(id, name)
    return id
  }
  const desayuno: number[] = []
  for (const n of DESAYUNO) desayuno.push(await crear(n))
  const almuerzo: number[] = []
  for (const n of ALMUERZO) almuerzo.push(await crear(n))
  const devuelto = await crear('ZZ Devuelto')
  const parcial = await crear('ZZ Parcial')
  const agotado = await crear('ZZ Agotado', { stock_quantity: 0 })
  const oculto = await crear('ZZ Oculto', { is_available: false })
  return { desayuno, almuerzo, devuelto, parcial, agotado, oculto, nombres }
}

let seq = 0
/** Venta con UNA línea, `diasAtras` días antes, a la hora UTC dada (Caracas = UTC−4: 13 UTC = 9:00 Caracas). */
export function venta(t: FavTenant, productId: number, qty: number, horaUtc: number, diasAtras: number, status: 'paid' | 'returned' | 'partial_return' = 'paid'): number {
  assertFavTenant(t.businessId)
  const ticket = `ZZF-${Date.now() % 1_000_000}-${++seq}`
  const total = qty * 3
  const soldAt = `DATE_ADD(DATE_SUB(UTC_DATE(), INTERVAL ${diasAtras} DAY), INTERVAL ${horaUtc} HOUR)`
  sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, total_usd, total_bs, rate_used, sold_at, created_at, updated_at)
       VALUES (${t.businessId}, ${t.adminId}, '${ticket}', '${status}', ${total}, ${total * 40}, 40, ${soldAt}, ${soldAt}, NOW(3))`)
  const saleId = Number(one(`SELECT id FROM sales WHERE ticket_number='${ticket}' AND business_id=${t.businessId}`))
  sql(`INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used, cost_per_unit_usd)
       VALUES (${saleId}, ${productId}, 'ZZ', 'unit', 'und', ${qty}, 3, ${total}, ${total * 40}, 40, 1)`)
  return saleId
}

/** Devolución aprobada de `qty` del producto en la venta. */
export function devolucion(t: FavTenant, saleId: number, productId: number, qty: number): void {
  assertFavTenant(t.businessId)
  const total = qty * 3
  sql(`INSERT INTO returns (business_id, sale_id, reason, status, total_usd, total_bs, rate_used, created_by, created_at, updated_at)
       VALUES (${t.businessId}, ${saleId}, 'ZZ prueba', 'approved', ${total}, ${total * 40}, 40, ${t.adminId}, NOW(3), NOW(3))`)
  const retId = Number(one(`SELECT MAX(id) FROM returns WHERE sale_id=${saleId}`))
  sql(`INSERT INTO return_items (return_id, product_id, qty, price_usd, total_usd, cost_per_unit_usd) VALUES (${retId}, ${productId}, ${qty}, 3, ${total}, 1)`)
}

/** Epoch ms de HOY a la hora UTC dada (reloj simulado del POS). */
export function hoyA(horaUtc: number): number {
  const d = new Date()
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), horaUtc, 0, 0)
}
