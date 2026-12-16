import { test, expect, request as pwRequest, type APIRequestContext, type BrowserContext } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'node:fs'
import path from 'node:path'
import { envValue, sql } from './alta-helpers'
import { zzVacio } from './helpers/own-business-carta'

/**
 * Capturas del KDS para la web pública (portada y /planes): se hacen SOLO en el tenant propio ZZ B (217) con datos ficticios
 * (nada de OnBike ni de Café ConBike). Siembra → captura → deja el 217 como estaba (finally). Correr con la copia local de la rama:
 *   TEST_DB=activopos_kds E2E_BASE_URL=http://localhost:3000 npx playwright test tests/lanzamiento-kds-capturas.spec.ts
 * Salidas: public/marketing/kds/{estacion,pedidos}.png (las usa KdsOferta) y copia en .doc/lanzamiento/.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
// Negocio ZZ vacío propio del spec (antes el 217 vacío y el admin 162 fijos de la PC de Carlos).
const { businessId: BID, adminId: ADMIN } = zzVacio('zzb-kds-capturas', 'ZZ B KDS Capturas')
const PUBLICO = path.join(__dirname, '..', 'public', 'marketing', 'kds')
const DOC = path.join(__dirname, '..', '.doc', 'lanzamiento')
const VIEWPORT = { width: 1280, height: 800 }
const WAITER_EMAIL = 'zzb-lanzamiento-mesonero@zz.test'
const DEMO_CLIENT = 'Cliente demo KDS'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 240_000 })

const token = (userId: number, role: string) =>
  new SignJWT({ userId, businessId: BID, role, name: 'ZZ B Pruebas' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
const ctx = async (userId: number, role: string): Promise<APIRequestContext> =>
  pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(userId, role)}` } })
const cookie = async (context: BrowserContext, userId: number, role: string): Promise<void> => {
  await context.clearCookies()
  await context.addCookies([{ name: 'activopos_session', value: await token(userId, role), url: BASE }])
}
const id = (q: string): number => Number(sql(q))

interface Original { plan: string; addons: string; modules: string; resto: string; active: string; expires: string }

/** Quita TODO lo sembrado. El 217 estaba vacío de restaurante, productos y pedidos (verificado antes de sembrar). */
function limpiar(original: Original): void {
  const orders = `SELECT id FROM orders WHERE business_id=${BID}`
  sql(`DELETE ot FROM order_tables ot WHERE ot.order_id IN (${orders})`)
  sql(`DELETE FROM table_events WHERE business_id=${BID}`)
  sql(`DELETE FROM order_items WHERE order_id IN (${orders})`)
  sql(`DELETE FROM orders WHERE business_id=${BID}`)
  sql(`DELETE FROM clients WHERE business_id=${BID} AND name='${DEMO_CLIENT}'`)
  sql(`DELETE FROM product_modifiers WHERE business_id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID}`)
  sql(`DELETE FROM categories WHERE business_id=${BID}`)
  sql(`DELETE us FROM user_stations us JOIN prep_stations ps ON ps.id=us.station_id WHERE ps.business_id=${BID}`)
  sql(`DELETE FROM prep_stations WHERE business_id=${BID}`)
  sql(`DELETE FROM floor_elements WHERE business_id=${BID}`)
  sql(`DELETE FROM dining_tables WHERE business_id=${BID}`)
  sql(`DELETE FROM service_areas WHERE business_id=${BID}`)
  sql(`DELETE FROM users WHERE business_id=${BID} AND email='${WAITER_EMAIL}'`)
  sql(`UPDATE businesses SET catalog_plan='${original.plan}', addons='${original.addons}', modules_enabled='${original.modules}', restaurante_enabled=${original.resto},
       subscription_active=${original.active}, subscription_expires_at=${original.expires === 'NULL' ? 'NULL' : `'${original.expires}'`} WHERE id=${BID}`)
}

test('capturas del KDS por estación y del KDS de pedidos, en datos ficticios del 217', async ({ page, context }) => {
  fs.mkdirSync(PUBLICO, { recursive: true })
  fs.mkdirSync(DOC, { recursive: true })

  // El 217 debe estar vacío de lo que se va a sembrar: si no, parar (no se borra nada ajeno).
  for (const t of ['products', 'categories', 'orders', 'prep_stations', 'dining_tables', 'service_areas']) {
    expect(sql(`SELECT COUNT(*) FROM ${t} WHERE business_id=${BID}`), `${t} del 217 no está vacío`).toBe('0')
  }
  const original: Original = {
    plan:    sql(`SELECT IFNULL(catalog_plan,'') FROM businesses WHERE id=${BID}`),
    addons:  sql(`SELECT IFNULL(addons,'') FROM businesses WHERE id=${BID}`),
    modules: sql(`SELECT IFNULL(modules_enabled,'') FROM businesses WHERE id=${BID}`),
    resto:   sql(`SELECT restaurante_enabled FROM businesses WHERE id=${BID}`),
    active:  sql(`SELECT subscription_active FROM businesses WHERE id=${BID}`),
    expires: sql(`SELECT IFNULL(subscription_expires_at,'NULL') FROM businesses WHERE id=${BID}`),
  }
  const modulos = (extra: string): string => Array.from(new Set([...original.modules.split(',').filter(Boolean), extra])).join(',')
  const estado = (plan: string, addons: string, resto: number): void =>
    sql(`UPDATE businesses SET catalog_plan='${plan}', addons='${addons}', restaurante_enabled=${resto}, modules_enabled='${modulos('kds')}', subscription_active=1, subscription_expires_at=NULL WHERE id=${BID}`)

  try {
    /* ── Siembra (datos ficticios) ── */
    sql(`INSERT INTO users (business_id,name,email,password,role,is_active,updated_at) VALUES (${BID},'Carla M','${WAITER_EMAIL}','!no-login','waiter',1,NOW(3))`)
    const waiter = id(`SELECT id FROM users WHERE business_id=${BID} AND email='${WAITER_EMAIL}'`)
    sql(`INSERT INTO categories (business_id,name) VALUES (${BID},'Platos')`)
    const cat = id(`SELECT id FROM categories WHERE business_id=${BID} AND name='Platos'`)
    const producto = (name: string, price: number): number => {
      sql(`INSERT INTO products (business_id,category_id,name,sale_mode,price_per_unit_usd,cost_per_unit_usd,active,updated_at) VALUES (${BID},${cat},'${name}','unit',${price},2,1,NOW(3))`)
      return id(`SELECT id FROM products WHERE business_id=${BID} AND name='${name}'`)
    }
    const pasta = producto('Pasta carbonara', 14), burger = producto('Hamburguesa clásica', 9), cesar = producto('Ensalada César', 8)
    const teque = producto('Tequeños (6)', 6), polar = producto('Cerveza Polar', 3), limon = producto('Limonada', 3)

    /* ── KDS por estación (plan Operación + Restaurante) ── */
    estado('operacion', '', 1)
    const admin = await ctx(ADMIN, 'admin')
    const mesero = await ctx(waiter, 'waiter')
    const post = async (c: APIRequestContext, url: string, data: object): Promise<Record<string, any>> => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const r = await c.post(url, { data })
      expect(r.status(), `${url} → ${r.status()}`).toBeLessThan(300)
      return (await r.json()) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    }
    await post(admin, '/api/restaurante/estaciones', { name: 'Cocina' })
    const barra = (await post(admin, '/api/restaurante/estaciones', { name: 'Barra' })).station.id as number
    expect((await admin.put('/api/restaurante/ruteo', { data: { category_id: cat, station_id: null, requires_preparation: true } })).status()).toBe(200)
    for (const p of [polar, limon]) expect((await admin.put('/api/restaurante/ruteo', { data: { product_id: p, station_id: barra } })).status()).toBe(200)
    const area = (await post(admin, '/api/restaurante/areas', { name: 'Salón' })).area.id as number
    const mesas: number[] = []
    for (const label of ['1', '2', '3', '4', '5']) mesas.push((await post(admin, '/api/restaurante/mesas', { area_id: area, label, capacity: 4 })).tables[0].id as number)

    const comanda = async (mesa: number, items: Array<[number, number]>): Promise<number> => {
      const acc = (await post(admin, '/api/restaurante/cuentas', { table_id: mesa, guests: 2, waiter_id: waiter })).account.id as number
      for (const [product_id, quantity] of items) await post(admin, `/api/restaurante/cuentas/${acc}/items`, { product_id, quantity })
      await post(mesero, `/api/restaurante/cuentas/${acc}/enviar`, {})
      return acc
    }
    // La app guarda UTC: UTC_TIMESTAMP, no NOW() (hora local de MariaDB, que desfasaría el cronómetro varias horas).
    const hace = (acc: number, minutos: number): void => { sql(`UPDATE order_items SET sent_at=UTC_TIMESTAMP(3) - INTERVAL ${minutos} MINUTE WHERE order_id=${acc} AND sent_at IS NOT NULL`) }
    const itemsDe = (acc: number): number[] => sql(`SELECT id FROM order_items WHERE order_id=${acc} AND station_id IS NOT NULL ORDER BY id`).split(/\s+/).map(Number)
    const kds = async (itemId: number, action: 'iniciar' | 'listo'): Promise<void> => {
      expect((await admin.patch(`/api/restaurante/kds/items/${itemId}`, { data: { action, scope: 'comanda' } })).status()).toBe(200)
    }

    const a1 = await comanda(mesas[0], [[pasta, 2], [cesar, 1]]);   hace(a1, 3)    // nueva
    const a2 = await comanda(mesas[1], [[burger, 2], [teque, 1]]);  hace(a2, 12)   // en preparación, ya ámbar
    const a3 = await comanda(mesas[2], [[pasta, 1], [burger, 1]]);  hace(a3, 24)   // atrasada (rojo)
    const a4 = await comanda(mesas[3], [[cesar, 2]]);               hace(a4, 7)    // lista
    // scope 'comanda': una llamada mueve toda la comanda de esa estación.
    await kds(itemsDe(a2)[0], 'iniciar')
    await kds(itemsDe(a4)[0], 'iniciar'); await kds(itemsDe(a4)[0], 'listo')

    await cookie(context, ADMIN, 'admin')
    await page.setViewportSize(VIEWPORT)
    await page.goto('/kds')
    await expect(page.getByText('Atrasadas ·', { exact: false })).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('article', { name: /Comanda 3/ })).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(800)
    // Solo el tablero (sin el menú ni el encabezado del dashboard): es lo que se publica.
    await page.getByRole('region', { name: 'KDS por estación' }).screenshot({ path: path.join(PUBLICO, 'estacion.png') })

    /* ── KDS de pedidos (Negocio Activo + complemento Cocina en pantalla, sin Salón y mesas) ── */
    sql(`DELETE FROM order_tables WHERE order_id IN (SELECT id FROM orders WHERE business_id=${BID})`)
    sql(`DELETE FROM table_events WHERE business_id=${BID}`)
    sql(`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE business_id=${BID})`)
    sql(`DELETE FROM orders WHERE business_id=${BID}`)
    estado('negocio_activo', 'kds', 0)
    const pedido = async (items: Array<[number, string, number]>): Promise<number> => {
      const r = await post(admin, '/api/orders', { client_name: DEMO_CLIENT, origin: 'phone', items: items.map(([product_id, product_name, quantity]) => ({ product_id, product_name, quantity })) })
      return (r.order?.id ?? r.id) as number
    }
    const p1 = await pedido([[pasta, 'Pasta carbonara', 2], [polar, 'Cerveza Polar', 2]])
    const p2 = await pedido([[burger, 'Hamburguesa clásica', 3]])
    const p3 = await pedido([[cesar, 'Ensalada César', 1], [limon, 'Limonada', 2]])
    const edad = (oid: number, minutos: number, status: string): void => {
      sql(`UPDATE orders SET send_to_kds=1, status='${status}', created_at=UTC_TIMESTAMP(3) - INTERVAL ${minutos} MINUTE WHERE id=${oid}`)
    }
    edad(p1, 6, 'received'); edad(p2, 52, 'preparing'); edad(p3, 95, 'preparing')

    await page.goto('/kds')
    await expect(page.getByText(/PED-\d+/).first()).toBeVisible({ timeout: 60_000 })
    await page.waitForTimeout(800)
    // Solo el encabezado y las tarjetas (sin el vacío de abajo).
    const caja = (await page.locator('main').first().boundingBox())!
    await page.screenshot({ path: path.join(PUBLICO, 'pedidos.png'), clip: { x: caja.x, y: caja.y, width: caja.width, height: 440 } })

    for (const f of ['estacion.png', 'pedidos.png']) fs.copyFileSync(path.join(PUBLICO, f), path.join(DOC, `kds-${f}`))
    await admin.dispose(); await mesero.dispose()
  } finally {
    limpiar(original)
  }
  // El 217 quedó como antes.
  expect(sql(`SELECT CONCAT_WS('|',catalog_plan,IFNULL(addons,''),restaurante_enabled) FROM businesses WHERE id=${BID}`)).toBe(`${original.plan}|${original.addons}|${original.resto}`)
  expect(sql(`SELECT COUNT(*) FROM orders WHERE business_id=${BID}`)).toBe('0')
})
