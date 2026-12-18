/**
 * CERTIFICACIÓN DEL MÓDULO POS (CLI-C, 2026-12-17). Negocio propio "ZZ Cert POS" con id fijo 9501, sembrado y borrado aquí
 * (nunca 33, 55 ni 87). El "otro negocio" del caso de aislamiento es el 80 (demo de la nube): solo se crea y borra una fila
 * "ZZ Cert POS Ajena" en él.
 *
 * Recorre, verificando la DB en cada paso:
 *   UI 1280 — dos tickets abiertos sin mezclarse (unidad + peso), "Nuevo" y cerrar ticket vacío, cobro mixto con vuelto
 *             (descuento divisa ofrecido pero NO aplicado sin "Aplicar"), doble clic = una venta, cobro en divisa con
 *             "Aplicar" (Pago Móvil no lo ofrece), ticket HTML. Capturas 1280 y 375.
 *   API     — cotización y pendiente no tocan stock; pagada sí; anulación lo devuelve (y no dos veces); crédito con
 *             cliente; venta sin tasa del día (última de dollar_rates, no bloquea); el cajero no ve costos.
 *   P0      — regresiones de los dos P0 corregidos en esta rama (descuento de línea sin autorización; variante de otro
 *             negocio en POST /api/sales).
 *
 * Correr (servidor con la API BCV caída a propósito, para probar el respaldo):
 *   BCV_API_URL=http://127.0.0.1:9/bcv-caida npx next dev -p 3001
 *   TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/certificacion-pos.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import bcrypt from 'bcryptjs'
import { envValue, sql } from './alta-helpers'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const BID = 9501
const FOREIGN_BID = 80
const PROHIBIDOS = [33, 55, 87]
const RATE = 500
const RATE_AYER = 480
const PIN_ADMIN = '4321'
const PIN_CAJERO = '9999'
const DD_PCT = 10
const CAP = 'tests/__capturas__/cert-pos'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

type Rol = 'admin' | 'cashier'
const users: Record<Rol, number> = { admin: 0, cashier: 0 }
const pm = { efectivoUsd: 0, movil: 0, zelle: 0 }
const prod = { unidad: 0, granel: 0, talla: 0, tallaS: 0 }
const ajena = { producto: 0, variante: 0 }
let rateRow = 0
let cliente = 0
const ventaUi: Record<string, number> = {}

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const num = (q: string): number => Number(one(q))
const r2 = (n: number): number => Math.round(n * 100) / 100

/** Stock neto de un producto simple (misma fórmula que los reportes de inventario, sin reservas). */
const stock = (pid: number): number =>
  num(`SELECT COALESCE(SUM(quantity)-SUM(waste),0) FROM inventory_entries WHERE business_id=${BID} AND product_id=${pid} AND entry_type<>'reservation'`)
const stockTalla = (vid: number): number => num(`SELECT stock FROM product_variants WHERE id=${vid}`)
const ventas = (): number => num(`SELECT COUNT(*) FROM sales WHERE business_id=${BID} AND status<>'draft'`)

function limpiar(): void {
  if (PROHIBIDOS.includes(BID)) throw new Error('negocio prohibido')
  sql(`DELETE FROM product_variants WHERE product_id IN (SELECT id FROM products WHERE business_id=${FOREIGN_BID} AND name LIKE 'ZZ Cert POS Ajena%')`)
  sql(`DELETE FROM products WHERE business_id=${FOREIGN_BID} AND name LIKE 'ZZ Cert POS Ajena%'`)
  if (!one(`SELECT id FROM businesses WHERE id=${BID}`)) return
  if (!one(`SELECT name FROM businesses WHERE id=${BID}`).startsWith('ZZ Cert POS')) throw new Error(`El negocio ${BID} no es de pruebas`)
  sql(`DELETE x FROM return_items x JOIN returns r ON r.id=x.return_id WHERE r.business_id=${BID}`)
  sql(`DELETE FROM returns WHERE business_id=${BID}`)
  for (const t of ['sale_abonos', 'sale_payments', 'sale_items']) sql(`DELETE x FROM ${t} x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID}`)
  sql(`DELETE FROM sales WHERE business_id=${BID}`)
  for (const t of ['activity_logs', 'inventory_entries', 'notifications', 'dollar_rates', 'pin_rate_limits', 'cash_movements', 'cash_registers']) {
    try { sql(`DELETE FROM ${t} WHERE business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  sql(`DELETE FROM product_variants WHERE product_id IN (SELECT id FROM products WHERE business_id=${BID})`)
  for (const t of ['product_collections']) {
    try { sql(`DELETE x FROM ${t} x JOIN products p ON p.id=x.product_id WHERE p.business_id=${BID}`) } catch { /* opcional */ }
  }
  for (const t of ['products', 'categories', 'clients', 'payment_methods', 'users']) sql(`DELETE FROM ${t} WHERE business_id=${BID}`)
  sql(`DELETE FROM businesses WHERE id=${BID}`)
}

async function token(role: Rol): Promise<string> {
  return new SignJWT({ userId: users[role], businessId: BID, role, name: `ZZ Cert ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function api(role: Rol): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(role)}` } })
}
async function login(page: Page, role: Rol): Promise<void> {
  await page.context().addCookies([{ name: 'activopos_session', value: await token(role), url: BASE }])
}

interface Venta { sale: { id: number; status: string; total_usd: string | number; total_bs: string | number; rate_used: string | number } }
type Item = Record<string, unknown>
type Pago = { payment_method_id: number; amount_usd: number; amount_bs: number; reference?: string }

const efectivo = (usd: number): Pago => ({ payment_method_id: pm.efectivoUsd, amount_usd: usd, amount_bs: r2(usd * RATE) })

async function vender(role: Rol, data: Record<string, unknown>): Promise<{ status: number; body: Venta & { error?: string } }> {
  const c = await api(role)
  const r = await c.post('/api/sales', { data: { origin: 'pos', ...data } })
  const out = { status: r.status(), body: await r.json() as Venta & { error?: string } }
  await c.dispose()
  return out
}

/** Recorre el JSON y devuelve las rutas de las claves que delatan costo o margen. */
function clavesDeCosto(v: unknown, ruta = '$'): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => clavesDeCosto(x, `${ruta}[${i}]`))
  if (v && typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) =>
      [...(/cost|utilidad|margen|margin|profit/i.test(k) ? [`${ruta}.${k}`] : []), ...clavesDeCosto(x, `${ruta}.${k}`)])
  }
  return []
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${CAP}-${name}.png`, fullPage: false })
}

/** Activa la pestaña cuyo ticket contiene `producto` (tras recargar, "Ticket N" se renumera según el orden de la API). */
async function abrirTicketCon(page: Page, producto: string): Promise<void> {
  await expect(page.getByPlaceholder('Buscar producto o código...')).toBeVisible({ timeout: 30_000 })
  const tabs = page.getByRole('tab')
  await expect(tabs.first()).toBeVisible()
  for (let i = 0; i < await tabs.count(); i++) {
    await tabs.nth(i).click()
    await page.waitForTimeout(300)
    if (await page.getByTestId('ticket-line').filter({ hasText: producto }).count() > 0) return
  }
  throw new Error(`Ninguna pestaña tiene "${producto}"`)
}

const fmtBs = (n: number): string => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const borradores = (): number => num(`SELECT COUNT(*) FROM sales WHERE business_id=${BID} AND status='draft'`)

test.beforeAll(async () => {
  limpiar()
  const settings = JSON.stringify({ pos_modo_cuentas: false, cobro_precios: { descuento_divisa: { activo: true, pct: DD_PCT } } })
  sql(`INSERT INTO businesses (id, name, email, updated_at, catalog_slug, segment, catalog_plan, subscription_active, caja_mode, max_discount_pct, settings)
       VALUES (${BID}, 'ZZ Cert POS', 'zz-cert-pos@example.invalid', NOW(3), 'zz-cert-pos', 'pruebas', 'negocio_activo', 1, 'nocash', 10, '${settings}')`)
  sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES
       (${BID}, 'ZZ Cert Admin', 'zz-cert-pos-admin@example.invalid', 'admin', 1, '${bcrypt.hashSync(PIN_ADMIN, 4)}', NOW(3)),
       (${BID}, 'ZZ Cert Cajera', 'zz-cert-pos-caja@example.invalid', 'cashier', 1, '${bcrypt.hashSync(PIN_CAJERO, 4)}', NOW(3))`)
  users.admin = num(`SELECT id FROM users WHERE business_id=${BID} AND role='admin'`)
  users.cashier = num(`SELECT id FROM users WHERE business_id=${BID} AND role='cashier'`)
  // Moneda del método = columna currency (la fija el dueño). Pago Móvil en Bs; Efectivo USD y Zelle en $.
  sql(`INSERT INTO payment_methods (business_id, name, type, currency, is_financing, sort_order, is_active) VALUES
       (${BID}, 'Efectivo USD', 'cash', 'USD', 0, 1, 1), (${BID}, 'Pago Móvil', 'transfer', 'VES', 0, 2, 1), (${BID}, 'Zelle', 'zelle', 'USD', 0, 3, 1)`)
  pm.efectivoUsd = num(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`)
  pm.movil = num(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Pago Móvil'`)
  pm.zelle = num(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Zelle'`)
  // BCV de HOY (global de la base de pruebas), fresca: getBcvRate la toma de la caché sin salir a internet. Se borra al final.
  sql(`INSERT INTO dollar_rates (business_id, rate, source, is_active, fetched_at, created_at) VALUES (NULL, ${RATE}, 'bcv', 1, NOW(3) + INTERVAL 2 SECOND, NOW(3))`)
  rateRow = num(`SELECT MAX(id) FROM dollar_rates WHERE source='bcv' AND rate=${RATE}`)

  const admin = await api('admin')
  const crear = async (data: Record<string, unknown>): Promise<{ id: number; variants?: Array<{ id: number; valor: string }> }> => {
    const r = await admin.post('/api/products', { data: { cost_per_unit_usd: 5, is_fixed_price: true, ...data } })
    expect(r.status(), await r.text()).toBe(201)
    return (await r.json() as { product: { id: number; variants?: Array<{ id: number; valor: string }> } }).product
  }
  prod.unidad = (await crear({ name: 'ZZ Cert POS Unidad', price_per_unit_usd: 12.5, stock_quantity: 50 })).id
  prod.granel = (await crear({ name: 'ZZ Cert POS Granel', sale_mode: 'weight', unit_type: 'weight', unit_label: 'kg', unit_step: 0.001, price_per_kg_usd: 8, price_per_unit_usd: null, stock_quantity: 0 })).id
  const kg = await admin.post(`/api/products/${prod.granel}/stock`, { data: { type: 'entry', quantity: 10 } })
  expect(kg.status(), await kg.text()).toBeLessThan(300)
  const talla = await crear({ name: 'ZZ Cert POS Talla', price_per_unit_usd: 20, has_variants: true, variants: [{ tipo: 'talla', valor: 'S', stock: 5 }] })
  prod.talla = talla.id
  prod.tallaS = talla.variants?.find(v => v.valor === 'S')?.id ?? 0
  expect(prod.tallaS).toBeGreaterThan(0)
  const c = await admin.post('/api/clients', { data: { name: 'ZZ Cert Cliente Crédito', phone: '04145550101' } })
  expect(c.status(), await c.text()).toBeLessThan(300)
  cliente = (await c.json() as { client: { id: number } }).client.id
  await admin.dispose()

  // "Otro negocio" (80, demo de la nube): un producto inactivo con una variante INACTIVA, para el caso de aislamiento.
  sql(`INSERT INTO products (business_id, name, price_per_unit_usd, active, updated_at) VALUES (${FOREIGN_BID}, 'ZZ Cert POS Ajena', 10, 1, NOW(3))`)
  ajena.producto = num(`SELECT MAX(id) FROM products WHERE business_id=${FOREIGN_BID} AND name='ZZ Cert POS Ajena'`)
  sql(`INSERT INTO product_variants (product_id, tipo, valor, stock, is_active) VALUES (${ajena.producto}, 'talla', 'XL', 7, 0)`)
  ajena.variante = num(`SELECT MAX(id) FROM product_variants WHERE product_id=${ajena.producto}`)
})

test.afterAll(() => {
  limpiar()
  if (rateRow) sql(`DELETE FROM dollar_rates WHERE id=${rateRow}`)
})

/* ── UI: dos tickets, unidad y peso, sin mezclarse ─────────────────────────────────────────────────────────── */

test('U1 — 1280: Ticket 1 (2 × unidad) y Ticket 2 (0,75 kg) viven en dos borradores distintos; "Nuevo" + cerrar vacío no deja basura', async ({ page }) => {
  await login(page, 'cashier')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/pos')
  const buscar = page.getByPlaceholder('Buscar producto o código...')
  await expect(buscar).toBeVisible({ timeout: 30_000 })

  // Ticket 1: dos clics en la tarjeta = cantidad 2 (qty × precio, nunca Bs → qty).
  await buscar.fill('ZZ Cert POS Unidad')
  const tarjeta = page.getByTestId('product-card').filter({ hasText: 'ZZ Cert POS Unidad' }).first()
  await tarjeta.click()
  await tarjeta.click()
  await expect(page.locator('[class*="totalUsdValue"]').first()).toContainText('25')

  // "Nuevo" → Ticket 2 con 0,75 kg del producto por peso.
  await page.getByRole('button', { name: 'Nuevo ticket' }).click()
  await expect(page.getByRole('tab', { name: /Ticket 2/ })).toHaveAttribute('aria-selected', 'true')
  await buscar.fill('ZZ Cert POS Granel')
  await page.getByTestId('product-card').filter({ hasText: 'ZZ Cert POS Granel' }).first().click()
  const qty = page.getByRole('dialog', { name: /Cantidad para ZZ Cert POS Granel/ })
  await qty.getByLabel('Kilos').fill('0.75')
  await qty.getByRole('button', { name: 'Agregar al ticket' }).click()
  await expect(page.locator('[class*="totalUsdValue"]').first()).toContainText('6')

  // DB: dos borradores, cada uno con SU línea (autoguardado con debounce → poll).
  // Volver al Ticket 1 guarda el Ticket 2 (el POS clásico persiste la pestaña activa al cambiar, no en cada cambio: ver U5).
  await page.getByRole('tab', { name: /Ticket 1/ }).click()
  await expect(page.getByTestId('ticket-line')).toHaveCount(1)
  await expect(page.getByTestId('ticket-line')).toContainText('ZZ Cert POS Unidad')

  // DB: dos borradores, cada uno con SU línea.
  await expect.poll(() => num(`SELECT COUNT(*) FROM sale_items i JOIN sales s ON s.id=i.sale_id
    WHERE s.business_id=${BID} AND s.status='draft'`), { timeout: 15_000 }).toBe(2)
  const lineas = sql(`SELECT s.id, i.product_id, i.quantity, i.price_per_unit_usd, i.subtotal_usd, i.subtotal_bs FROM sale_items i JOIN sales s ON s.id=i.sale_id
    WHERE s.business_id=${BID} AND s.status='draft' ORDER BY s.id`).split('\n').map(l => l.split('\t'))
  expect(lineas).toHaveLength(2)
  expect(lineas[0][0]).not.toBe(lineas[1][0])
  expect(Number(lineas[0][1])).toBe(prod.unidad)
  expect(Number(lineas[0][2])).toBe(2)
  expect(Number(lineas[0][4])).toBe(25)
  expect(Number(lineas[0][5]), 'Bs = USD × tasa').toBe(r2(25 * RATE))
  expect(Number(lineas[1][1])).toBe(prod.granel)
  expect(Number(lineas[1][2])).toBe(0.75)
  expect(Number(lineas[1][4]), '0,75 kg × $8').toBe(6)
  expect(Number(lineas[1][5])).toBe(r2(6 * RATE))
  await shot(page, 'dos-tickets-1280')

  // "Nuevo" y cerrarlo vacío: sin confirmación y sin borrador colgado.
  const antes = borradores()
  await page.getByRole('button', { name: 'Nuevo ticket' }).click()
  await expect(page.getByRole('tab', { name: /Ticket 3/ })).toBeVisible()
  await page.getByRole('button', { name: /Cerrar Ticket 3/ }).click()
  await expect(page.getByRole('tab', { name: /Ticket 3/ })).toHaveCount(0)
  await expect.poll(borradores, { timeout: 10_000 }).toBe(antes)
  // Stock intacto: los borradores no descuentan.
  expect(stock(prod.unidad)).toBe(50)
  expect(stock(prod.granel)).toBe(10)
})

test('U2 — 1280: cobro mixto Pago Móvil + Efectivo USD con vuelto; el descuento divisa se ofrece pero no se aplica sin "Aplicar"; doble clic = una venta', async ({ page }) => {
  await login(page, 'cashier')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/pos')
  await abrirTicketCon(page, 'ZZ Cert POS Unidad')
  await page.getByText('Procesar Pago').first().click()
  const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
  await expect(dialog.getByTestId('cobro-total-bs')).toHaveText(`Bs. ${fmtBs(25 * RATE)}`)
  await dialog.getByRole('button', { name: 'Pago mixto' }).click()
  await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
  await dialog.getByTestId(`mixto-monto-${pm.movil}`).fill('5000')
  await dialog.getByPlaceholder('Referencia').first().fill('778899')
  await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
  await dialog.getByTestId(`mixto-monto-${pm.efectivoUsd}`).fill('20')
  // Efectivo USD es divisa: la línea aparece, pero sin "Aplicar" el total sigue en $25.
  await expect(dialog.getByTestId('dd-linea')).toBeVisible()
  await expect(dialog.getByTestId('cobro-total-bs')).toHaveText(`Bs. ${fmtBs(25 * RATE)}`)
  await shot(page, 'cobro-mixto-1280')

  const antes = ventas()
  await dialog.getByRole('button', { name: 'Confirmar Venta' }).dblclick()
  await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  expect(ventas(), 'doble clic en Confirmar = UNA venta').toBe(antes + 1)

  const id = num(`SELECT MAX(id) FROM sales WHERE business_id=${BID} AND status='paid'`)
  ventaUi.mixta = id
  const [total, totalBs, rate, vuelto, recibido, dpct] = one(`SELECT total_usd, total_bs, rate_used, vuelto_usd, monto_recibido_usd, discount_pct FROM sales WHERE id=${id}`).split('\t').map(Number)
  expect(total).toBe(25)
  expect(totalBs).toBe(r2(25 * RATE))
  expect(rate).toBe(RATE)
  expect(dpct, 'sin "Aplicar" no hay descuento').toBe(0)
  expect(recibido).toBe(30)
  expect(vuelto, '$10 (Bs 5.000) + $20 − $25').toBe(5)
  const pagos = sql(`SELECT payment_method_id, amount_usd, amount_bs FROM sale_payments WHERE sale_id=${id} ORDER BY payment_method_id`).split('\n').map(l => l.split('\t').map(Number))
  expect(pagos).toEqual([[pm.efectivoUsd, 20, 10000], [pm.movil, 10, 5000]].sort((a, b) => a[0] - b[0]))
  expect(stock(prod.unidad), 'pagada → descuenta 2').toBe(48)
  await shot(page, 'cobro-exito-1280')
})

test('U3 — 1280: divisa solo con método USD; "Aplicar" baja el total; la venta guarda el descuento; ticket HTML', async ({ page }) => {
  await login(page, 'cashier')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/pos')
  await abrirTicketCon(page, 'ZZ Cert POS Granel')
  await expect(page.getByTestId('ticket-line')).toContainText('ZZ Cert POS Granel')
  await page.getByText('Procesar Pago').first().click()
  const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
  await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
  await expect(dialog.getByTestId('dd-linea'), 'Pago Móvil (VES) nunca ofrece el descuento').toHaveCount(0)
  await dialog.getByRole('button', { name: 'Zelle' }).click()
  await expect(dialog.getByTestId('dd-linea')).toBeVisible()
  await expect(dialog.getByTestId('dd-pct')).toHaveValue(String(DD_PCT))
  await expect(dialog.getByTestId('cobro-total-bs'), 'antes de Aplicar no cambia').toHaveText(`Bs. ${fmtBs(6 * RATE)}`)
  await dialog.getByTestId('dd-aplicar').click()
  await expect(dialog.getByTestId('dd-antes-ahora')).toHaveText('Antes $6,00 → Ahora $5,40')
  await expect(dialog.getByTestId('cobro-total-bs')).toHaveText(`Bs. ${fmtBs(5.4 * RATE)}`)
  await dialog.getByPlaceholder('Número de confirmación o referencia').fill('ZL-1')
  await shot(page, 'cobro-divisa-1280')
  await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
  await expect(page.getByTestId('success-dd')).toContainText('−$0.60')

  const id = num(`SELECT MAX(id) FROM sales WHERE business_id=${BID} AND status='paid'`)
  ventaUi.divisa = id
  const [total, totalBs, dpct] = one(`SELECT total_usd, total_bs, discount_pct FROM sales WHERE id=${id}`).split('\t').map(Number)
  expect(total).toBe(5.4)
  expect(totalBs).toBe(r2(5.4 * RATE))
  expect(dpct).toBe(DD_PCT)
  const linea = one(`SELECT quantity, price_per_unit_usd, discount_usd, subtotal_usd FROM sale_items WHERE sale_id=${id}`).split('\t').map(Number)
  expect(linea).toEqual([0.75, 8, 0.6, 5.4])
  expect(num(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${BID} AND action='descuento_divisa' AND model_id=${id}`)).toBe(1)
  expect(stock(prod.granel), '10 kg − 0,75 kg').toBe(9.25)

  // Ticket HTML del servidor: número, total en $ y en Bs, tasa.
  const tk = await page.request.get(`/api/sales/${id}/ticket`)
  expect(tk.status()).toBe(200)
  const html = await tk.text()
  expect(html).toContain('ZZ Cert POS Granel')
  expect(html).toContain('5.40')
  await page.setContent(html)
  await page.setViewportSize({ width: 1280, height: 900 })
  await shot(page, 'ticket-html-1280')
})

test('U4 — 375: POS con dos tickets, cobro mixto con divisa y ticket (capturas para la aprobación visual)', async ({ page }) => {
  const cajera = await api('cashier')
  for (const items of [[{ product_id: prod.unidad, quantity: 1 }], [{ product_id: prod.granel, quantity: 0.5 }]]) {
    const r = await cajera.post('/api/pos/drafts', { data: { items } })
    expect(r.status(), await r.text()).toBeLessThan(300)
  }
  await cajera.dispose()
  await login(page, 'cashier')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/pos')
  await expect(page.getByPlaceholder('Buscar producto o código...')).toBeVisible({ timeout: 30_000 })
  await shot(page, 'pos-375')
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'sin scroll horizontal a 375').toBeLessThanOrEqual(375)
  await page.getByTestId('pos-cart-usd').click()
  await shot(page, 'ticket-abierto-375')
  await page.getByText('Procesar Pago').last().click()
  const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
  await dialog.getByRole('button', { name: 'Pago mixto' }).click()
  await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
  await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
  await expect(dialog.getByTestId('dd-linea')).toBeVisible()
  await shot(page, 'cobro-mixto-divisa-375')
  await page.keyboard.press('Escape')
  if (ventaUi.divisa) {
    const tk = await page.request.get(`/api/sales/${ventaUi.divisa}/ticket`)
    await page.setContent(await tk.text())
    await shot(page, 'ticket-html-375')
  }
})

test('U5 — P1 conocido: recargar el POS pierde las líneas nuevas de la pestaña activa (no hay autoguardado)', async ({ page }) => {
  test.fail(process.env.VER_FALLOS !== '1', 'P1-1 del informe: useDraftTabs solo hace PATCH al cambiar/crear/cerrar pestaña. Cuando se corrija, quitar test.fail.')
  await login(page, 'cashier')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/pos')
  const buscar = page.getByPlaceholder('Buscar producto o código...')
  await expect(buscar).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Nuevo ticket' }).click()
  await buscar.fill('ZZ Cert POS Unidad')
  await page.getByTestId('product-card').filter({ hasText: 'ZZ Cert POS Unidad' }).first().click()
  await expect(page.getByTestId('ticket-line')).toHaveCount(1)
  await page.waitForTimeout(3000)
  await page.reload()
  await expect(buscar).toBeVisible({ timeout: 30_000 })
  const tabs = page.getByRole('tab')
  await tabs.last().click()
  await expect(page.getByTestId('ticket-line'), 'la línea agregada sigue tras recargar').toHaveCount(1, { timeout: 5_000 })
})

/* ── API: stock, anulación, crédito, tasa, costos ──────────────────────────────────────────────────────────── */

test('A1 — cotización y pendiente no tocan stock; pagada sí; anulación lo devuelve una sola vez', async () => {
  const s0 = stock(prod.unidad)
  const q = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 3, sale_mode: 'unit' }], status: 'quote', origin: 'quote' })
  expect(q.status, JSON.stringify(q.body)).toBe(201)
  const p = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 3, sale_mode: 'unit' }], status: 'pending' })
  expect(p.status).toBe(201)
  expect(stock(prod.unidad), 'quote + pending = sin movimiento').toBe(s0)

  const v = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 3, sale_mode: 'unit' }, { product_id: prod.talla, variant_id: prod.tallaS, quantity: 1, sale_mode: 'unit' }], status: 'paid', payments: [efectivo(57.5)] })
  expect(v.status, JSON.stringify(v.body)).toBe(201)
  expect(Number(v.body.sale.total_usd), '3 × 12,50 + 1 × 20').toBe(57.5)
  expect(Number(v.body.sale.total_bs)).toBe(r2(57.5 * RATE))
  expect(stock(prod.unidad)).toBe(s0 - 3)
  expect(stockTalla(prod.tallaS)).toBe(4)

  // Cajero no anula.
  const caj = await api('cashier')
  expect((await caj.patch(`/api/sales/${v.body.sale.id}/void`, { data: { reason: 'ZZ prueba de anulación' } })).status()).toBe(403)
  await caj.dispose()
  const adm = await api('admin')
  const a = await adm.patch(`/api/sales/${v.body.sale.id}/void`, { data: { reason: 'ZZ prueba de anulación' } })
  expect(a.status(), await a.text()).toBe(200)
  expect(one(`SELECT status FROM sales WHERE id=${v.body.sale.id}`)).toBe('cancelled')
  expect(stock(prod.unidad), 'anulación devuelve').toBe(s0)
  expect(stockTalla(prod.tallaS)).toBe(5)
  // Segunda anulación: 409 y el stock no sube otra vez.
  expect((await adm.patch(`/api/sales/${v.body.sale.id}/void`, { data: { reason: 'ZZ prueba de anulación' } })).status()).toBe(409)
  expect(stock(prod.unidad)).toBe(s0)
  expect(stockTalla(prod.tallaS)).toBe(5)
  await adm.dispose()
})

test('A2 — venta a crédito con cliente: status credit, cliente propio, sin pagos, stock descontado', async () => {
  const s0 = stock(prod.unidad)
  const due = new Date(Date.now() + 15 * 86400_000).toISOString()
  const r = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 2, sale_mode: 'unit' }], status: 'credit', origin: 'credit', client_id: cliente, credit_days: 15, due_date: due })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  const [status, cid, total] = one(`SELECT status, client_id, total_usd FROM sales WHERE id=${r.body.sale.id}`).split('\t')
  expect(status).toBe('credit')
  expect(Number(cid)).toBe(cliente)
  expect(Number(total)).toBe(25)
  expect(num(`SELECT COUNT(*) FROM sale_payments WHERE sale_id=${r.body.sale.id}`)).toBe(0)
  expect(stock(prod.unidad)).toBe(s0 - 2)
  // Cliente de otro negocio: 422 (IDOR cerrado).
  const ajeno = num(`SELECT IFNULL(MIN(id),0) FROM clients WHERE business_id<>${BID}`)
  if (ajeno > 0) {
    const x = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit' }], status: 'credit', origin: 'credit', client_id: ajeno })
    expect(x.status).toBe(422)
  }
})

test('A3 — sin tasa BCV del día: la venta usa la última de dollar_rates y NO se bloquea', async () => {
  const otras = sql(`SELECT id FROM dollar_rates WHERE source='bcv' AND id<>${rateRow}`).split('\n').filter(Boolean).join(',')
  try {
    if (otras) sql(`UPDATE dollar_rates SET fetched_at = fetched_at - INTERVAL 30 DAY WHERE id IN (${otras})`)
    sql(`UPDATE dollar_rates SET rate=${RATE_AYER}, fetched_at = NOW(3) - INTERVAL 1 DAY WHERE id=${rateRow}`)
    const maxAntes = num(`SELECT MAX(id) FROM dollar_rates`)
    const r = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit' }], status: 'paid', payments: [{ payment_method_id: pm.efectivoUsd, amount_usd: 12.5, amount_bs: r2(12.5 * RATE_AYER) }] })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const nuevas = num(`SELECT COUNT(*) FROM dollar_rates WHERE id>${maxAntes} AND source='bcv'`)
    const usada = Number(r.body.sale.rate_used)
    if (nuevas === 0) {
      // La API no respondió (servidor con BCV_API_URL caída): respaldo = última tasa guardada.
      expect(usada).toBe(RATE_AYER)
      expect(Number(r.body.sale.total_bs)).toBe(r2(12.5 * RATE_AYER))
    } else {
      // Si la API respondió, la venta usa la tasa fresca recién guardada (tampoco se bloquea).
      expect(usada).toBe(Number(one(`SELECT rate FROM dollar_rates WHERE source='bcv' ORDER BY fetched_at DESC LIMIT 1`)))
      sql(`DELETE FROM dollar_rates WHERE id>${maxAntes} AND source='bcv'`)
    }
  } finally {
    sql(`UPDATE dollar_rates SET rate=${RATE}, fetched_at = NOW(3) + INTERVAL 2 SECOND, is_active=1 WHERE id=${rateRow}`)
    if (otras) sql(`UPDATE dollar_rates SET fetched_at = fetched_at + INTERVAL 30 DAY WHERE id IN (${otras})`)
  }
})

test('A4 — el cajero no ve costos en ninguna respuesta de api/sales* ni api/pos/*', async () => {
  const caj = await api('cashier')
  const fugas: string[] = []
  const revisar = async (nombre: string, r: { status(): number; json(): Promise<unknown> }): Promise<unknown> => {
    expect(r.status(), nombre).toBeLessThan(300)
    const j = await r.json()
    fugas.push(...clavesDeCosto(j).map(k => `${nombre} ${k}`))
    return j
  }
  const v = await revisar('POST /api/sales', await caj.post('/api/sales', { data: { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit' }], status: 'paid', origin: 'pos', payments: [efectivo(12.5)] } })) as Venta
  await revisar('GET /api/sales', await caj.get('/api/sales'))
  await revisar('GET /api/sales/[id]', await caj.get(`/api/sales/${v.sale.id}`))
  await revisar('GET /api/sales/[id]/ticket-data', await caj.get(`/api/sales/${v.sale.id}/ticket-data`))
  const d = await revisar('POST /api/pos/drafts', await caj.post('/api/pos/drafts', { data: { items: [{ product_id: prod.unidad, quantity: 1 }] } })) as { draft: { id: number } }
  await revisar('PATCH /api/pos/drafts/[id]', await caj.patch(`/api/pos/drafts/${d.draft.id}`, { data: { items: [{ product_id: prod.unidad, quantity: 2 }] } }))
  await revisar('GET /api/pos/drafts', await caj.get('/api/pos/drafts'))
  // /api/pos/cuentas solo responde con el Modo Caja activo (404 sin él): se enciende para esta lectura y se apaga.
  sql(`UPDATE businesses SET settings=JSON_SET(settings, '$.pos_modo_cuentas', true) WHERE id=${BID}`)
  try { await revisar('GET /api/pos/cuentas', await caj.get('/api/pos/cuentas')) } finally {
    sql(`UPDATE businesses SET settings=JSON_SET(settings, '$.pos_modo_cuentas', false) WHERE id=${BID}`)
  }
  await revisar('GET /api/pos/favoritos', await caj.get('/api/pos/favoritos'))
  await caj.dispose()
  expect(fugas, 'claves de costo visibles al cajero').toEqual([])
})

test('P0-3 — PATCH /api/sales/[id]/pay no devuelve cost_per_unit_usd al cajero', async () => {
  const p = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit' }], status: 'pending' })
  expect(p.status).toBe(201)
  const caj = await api('cashier')
  const r = await caj.patch(`/api/sales/${p.body.sale.id}/pay`, { data: { payments: [efectivo(12.5)] } })
  expect(r.status(), await r.text()).toBe(200)
  expect(clavesDeCosto(await r.json())).toEqual([])
  await caj.dispose()
})

test('P0-5 — PATCH /api/sales/[id]/pay rechaza ventas a crédito y devueltas: ni pago, ni cambio de estado, ni segundo descuento de stock', async () => {
  const adm = await api('admin')
  for (const status of ['credit', 'returned', 'partial_return'] as const) {
    const v = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit' }], status: 'credit', origin: 'credit', client_id: cliente })
    expect(v.status, JSON.stringify(v.body)).toBe(201)
    const id = v.body.sale.id
    if (status !== 'credit') sql(`UPDATE sales SET status='${status}' WHERE id=${id} AND business_id=${BID}`)
    const s0 = stock(prod.unidad)
    const r = await adm.patch(`/api/sales/${id}/pay`, { data: { payments: [efectivo(12.5)] } })
    expect(r.status(), `${status}: ${await r.text()}`).toBe(409)
    expect(one(`SELECT status FROM sales WHERE id=${id}`)).toBe(status)
    expect(num(`SELECT COUNT(*) FROM sale_payments WHERE sale_id=${id}`)).toBe(0)
    expect(stock(prod.unidad)).toBe(s0)
  }
  await adm.dispose()
})

/* ── P0: regresiones de lo corregido en esta rama ──────────────────────────────────────────────────────────── */

test('P0-1 — descuento de línea: el cajero no puede mandar discount_usd sin autorización ni dejar la línea en negativo', async () => {
  const s0 = stock(prod.unidad)
  const n0 = ventas()
  // Reproducción original: $1000 de descuento en una línea de $12,50 → venta pagada con total negativo.
  const neg = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit', discount_usd: 1000 }], status: 'paid', payments: [efectivo(0.01)] })
  expect(neg.status, JSON.stringify(neg.body)).toBe(422)
  // Producto "gratis" (descuento = línea) sin PIN: 403.
  const gratis = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit', discount_usd: 12.5 }], status: 'paid', payments: [efectivo(0.01)] })
  expect(gratis.status, JSON.stringify(gratis.body)).toBe(403)
  // Mismo truco por una venta pendiente que luego se cobra con /pay: rechazado al crearla.
  const pend = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit', discount_usd: 12.5 }], status: 'pending' })
  expect(pend.status).toBe(403)
  // PIN de cajero sobre el máximo (10 %): 403.
  const pinCaj = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 2, sale_mode: 'unit', discount_usd: 5 }], status: 'paid', payments: [efectivo(20)], override_auth_pin: PIN_CAJERO })
  expect(pinCaj.status).toBe(403)
  expect(ventas(), 'ninguna venta creada').toBe(n0)
  expect(stock(prod.unidad), 'stock intacto').toBe(s0)

  // Lo legítimo sigue funcionando: hasta el máximo del negocio sin PIN, y por encima con PIN de admin (flujo PIN → crédito/cotización).
  const dentro = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 2, sale_mode: 'unit', discount_usd: 2.5 }], status: 'paid', payments: [efectivo(22.5)] })
  expect(dentro.status, JSON.stringify(dentro.body)).toBe(201)
  expect(Number(dentro.body.sale.total_usd)).toBe(22.5)
  const conPin = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 2, sale_mode: 'unit', discount_usd: 5 }], status: 'credit', origin: 'credit', client_id: cliente, override_auth_pin: PIN_ADMIN })
  expect(conPin.status, JSON.stringify(conPin.body)).toBe(201)
  expect(Number(conPin.body.sale.total_usd)).toBe(20)
  const admin = await vender('admin', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit', discount_usd: 6 }], status: 'paid', payments: [efectivo(6.5)] })
  expect(admin.status, JSON.stringify(admin.body)).toBe(201)
  // Ni el admin puede descontar más que la línea.
  const adminNeg = await vender('admin', { items: [{ product_id: prod.unidad, quantity: 1, sale_mode: 'unit', discount_usd: 13 }], status: 'paid', payments: [efectivo(0.01)] })
  expect(adminNeg.status).toBe(422)

  // Borradores: el descuento de línea no entra por PATCH/POST /api/pos/drafts (luego se cobraría con /pay a ese total).
  // Las pruebas anteriores dejan borradores y el servidor limita 5 por cajero: se parte de cero.
  sql(`DELETE x FROM sale_items x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID} AND s.status='draft'`)
  sql(`DELETE FROM sales WHERE business_id=${BID} AND status='draft'`)
  const caj = await api('cashier')
  const d = await caj.post('/api/pos/drafts', { data: { items: [{ product_id: prod.unidad, quantity: 1, discount_usd: 12.5 }] } })
  expect(d.status(), await d.text()).toBe(400)
  const d2 = await caj.post('/api/pos/drafts', { data: { items: [{ product_id: prod.unidad, quantity: 1 }] } })
  const draftId = (await d2.json() as { draft: { id: number } }).draft.id
  const pt = await caj.patch(`/api/pos/drafts/${draftId}`, { data: { items: [{ product_id: prod.unidad, quantity: 1, discount_usd: 12.5 }] } })
  expect(pt.status(), await pt.text()).toBe(400)
  expect(Number(one(`SELECT total_usd FROM sales WHERE id=${draftId}`))).toBe(12.5)
  await caj.dispose()
})

test('P0-2 — variante de OTRO negocio en POST /api/sales: 422 y su stock no se toca', async () => {
  const antes = stockTalla(ajena.variante)
  const n0 = ventas()
  const r = await vender('cashier', { items: [{ product_id: prod.unidad, variant_id: ajena.variante, quantity: 3, sale_mode: 'unit' }], status: 'paid', payments: [efectivo(37.5)] })
  expect(r.status, JSON.stringify(r.body)).toBe(422)
  expect(stockTalla(ajena.variante), 'stock del negocio 80 intacto').toBe(antes)
  expect(ventas()).toBe(n0)
  // Variante propia pero de OTRO producto: también 422 (ya lo era: "Variante no corresponde").
  const otra = await vender('cashier', { items: [{ product_id: prod.unidad, variant_id: prod.tallaS, quantity: 1, sale_mode: 'unit' }], status: 'paid', payments: [efectivo(12.5)] })
  expect([400, 422]).toContain(otra.status)
  expect(stockTalla(prod.tallaS)).toBe(5)
})

test('P0-4 — anular una venta a crédito devuelve el stock que el crédito descontó', async () => {
  const s0 = stock(prod.unidad)
  const t0 = stockTalla(prod.tallaS)
  const r = await vender('cashier', { items: [{ product_id: prod.unidad, quantity: 2, sale_mode: 'unit' }, { product_id: prod.talla, variant_id: prod.tallaS, quantity: 1, sale_mode: 'unit' }], status: 'credit', origin: 'credit', client_id: cliente })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  expect(stock(prod.unidad)).toBe(s0 - 2)
  expect(stockTalla(prod.tallaS)).toBe(t0 - 1)
  const adm = await api('admin')
  const a = await adm.patch(`/api/sales/${r.body.sale.id}/void`, { data: { reason: 'ZZ anular crédito de prueba' } })
  expect(a.status(), await a.text()).toBe(200)
  await adm.dispose()
  expect(one(`SELECT status FROM sales WHERE id=${r.body.sale.id}`)).toBe('cancelled')
  expect(stock(prod.unidad), 'el crédito anulado devuelve las 2 unidades').toBe(s0)
  expect(stockTalla(prod.tallaS), 'y la talla').toBe(t0)
})
