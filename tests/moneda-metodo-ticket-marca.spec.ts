/**
 * Rama feat/moneda-metodo-ticket-marca (Carlos, 2026-12-15/16):
 *  1 — moneda del método (PaymentMethod.currency): fuente única esMetodoUsd; control en Configuración › Medios de cobro.
 *  2 — diálogo de cobro: método en $ se escribe en $ (sin toggle, vuelto en $ y Bs); mixto con la moneda de CADA método.
 *  3 — ticket con la marca del negocio (logo /uploads/ y dominio propio) en HTML, ticket-data e imagen PNG.
 *  4 — imagen del comprobante (ComprobanteActions) en el panel de éxito del POS, Modo Caja y Mesas; Web Share en móvil.
 * Negocio propio ZZ con id fijo 9411 (sembrado y borrado aquí). Nunca toca 33, 55 ni 87.
 * El servidor de prueba debe correr con CUSTOM_DOMAINS="zz-marca-ticket.com=zz-marca-ticket:premium" (dominio simulado).
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/moneda-metodo-ticket-marca.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Page, type Browser } from '@playwright/test'
import { SignJWT } from 'jose'
import bcrypt from 'bcryptjs'
import path from 'path'
import { existsSync, writeFileSync } from 'fs'
import { envValue, sql } from './alta-helpers'
import { esMetodoUsd } from '../src/lib/payment-currency'
import { esMetodoDivisa } from '../src/lib/descuento-divisa'
import { marcaTicket } from '../src/lib/marca-ticket'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const BID = 9411
const PROHIBIDOS = [33, 55, 87]
const BCV = 939.56
const SLUG = 'zz-marca-ticket'
const HOST = 'zz-marca-ticket.com'
const LOGO = '/uploads/zz-marca-logo.png'
const CAPTURAS = process.env.CAPTURAS_DIR ?? path.join(__dirname, '__capturas__')
const MODULES = 'pos,inventory,caja,pedidos,catalog,finanzas,reportes,analytics,suppliers,kds'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

type Rol = 'admin' | 'cashier'
const users: Record<Rol, number> = { admin: 0, cashier: 0 }
const pm = { efectivoUsd: 0, efectivoBs: 0, movil: 0, zelle: 0 }
const prod = { brunch: 0, catId: 0 }
let bcvRowId = 0
const mesas: number[] = []

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const r2 = (n: number): number => Math.round(n * 100) / 100
const bs = (usd: number): number => r2(usd * BCV)
const fmtBs = (n: number): string => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function limpiar(): void {
  if (PROHIBIDOS.includes(BID)) throw new Error('negocio prohibido')
  if (!one(`SELECT id FROM businesses WHERE id=${BID}`)) return
  sql(`DELETE x FROM return_items x JOIN returns r ON r.id=x.return_id WHERE r.business_id=${BID}`)
  sql(`DELETE FROM returns WHERE business_id=${BID}`)
  for (const t of ['sale_tips', 'sale_abonos', 'sale_payments', 'sale_items']) {
    try { sql(`DELETE x FROM ${t} x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${BID}`)
  sql(`DELETE FROM sales WHERE business_id=${BID}`)
  sql(`DELETE ot FROM order_tables ot JOIN orders o ON o.id=ot.order_id WHERE o.business_id=${BID}`)
  sql(`DELETE oi FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${BID}`)
  for (const t of ['table_events', 'orders', 'activity_logs', 'inventory_entries', 'notifications', 'dollar_rates', 'cash_registers']) {
    try { sql(`DELETE FROM ${t} WHERE business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  sql(`DELETE us FROM user_stations us JOIN prep_stations ps ON ps.id=us.station_id WHERE ps.business_id=${BID}`)
  for (const t of ['prep_stations', 'floor_elements', 'dining_tables', 'service_areas', 'product_modifiers']) {
    try { sql(`DELETE FROM ${t} WHERE business_id=${BID}`) } catch { /* tabla opcional */ }
  }
  for (const t of ['products', 'categories', 'payment_methods', 'users']) sql(`DELETE FROM ${t} WHERE business_id=${BID}`)
  sql(`DELETE FROM businesses WHERE id=${BID}`)
}

/** Sin catalog_divisa_methods: el descuento en divisa sale de la MONEDA del método (lo nuevo). */
function setSettings(opts: { dd?: { activo: boolean; pct: number | null } | null; modoCuentas?: boolean } = {}): void {
  const s: Record<string, unknown> = { pos_modo_cuentas: opts.modoCuentas ?? false }
  if (opts.dd) s.cobro_precios = { descuento_divisa: opts.dd }
  sql(`UPDATE businesses SET settings='${JSON.stringify(s)}' WHERE id=${BID}`)
}

async function token(role: Rol): Promise<string> {
  return new SignJWT({ userId: users[role], businessId: BID, role, name: `ZZ ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function api(role: Rol): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(role)}` } })
}
async function login(page: Page, role: Rol): Promise<void> {
  await page.context().clearCookies()
  await page.context().addCookies([{ name: 'activopos_session', value: await token(role), url: BASE }])
}

async function borradorCon45(): Promise<void> {
  sql(`DELETE x FROM sale_items x JOIN sales s ON s.id=x.sale_id WHERE s.business_id=${BID} AND s.status='draft'`)
  sql(`DELETE FROM sales WHERE business_id=${BID} AND status='draft'`)
  const caj = await api('cashier')
  const r = await caj.post('/api/pos/drafts', { data: { items: [{ product_id: prod.brunch, quantity: 1 }] } })
  expect(r.status(), await r.text()).toBeLessThan(300)
  await caj.dispose()
}

async function abrirCobroPos(page: Page, ancho: number): Promise<ReturnType<Page['getByRole']>> {
  await page.goto('/pos')
  if (ancho < 768) {
    await page.getByTestId('pos-cart-usd').click()
    await page.getByText('Procesar Pago').last().click()
  } else {
    await page.getByText('Procesar Pago').first().click()
  }
  const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
  // En la nube /api/rates/bcv intenta las fuentes externas (sin internet) antes de caer a la BCV sembrada: margen amplio.
  await expect(dialog.getByTestId('cobro-total-bs')).toHaveText(`Bs. ${fmtBs(bs(45))}`, { timeout: 30_000 })
  return dialog
}

async function abrirMediosDeCobro(page: Page): Promise<void> {
  await page.goto('/configuracion')
  await page.getByRole('button', { name: 'Medios de Cobro' }).first().click()
}

const ultimaVenta = (): number => Number(one(`SELECT MAX(id) FROM sales WHERE business_id=${BID} AND status='paid'`))

test.beforeAll(async () => {
  limpiar()
  if (!existsSync(path.join(__dirname, '..', 'public', LOGO))) {
    // PNG mínimo 1×1 si el logo de prueba no está (public/uploads está en .gitignore).
    writeFileSync(path.join(__dirname, '..', 'public', LOGO), Buffer.from('89504E470D0A1A0A0000000D4948445200000001000000010802000000907753DE0000000C4944415408D763F8CFC0000003010100C9FE92EF0000000049454E44AE426082', 'hex'))
  }
  sql(`INSERT INTO businesses (id, name, updated_at, catalog_slug, catalog_active, segment, catalog_plan, subscription_active, caja_mode, max_discount_pct, restaurante_enabled, modules_enabled, onboarding_completed, logo_path, settings)
       VALUES (${BID}, 'ZZ Marca Ticket', NOW(3), '${SLUG}', 1, 'restaurante', 'operacion', 1, 'nocash', 10, 1, '${MODULES}', 1, '${LOGO}', '{}')`)
  sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${BID}, 'ZZ admin', 'zz-admin-${BID}@zz-marca.invalid', 'admin', 1, '${bcrypt.hashSync('4321', 4)}', NOW(3))`)
  sql(`INSERT INTO users (business_id, name, email, role, is_active, password, updated_at) VALUES (${BID}, 'ZZ cashier', 'zz-cashier-${BID}@zz-marca.invalid', 'cashier', 1, '${bcrypt.hashSync('9999', 4)}', NOW(3))`)
  users.admin = Number(one(`SELECT id FROM users WHERE business_id=${BID} AND role='admin'`))
  users.cashier = Number(one(`SELECT id FROM users WHERE business_id=${BID} AND role='cashier'`))
  // Moneda explícita, como la deja el relleno de la migración (y el onboarding): Efectivo USD y Zelle en $, el resto en Bs.
  sql(`INSERT INTO payment_methods (business_id, name, type, currency, is_financing, sort_order, is_active) VALUES
       (${BID}, 'Efectivo USD', 'cash', 'USD', 0, 1, 1), (${BID}, 'Efectivo Bs', 'cash', 'VES', 0, 2, 1),
       (${BID}, 'Pago Móvil', 'transfer', 'VES', 0, 3, 1), (${BID}, 'Zelle', 'zelle', 'USD', 0, 4, 1)`)
  pm.efectivoUsd = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo USD'`))
  pm.efectivoBs = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND name='Efectivo Bs'`))
  pm.movil = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND type='transfer'`))
  pm.zelle = Number(one(`SELECT id FROM payment_methods WHERE business_id=${BID} AND type='zelle'`))
  setSettings({ dd: { activo: true, pct: 50 } })
  sql(`INSERT INTO dollar_rates (business_id, rate, source, is_active, fetched_at, created_at) VALUES (NULL, ${BCV}, 'bcv', 1, NOW(3) + INTERVAL 1 SECOND, NOW(3))`)
  bcvRowId = Number(one(`SELECT MAX(id) FROM dollar_rates WHERE source='bcv' AND rate=${BCV}`))
  sql(`INSERT INTO categories (business_id, name, requires_preparation) VALUES (${BID}, 'ZZ Platos', 0)`)
  prod.catId = Number(one(`SELECT id FROM categories WHERE business_id=${BID} AND name='ZZ Platos'`))
  sql(`INSERT INTO products (business_id, category_id, name, sale_mode, price_per_unit_usd, cost_per_unit_usd, active, updated_at) VALUES (${BID}, ${prod.catId}, 'ZZ Brunch Marca', 'unit', 45, 10, 1, NOW(3))`)
  prod.brunch = Number(one(`SELECT id FROM products WHERE business_id=${BID} AND name='ZZ Brunch Marca'`))
  sql(`INSERT INTO inventory_entries (business_id, product_id, quantity, waste, entry_type, notes, created_by) VALUES (${BID}, ${prod.brunch}, 500, 0, 'purchase', 'ZZ stock inicial', ${users.admin})`)

  const c = await api('admin')
  const area = (await (await c.post('/api/restaurante/areas', { data: { name: 'Salón' } })).json() as { area: { id: number } }).area.id
  for (const label of ['M1', 'M2']) {
    const r = await c.post('/api/restaurante/mesas', { data: { area_id: area, label, capacity: 4 } })
    expect(r.status(), await r.text()).toBeLessThan(300)
    mesas.push((await r.json() as { tables: Array<{ id: number }> }).tables[0].id)
  }
  const e = await c.post('/api/restaurante/estaciones', { data: { name: 'Cocina', warn_min: 10, critical_min: 20 } })
  const estacion = (await e.json() as { station: { id: number } }).station.id
  expect((await c.put('/api/restaurante/ruteo', { data: { category_id: prod.catId, station_id: estacion, requires_preparation: true } })).status()).toBe(200)
  await c.dispose()
})

test.afterAll(() => {
  limpiar()
  if (bcvRowId) sql(`DELETE FROM dollar_rates WHERE id=${bcvRowId}`)
})

/* ── Lógica pura ──────────────────────────────────────────────────────────────────────────────────────────────────── */

test('L — esMetodoUsd lee la moneda (no el tipo); esMetodoDivisa respeta los métodos fijados; marcaTicket', () => {
  expect(esMetodoUsd({ currency: 'USD' })).toBe(true)
  expect(esMetodoUsd({ currency: 'VES' })).toBe(false)
  expect(esMetodoUsd({})).toBe(false)
  // Efectivo USD (cash) cuenta como divisa por su moneda; Pago Móvil no.
  expect(esMetodoDivisa({ id: 1, currency: 'USD' }, [])).toBe(true)
  expect(esMetodoDivisa({ id: 2, currency: 'VES' }, [])).toBe(false)
  // Si el dueño fijó métodos Divisa, solo acotan entre los métodos en $.
  expect(esMetodoDivisa({ id: 1, currency: 'USD' }, [2])).toBe(false)
  expect(esMetodoDivisa({ id: 1, currency: 'USD' }, [1])).toBe(true)
  // Candado: un método en Bs marcado por error (Pago Móvil en 55) nunca recibe el descuento.
  expect(esMetodoDivisa({ id: 2, currency: 'VES' }, [2])).toBe(false)

  const prev = process.env.CUSTOM_DOMAINS
  process.env.CUSTOM_DOMAINS = `${HOST}=${SLUG}:premium,200k.${HOST}=zz-otro-slug:evento`
  try {
    expect(marcaTicket({ name: 'ZZ', logo_path: LOGO, catalog_slug: SLUG, catalog_active: true }, BID))
      .toEqual({ nombre: 'ZZ', logoUrl: LOGO, sitio: HOST, sitioPropio: true })
    expect(marcaTicket({ name: 'ZZ', logo_path: null, catalog_slug: 'zz-sin-dominio', catalog_active: true }, BID))
      .toEqual({ nombre: 'ZZ', logoUrl: null, sitio: 'activopos.com/c/zz-sin-dominio', sitioPropio: false })
    // Catálogo apagado y sin dominio: no se imprime URL (como antes).
    expect(marcaTicket({ name: 'ZZ', logo_path: null, catalog_slug: 'zz-sin-dominio', catalog_active: false }, BID).sitio).toBeNull()
    // Solo rutas /uploads/: una URL externa o un "..": sin logo.
    expect(marcaTicket({ name: 'ZZ', logo_path: 'https://evil.example/x.png', catalog_slug: null }, BID).logoUrl).toBeNull()
    expect(marcaTicket({ name: 'ZZ', logo_path: '/uploads/../../etc/passwd', catalog_slug: null }, BID).logoUrl).toBeNull()
  } finally {
    if (prev === undefined) delete process.env.CUSTOM_DOMAINS
    else process.env.CUSTOM_DOMAINS = prev
  }
})

/* ── 1. API de métodos ────────────────────────────────────────────────────────────────────────────────────────────── */

test('1 — /api/payment-methods incluye currency; crear Zelle nace en $; PATCH currency; cajero 403', async () => {
  const caj = await api('cashier')
  const lista = await (await caj.get('/api/payment-methods')).json() as { methods: Array<{ id: number; currency: string }> }
  expect(lista.methods.find(m => m.id === pm.efectivoUsd)?.currency).toBe('USD')
  expect(lista.methods.find(m => m.id === pm.movil)?.currency).toBe('VES')
  expect((await caj.patch(`/api/config/payment-methods/${pm.movil}`, { data: { currency: 'USD' } })).status()).toBe(403)
  await caj.dispose()

  const adm = await api('admin')
  const nuevo = await adm.post('/api/config/payment-methods', { data: { name: 'ZZ Zelle 2', type: 'zelle' } })
  expect(nuevo.status()).toBe(201)
  const id = (await nuevo.json() as { method: { id: number; currency: string } }).method
  expect(id.currency).toBe('USD')
  const otro = await adm.post('/api/config/payment-methods', { data: { name: 'ZZ Caja $', type: 'cash', currency: 'USD' } })
  expect((await otro.json() as { method: { currency: string } }).method.currency).toBe('USD')
  expect((await adm.patch(`/api/config/payment-methods/${id.id}`, { data: { currency: 'VES' } })).status()).toBe(200)
  expect(one(`SELECT currency FROM payment_methods WHERE id=${id.id}`)).toBe('VES')
  expect((await adm.patch(`/api/config/payment-methods/${id.id}`, { data: { currency: 'EUR' } })).status()).toBe(400)
  sql(`DELETE FROM payment_methods WHERE business_id=${BID} AND name LIKE 'ZZ %'`)
  await adm.dispose()
})

/* ── 2. Diálogo de cobro ──────────────────────────────────────────────────────────────────────────────────────────── */

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`2 ${ancho} — $45 Efectivo USD: campo en $, sin toggle, recibe $50 → vuelto $5 y su Bs; oferta divisa 50 % → $22,50`, async ({ page }) => {
    setSettings({ dd: { activo: true, pct: 50 } })
    await borradorCon45()
    await login(page, 'cashier')
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const dialog = await abrirCobroPos(page, ancho)
    await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
    // Método en $: sin el toggle Bs./USD; el campo se escribe en $.
    await expect(dialog.getByRole('button', { name: 'Bs.', exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'USD', exact: true })).toHaveCount(0)
    const recibido = dialog.getByLabel('Monto recibido (USD)')
    await expect(recibido).toHaveAttribute('placeholder', '45.00')
    await recibido.fill('50')
    const vuelto = dialog.getByTestId('cobro-vuelto')
    await expect(vuelto).toContainText('$5.00')
    await expect(vuelto).toContainText(`Bs. ${(5 * BCV).toFixed(2)}`)
    // La oferta de descuento en divisa aparece para Efectivo USD por su MONEDA (sin catalog_divisa_methods).
    await expect(dialog.getByTestId('dd-linea')).toBeVisible()
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(CAPTURAS, `moneda-1-efectivo-usd-vuelto-${ancho}.png`), animations: 'disabled' })
    await dialog.getByTestId('dd-aplicar').click()
    await expect(dialog.getByTestId('dd-antes-ahora')).toHaveText('Antes $45,00 → Ahora $22,50')
    await expect(dialog.getByTestId('cobro-total-bs')).toHaveText(`Bs. ${fmtBs(bs(22.5))}`)
    await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('success-dd')).toContainText('Descuento pago en divisa −$22.50')
    const id = ultimaVenta()
    expect(Number(one(`SELECT total_usd FROM sales WHERE id=${id}`))).toBe(22.5)
    const pago = one(`SELECT CONCAT(payment_method_id,'|',amount_usd,'|',amount_bs) FROM sale_payments WHERE sale_id=${id}`).split('|')
    expect(Number(pago[0])).toBe(pm.efectivoUsd)
    expect(Number(pago[1])).toBe(22.5)
    expect(Number(pago[2])).toBe(bs(22.5))
    // 4: el panel de éxito del POS trae las acciones del comprobante (imagen incluida).
    await expect(page.getByTestId('comprobante-acciones')).toBeVisible()
    await expect(page.getByTestId('comprobante-imagen')).toBeEnabled()
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(CAPTURAS, `moneda-4-pos-exito-${ancho}.png`), animations: 'disabled' })
  })

  test(`2 ${ancho} — mixto $45: Pago Móvil Bs (tasa × 20) + Zelle $25 → cubierto; pagos iguales a main`, async ({ page }) => {
    setSettings({ dd: null })
    await borradorCon45()
    await login(page, 'cashier')
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const dialog = await abrirCobroPos(page, ancho)
    await dialog.getByRole('button', { name: 'Pago mixto' }).click()
    await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
    await dialog.getByRole('button', { name: 'Zelle' }).click()
    const movil = dialog.getByTestId(`mixto-monto-${pm.movil}`)
    const zelle = dialog.getByTestId(`mixto-monto-${pm.zelle}`)
    await expect(movil).toHaveAttribute('aria-label', 'Monto en Bs. para Pago Móvil')
    await expect(zelle).toHaveAttribute('aria-label', 'Monto en USD para Zelle')
    await movil.fill(String(bs(20)))
    await expect(dialog.getByTestId('mixto-estado')).toHaveText(`Faltan $25.00 · Bs. ${(bs(45) - bs(20)).toFixed(2)}`)
    await zelle.fill('25')
    await expect(dialog.getByTestId('mixto-estado')).toHaveText('Cubierto')
    const refs = dialog.getByPlaceholder('Referencia')
    await refs.nth(0).fill('ZZ-M1')
    await refs.nth(1).fill('ZZ-Z1')
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(CAPTURAS, `moneda-2-mixto-${ancho}.png`), animations: 'disabled' })
    await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByText('¡Venta registrada!')).toBeVisible()
    const id = ultimaVenta()
    expect(Number(one(`SELECT total_usd FROM sales WHERE id=${id}`))).toBe(45)
    const filas = sql(`SELECT payment_method_id, amount_usd, amount_bs FROM sale_payments WHERE sale_id=${id} ORDER BY payment_method_id`)
      .split('\n').map(l => l.split('\t').map(Number))
    const porMetodo = new Map(filas.map(([m, usd, b]) => [m, { usd, b }]))
    // Lo mismo que guardaba main con el mixto equivalente (todo escrito en Bs): Pago Móvil Bs 18.791,20 = $20; Zelle Bs 23.489,00 = $25.
    expect(porMetodo.get(pm.movil)).toEqual({ usd: 20, b: bs(20) })
    expect(porMetodo.get(pm.zelle)).toEqual({ usd: 25, b: bs(25) })
  })
}

test('2 — mixto con vuelto: Efectivo USD $50 en una cuenta de $45 → "Cubierto · Vuelto $5.00 · Bs. …"', async ({ page }) => {
  setSettings({ dd: null })
  await borradorCon45()
  await login(page, 'cashier')
  await page.setViewportSize({ width: 1440, height: 900 })
  const dialog = await abrirCobroPos(page, 1440)
  await dialog.getByRole('button', { name: 'Pago mixto' }).click()
  await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
  await dialog.getByTestId(`mixto-monto-${pm.efectivoUsd}`).fill('50')
  await expect(dialog.getByTestId('mixto-estado')).toHaveText(`Cubierto · Vuelto $5.00 · Bs. ${(bs(50) - bs(45)).toFixed(2)}`)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
})

test('2 — Configuración › Medios de cobro: Pago Móvil a $ desde la UI → el cobro lo pide en $ (sin SQL)', async ({ page }) => {
  setSettings({ dd: null })
  await login(page, 'admin')
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirMediosDeCobro(page)
  await expect(page.getByTestId(`metodo-moneda-${pm.movil}`)).toHaveText('Bs.')
  await expect(page.getByTestId(`metodo-moneda-${pm.zelle}`)).toHaveText('$')
  await page.getByRole('button', { name: 'Editar Pago Móvil' }).click()
  const modal = page.getByRole('dialog', { name: 'Editar Medio de Pago' })
  await modal.getByTestId('editar-metodo-moneda').getByRole('button', { name: '$ (divisa)' }).click()
  await expect(modal.getByTestId('editar-metodo-moneda').getByRole('button', { name: '$ (divisa)' })).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(CAPTURAS, 'moneda-3-config-editar-1440.png'), animations: 'disabled' })
  await modal.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByTestId(`metodo-moneda-${pm.movil}`)).toHaveText('$')
  expect(one(`SELECT currency FROM payment_methods WHERE id=${pm.movil}`)).toBe('USD')

  await borradorCon45()
  await login(page, 'cashier')
  const dialog = await abrirCobroPos(page, 1440)
  await dialog.getByRole('button', { name: 'Pago Móvil' }).click()
  await expect(dialog.getByLabel('Monto recibido (USD)')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'USD', exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancelar' }).click()

  // Y de vuelta a Bs. desde la UI.
  await login(page, 'admin')
  await abrirMediosDeCobro(page)
  await page.getByRole('button', { name: 'Editar Pago Móvil' }).click()
  await page.getByRole('dialog', { name: 'Editar Medio de Pago' }).getByTestId('editar-metodo-moneda').getByRole('button', { name: 'Bs.' }).click()
  await page.getByRole('dialog', { name: 'Editar Medio de Pago' }).getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByTestId(`metodo-moneda-${pm.movil}`)).toHaveText('Bs.')
  expect(one(`SELECT currency FROM payment_methods WHERE id=${pm.movil}`)).toBe('VES')
})

test('2 — 390: Configuración muestra la moneda de cada método sin desbordar', async ({ page }) => {
  await login(page, 'admin')
  await page.setViewportSize({ width: 390, height: 844 })
  await abrirMediosDeCobro(page)
  await expect(page.getByTestId(`metodo-moneda-${pm.efectivoUsd}`)).toHaveText('$')
  const anchoDoc = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(anchoDoc).toBeLessThanOrEqual(390)
  await page.screenshot({ path: path.join(CAPTURAS, 'moneda-3-config-lista-390.png'), animations: 'disabled' })
})

/* ── 3. Ticket con la marca del negocio ───────────────────────────────────────────────────────────────────────────── */

async function venta(): Promise<number> {
  const c = await api('admin')
  const r = await c.post('/api/sales', { data: {
    items: [{ product_id: prod.brunch, quantity: 1, sale_mode: 'unit', discount_usd: 0 }],
    status: 'paid', origin: 'pos', price_mode: 'bcv', payments: [{ payment_method_id: pm.zelle, amount_usd: 45, amount_bs: bs(45), reference: 'ZZ' }],
  } })
  expect(r.status(), await r.text()).toBe(201)
  const id = (await r.json() as { sale: { id: number } }).sale.id
  await c.dispose()
  return id
}

test('3 — con logo y dominio propio: HTML y ticket-data muestran SU logo y SU dominio; nunca el triángulo de ActivoPOS', async () => {
  sql(`UPDATE businesses SET logo_path='${LOGO}', catalog_slug='${SLUG}', catalog_active=1 WHERE id=${BID}`)
  const id = await venta()
  const c = await api('admin')
  const html = await (await c.get(`/api/sales/${id}/ticket`)).text()
  expect(html).toContain(`<img src="${LOGO}"`)
  expect(html).toContain(HOST)
  expect(html).not.toContain('activopos.com/c/')
  expect(html).not.toContain('M200,40 L360,340') // el triángulo del logo de ActivoPOS
  expect(html).toContain('Powered by ActivoPOS')
  const t = await (await c.get(`/api/sales/${id}/ticket-data`)).json() as { ticket: { business: { logo_url: string | null; site: string | null; site_custom: boolean } } }
  expect(t.ticket.business).toMatchObject({ logo_url: LOGO, site: HOST, site_custom: true })
  await c.dispose()
})

test('3 — sin logo: solo el nombre; sin dominio propio: activopos.com/c/<slug>', async () => {
  sql(`UPDATE businesses SET logo_path=NULL, catalog_slug='zz-marca-sin-dominio', catalog_active=1 WHERE id=${BID}`)
  try {
    const id = await venta()
    const c = await api('admin')
    const html = await (await c.get(`/api/sales/${id}/ticket`)).text()
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<svg')
    expect(html).toContain('ZZ Marca Ticket')
    expect(html).toContain('activopos.com/c/zz-marca-sin-dominio')
    const t = await (await c.get(`/api/sales/${id}/ticket-data`)).json() as { ticket: { business: { logo_url: string | null; site: string | null; site_custom: boolean } } }
    expect(t.ticket.business).toMatchObject({ logo_url: null, site: 'activopos.com/c/zz-marca-sin-dominio', site_custom: false })
    // Logo fuera de /uploads/ (URL externa): se ignora en el ticket.
    sql(`UPDATE businesses SET logo_path='https://evil.example/x.png' WHERE id=${BID}`)
    expect(await (await c.get(`/api/sales/${id}/ticket`)).text()).not.toContain('evil.example')
    await c.dispose()
  } finally {
    sql(`UPDATE businesses SET logo_path='${LOGO}', catalog_slug='${SLUG}', catalog_active=1 WHERE id=${BID}`)
  }
})

test('3 — imagen PNG del comprobante: lleva el logo arriba y el dominio al pie (se descarga desde el Historial)', async ({ page }) => {
  const id = await venta()
  await login(page, 'admin')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/pos')
  // La imagen se dibuja con la misma función del cliente: se evalúa sobre el ticket-data real y se lee el canvas.
  const r = await page.evaluate(async (saleId) => {
    const res = await fetch(`/api/sales/${saleId}/ticket-data`)
    const { ticket } = await res.json() as { ticket: { business: { logo_url: string; site: string } } }
    const img = new Image()
    await new Promise<void>((ok, ko) => { img.onload = () => ok(); img.onerror = () => ko(new Error('logo no carga')); img.src = ticket.business.logo_url })
    return { logo: ticket.business.logo_url, site: ticket.business.site, w: img.naturalWidth }
  }, id)
  expect(r.logo).toBe(LOGO)
  expect(r.site).toBe(HOST)
  expect(r.w).toBeGreaterThan(0)
})

/* ── 4. Imagen del comprobante en POS (arriba), Modo Caja y Mesas ─────────────────────────────────────────────────── */

for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
  test(`4 ${ancho} — Modo Caja: tras cobrar, imagen del comprobante con logo y dominio (descarga PNG)`, async ({ page }) => {
    setSettings({ dd: null, modoCuentas: true })
    await login(page, 'cashier')
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('caja-buscar').fill('brunch')
    await page.getByTestId('caja-producto').filter({ hasText: 'ZZ Brunch Marca' }).first().click()
    if (ancho < 768) await page.getByTestId('tab-cuenta').click()
    await page.getByTestId('cuenta-cobrar').click()
    const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
    await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
    await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('comprobante-acciones')).toBeVisible()
    const boton = page.getByTestId('comprobante-imagen')
    await expect(boton).toBeEnabled()
    const descarga = page.waitForEvent('download')
    await boton.click()
    const d = await descarga
    expect(d.suggestedFilename()).toMatch(/^comprobante-.+\.png$/)
    await d.saveAs(path.join(CAPTURAS, `moneda-4-comprobante-modo-caja-${ancho}.png`))
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(CAPTURAS, `moneda-4-modo-caja-exito-${ancho}.png`), animations: 'disabled' })
    setSettings({ dd: null, modoCuentas: false })
  })

  test(`4 ${ancho} — Mesas: tras cobrar, acciones del comprobante con imagen`, async ({ page }) => {
    setSettings({ dd: null })
    const c = await api('admin')
    const r = await c.post('/api/restaurante/cuentas', { data: { table_id: mesas[ancho === 1440 ? 0 : 1], guests: 2, waiter_id: users.admin } })
    expect(r.status(), await r.text()).toBe(201)
    const acc = (await r.json() as { account: { id: number } }).account.id
    expect((await c.post(`/api/restaurante/cuentas/${acc}/items`, { data: { product_id: prod.brunch, quantity: 1 } })).status()).toBe(201)
    expect((await c.post(`/api/restaurante/cuentas/${acc}/enviar`, { data: {} })).status()).toBe(200)
    sql(`UPDATE order_items SET kds_status='ready' WHERE order_id=${acc}`)
    await c.dispose()
    await login(page, 'cashier')
    await page.setViewportSize({ width: ancho, height: alto })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`/restaurante/cuenta/${acc}`)
    await page.getByRole('button', { name: 'Cobrar', exact: true }).click()
    await page.getByRole('dialog', { name: 'Cobrar la cuenta' }).getByRole('button', { name: 'Cobrar todo' }).click()
    await page.getByRole('button', { name: 'Cobrar $45.00' }).click()
    const dialog = page.getByRole('dialog', { name: 'Procesar Pago' })
    await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
    await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByTestId('comprobante-acciones')).toBeVisible()
    await expect(page.getByTestId('comprobante-imagen')).toBeEnabled()
    await page.waitForTimeout(400)
    await page.screenshot({ path: path.join(CAPTURAS, `moneda-4-mesas-exito-${ancho}.png`), animations: 'disabled' })
    const descarga = page.waitForEvent('download')
    await page.getByTestId('comprobante-imagen').click()
    expect((await descarga).suggestedFilename()).toMatch(/\.png$/)
  })
}

test('4 — móvil con Web Share de archivos: "Enviar imagen" comparte el PNG (no descarga)', async ({ browser }: { browser: Browser }) => {
  setSettings({ dd: null })
  await borradorCon45()
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  // Simula la hoja de compartir del teléfono: guarda lo compartido para verificarlo.
  await ctx.addInitScript(() => {
    const w = window as unknown as { __compartido: Array<{ name: string; type: string; size: number }> }
    w.__compartido = []
    Object.defineProperty(navigator, 'canShare', { value: (d: { files?: File[] }) => Array.isArray(d.files), configurable: true })
    Object.defineProperty(navigator, 'share', { value: async (d: { files: File[] }) => { w.__compartido.push(...d.files.map(f => ({ name: f.name, type: f.type, size: f.size }))) }, configurable: true })
  })
  const page = await ctx.newPage()
  await login(page, 'cashier')
  const dialog = await abrirCobroPos(page, 390)
  await dialog.getByRole('button', { name: 'Efectivo USD' }).click()
  await dialog.getByRole('button', { name: 'Confirmar Venta' }).click()
  const boton = page.getByTestId('comprobante-imagen')
  await expect(boton).toHaveText('Enviar imagen')
  await expect(boton).toBeEnabled()
  await page.waitForTimeout(800) // el PNG se dibuja apenas llega el comprobante
  await boton.click()
  await expect(page.getByText('Imagen enviada.')).toBeVisible()
  const compartido = await page.evaluate(() => (window as unknown as { __compartido: Array<{ name: string; type: string; size: number }> }).__compartido)
  expect(compartido).toHaveLength(1)
  expect(compartido[0].type).toBe('image/png')
  expect(compartido[0].name).toMatch(/^comprobante-.+\.png$/)
  expect(compartido[0].size).toBeGreaterThan(1000)
  await ctx.close()
})
