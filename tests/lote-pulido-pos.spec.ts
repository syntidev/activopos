/**
 * Lote de pulido POS/Pedidos (rama fix/lote-pulido-pos, 2026-12-15). Un bloque por punto del prompt:
 *  P1 cancelar pedido con venta → 409 · P2 detalle con líneas por peso · P3 descuento máximo del cajero · P4 nota del menú ⋯
 *  P6 Partes iguales · P8 anular cuenta marchada → ANULADO · P10 precio manual del borrador (recarga y PIN ya autorizado).
 * Tenant propio "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/lote-pulido-pos.spec.ts
 * Capturas: CAPTURAS_DIR=<carpeta> (por defecto tests/__capturas__).
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import path from 'path'
import bcrypt from 'bcryptjs'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { apiCaja, BASE, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, setModo, type CajaTenant, type Menu } from './helpers/modo-caja'
import { repartirPartes } from '../src/lib/pos-partes'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const CAPTURAS = process.env.CAPTURAS_DIR ?? path.join(__dirname, '__capturas__')
const r2 = (n: number): number => Math.round(n * 100) / 100
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

/* ── Lógica pura ───────────────────────────────────────────────────────────────────────────────────────────────── */

test('L6a — repartirPartes: céntimos hacia abajo, la última absorbe el redondeo, suma exacta en $ y Bs, 2–10', () => {
  const p = repartirPartes(10, 4125.5, 3)
  expect(p.map(x => x.usd)).toEqual([3.33, 3.33, 3.34])
  expect(p.map(x => x.bs)).toEqual([1375.16, 1375.16, 1375.18])
  for (const [usd, bs, n] of [[27, 11137.5, 7], [0.05, 20.63, 4], [99.99, 41245.88, 10]] as const) {
    const q = repartirPartes(usd, bs, n)
    expect(q).toHaveLength(n)
    expect(r2(q.reduce((a, x) => a + x.usd, 0))).toBe(usd)
    expect(r2(q.reduce((a, x) => a + x.bs, 0))).toBe(bs)
    expect(q.slice(0, -1).every(x => x.usd === q[0].usd && x.bs === q[0].bs)).toBe(true)
  }
  expect(repartirPartes(10, 10, 1)).toHaveLength(2)
  expect(repartirPartes(10, 10, 15)).toHaveLength(10)
})

/* ── Tenant ZZ ─────────────────────────────────────────────────────────────────────────────────────────────────── */

let t: CajaTenant
let menu: Menu
let cerveza = 0
let queso = 0
let rate = 0
let abriCaja = false
let cajeroId = 0
let pinAdminId = 0
const PIN = '4321'
const CAJERO_EMAIL = 'zzcaja-lote-cajero@example.test'
const PIN_EMAIL = 'zzcaja-lote-pin@example.test'

async function apiComo(userId: number, role: 'cashier' | 'admin'): Promise<APIRequestContext> {
  const token = await new SignJWT({ userId, businessId: t.businessId, role, name: role === 'cashier' ? 'ZZ Cajero Lote' : 'ZZ Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
}

function limpiarVentas(): void {
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId}`).split('\n').filter(Boolean)
  if (ids.length > 0) {
    const l = ids.join(',')
    sql(`DELETE FROM sale_payments WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sale_items WHERE sale_id IN (${l})`)
    sql(`UPDATE orders SET sale_id=NULL WHERE business_id=${t.businessId}`)
    sql(`DELETE FROM sales WHERE business_id=${t.businessId}`)
  }
  const orders = sql(`SELECT id FROM orders WHERE business_id=${t.businessId}`).split('\n').filter(Boolean)
  if (orders.length > 0) sql(`DELETE FROM order_items WHERE order_id IN (${orders.join(',')})`)
  sql(`DELETE FROM orders WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${t.businessId}`)
}

function venta(status: string, opts: { extraDe?: number } = {}): number {
  const ticket = `ZZL-${Date.now() % 1_000_000}-${Math.floor(Math.random() * 1000)}`
  sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, extra_of_order_id, updated_at)
       VALUES (${t.businessId}, ${t.adminId}, '${ticket}', '${status}', 'pos', 8, 3200, 400, ${opts.extraDe ?? 'NULL'}, NOW(3))`)
  return Number(one(`SELECT id FROM sales WHERE ticket_number='${ticket}'`))
}

function pedido(opts: { saleId?: number; items?: Array<{ productId: number; nombre: string; q: number; precio: number }> } = {}): { id: number; numero: string } {
  const numero = `ZZL-${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`
  const items = opts.items ?? [{ productId: menu.smash, nombre: 'Smash Burger', q: 1, precio: 8 }]
  const total = r2(items.reduce((a, i) => a + i.q * i.precio, 0))
  sql(`INSERT INTO orders (business_id, order_number, status, origin, client_name, client_phone, payment_kind, total_usd, total_bs, rate_used, send_to_kds, sale_id, created_at, updated_at)
       VALUES (${t.businessId}, '${numero}', 'received', 'catalog', 'Lucía Lote', '04145550000', 'bs', ${total}, ${r2(total * 400)}, 400.0000, 0, ${opts.saleId ?? 'NULL'}, NOW(3), NOW(3))`)
  const id = Number(one(`SELECT id FROM orders WHERE order_number='${numero}' AND business_id=${t.businessId}`))
  for (const i of items) {
    sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, course)
         VALUES (${id}, ${i.productId}, '${i.nombre}', ${i.q}, ${i.precio}, ${r2(i.q * i.precio)}, 1)`)
  }
  return { id, numero }
}

const buscar = (page: Page) => page.getByTestId('caja-buscar')
async function agregar(page: Page, texto: string, producto: string): Promise<void> {
  await buscar(page).fill(texto)
  const card = page.getByTestId('caja-producto').filter({ hasText: producto }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
}
async function etiquetar(page: Page, etiqueta: string): Promise<void> {
  await page.getByTestId('cuenta-titulo').click()
  await page.getByTestId('cuenta-etiqueta').fill(etiqueta)
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByTestId('cuenta-titulo')).toHaveText(etiqueta)
}
/**
 * /api/rates/bcv tiene un límite por IP (30 por ventana de 60 s). Si el POS carga justo cuando responde 429, el ticket se queda
 * con la tasa de respaldo del navegador (36.50) y los Bs no cuadran (bug preexistente, ver reporte). Si al abrir el POS la tasa
 * no respondió 200, se espera a la ventana siguiente y se recarga: la prueba mide Partes iguales y no ese límite del entorno.
 */
async function abrirPosConTasa(page: Page): Promise<void> {
  for (let intento = 0; intento < 2; intento++) {
    const estados: number[] = []
    const oir = (r: import('@playwright/test').Response): void => { if (r.url().includes('/api/rates/bcv')) estados.push(r.status()) }
    page.on('response', oir)
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await page.waitForLoadState('networkidle')
    page.off('response', oir)
    if (estados.length > 0 && estados.every(x => x === 200)) return
    await page.waitForTimeout(61_000)
  }
  throw new Error('La tasa BCV no respondió 200 al abrir el POS')
}

const sinScrollHorizontal = async (page: Page): Promise<void> => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
}

test.describe('Lote pulido POS', () => {
  test.beforeAll(async () => {
    t = ensureCajaTenant()
    purgeCajaTenant(t.businessId)
    setModo(t.businessId, true)
    const api = await apiCaja(t)
    menu = await seedMenu(api, t.businessId)
    sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${t.businessId} AND name IN ('Hamburguesas','Acompañantes')`)
    const beb = one(`SELECT id FROM categories WHERE business_id=${t.businessId} AND name='Bebidas'`)
    const r = await api.post('/api/products', { data: { name: 'Cerveza Polar', price_per_unit_usd: 2, cost_per_unit_usd: 1, stock_quantity: 200, category_id: Number(beb) } })
    expect(r.status()).toBe(201)
    cerveza = (await r.json() as { product: { id: number } }).product.id
    const q = await api.post('/api/products', { data: { name: 'Queso Llanero', price_per_unit_usd: 8, cost_per_unit_usd: 4, stock_quantity: 50, category_id: Number(beb) } })
    expect(q.status()).toBe(201)
    queso = (await q.json() as { product: { id: number } }).product.id
    sql(`UPDATE products SET sale_mode='weight', unit_label='kg', price_per_kg_usd=8 WHERE id=${queso} AND business_id=${t.businessId}`)
    // Usuarios propios del spec: un cajero y un administrador con PIN conocido (hash bcrypt de un PIN de prueba).
    const hash = bcrypt.hashSync(PIN, 4)
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, 'ZZ Cajero Lote', '${CAJERO_EMAIL}', '!no-login', 'cashier', NOW(3) WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${CAJERO_EMAIL}')`)
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, 'ZZ Admin PIN', '${PIN_EMAIL}', '${hash}', 'admin', NOW(3) WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${PIN_EMAIL}')`)
    cajeroId = Number(one(`SELECT id FROM users WHERE email='${CAJERO_EMAIL}' AND business_id=${t.businessId}`))
    pinAdminId = Number(one(`SELECT id FROM users WHERE email='${PIN_EMAIL}' AND business_id=${t.businessId}`))
    abriCaja = await openOwnCashRegister(api)
    rate = Number((await (await api.get('/api/rates/bcv')).json() as { rate: number }).rate)
    await api.dispose()
  })

  test.afterAll(async () => {
    if (abriCaja) {
      const api = await apiCaja(t)
      await closeOwnCashRegister(api)
      await api.dispose()
    }
    limpiarVentas()
    sql(`UPDATE businesses SET max_discount_pct=0, allow_cashier_price_override=0 WHERE id=${t.businessId}`)
    purgeCajaTenant(t.businessId) // borra también los movimientos de inventario del cobro del cajero (FK a users)
    sql(`DELETE FROM users WHERE email IN ('${CAJERO_EMAIL}','${PIN_EMAIL}') AND business_id=${t.businessId}`)
    setModo(t.businessId, false)
  })

  test.beforeEach(() => {
    limpiarVentas()
  })

  /* ── P1 ── */
  test('P1 — cancelar un pedido con venta (original o adicional) → 409 por PATCH y por /cancelar; devuelto o sin venta → se cancela', async () => {
    const api = await apiCaja(t)
    const MSG = 'Tiene pagos registrados: haz la devolución primero'
    const estado = (id: number): string => one(`SELECT status FROM orders WHERE id=${id}`)

    const cobrado = pedido({ saleId: venta('paid') })
    for (const r of [await api.patch(`/api/orders/${cobrado.id}`, { data: { status: 'cancelled' } }), await api.post(`/api/orders/${cobrado.id}/cancelar`)]) {
      expect(r.status()).toBe(409)
      expect((await r.json() as { error: string }).error).toBe(MSG)
    }
    expect(estado(cobrado.id)).toBe('received')

    const credito = pedido({ saleId: venta('credit') })
    expect((await api.post(`/api/orders/${credito.id}/cancelar`)).status()).toBe(409)

    // Solo un cobro adicional (sales.extra_of_order_id), sin venta original.
    const conAdicional = pedido()
    venta('paid', { extraDe: conAdicional.id })
    expect((await api.patch(`/api/orders/${conAdicional.id}`, { data: { status: 'cancelled' } })).status()).toBe(409)
    expect((await api.post(`/api/orders/${conAdicional.id}/cancelar`)).status()).toBe(409)
    expect(estado(conAdicional.id)).toBe('received')

    // Devuelto por completo: ya no hay pagos vivos → se cancela.
    const devuelto = pedido({ saleId: venta('returned') })
    expect((await api.patch(`/api/orders/${devuelto.id}`, { data: { status: 'cancelled' } })).status()).toBe(200)
    expect(estado(devuelto.id)).toBe('cancelled')

    const sinVenta = pedido()
    expect((await api.post(`/api/orders/${sinVenta.id}/cancelar`)).status()).toBe(200)
    expect(estado(sinVenta.id)).toBe('cancelled')
    await api.dispose()
  })

  /* ── P2 ── */
  test('P2 — detalle de pedido: la línea por peso dice "$8.00/kg" y "0,5 kg"; la de unidad sigue "c/u"', async ({ page }) => {
    const p = pedido({ items: [
      { productId: queso, nombre: 'Queso Llanero', q: 0.5, precio: 8 },
      { productId: menu.smash, nombre: 'Smash Burger', q: 2, precio: 8 },
    ] })
    const api = await apiCaja(t)
    const det = await (await api.get(`/api/orders/${p.id}`)).json() as { order: { items: Array<{ product_id: number; sale_mode: string }> } }
    expect(det.order.items.find(i => i.product_id === queso)?.sale_mode).toBe('weight')
    expect(det.order.items.find(i => i.product_id === menu.smash)?.sale_mode).toBe('unit')
    await api.dispose()

    await loginCaja(page, t)
    await page.goto('/pedidos')
    await page.getByRole('listitem', { name: `Pedido ${p.numero}` }).click({ position: { x: 24, y: 14 } })
    const modal = page.getByRole('dialog', { name: `Pedido ${p.numero}` })
    await expect(modal).toBeVisible({ timeout: 15_000 })
    const filaQueso = modal.getByRole('listitem').filter({ hasText: 'Queso Llanero' })
    await expect(filaQueso).toContainText('$8.00/kg')
    await expect(filaQueso).not.toContainText('c/u')
    await expect(filaQueso).toContainText('0,5 kg')
    await expect(filaQueso.getByTestId('line-total')).toContainText('$4.00')
    await expect(modal.getByRole('listitem').filter({ hasText: 'Smash Burger' })).toContainText('$8.00 c/u')
  })

  /* ── P3 ── */
  for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
    test(`P3-${ancho} — Configuración › General: "Descuento máximo que puede autorizar un cajero (%)" guarda y se respeta 0–100`, async ({ page }) => {
      sql(`UPDATE businesses SET max_discount_pct=0 WHERE id=${t.businessId}`)
      await page.setViewportSize({ width: ancho, height: alto })
      await loginCaja(page, t)
      await page.goto('/configuracion')
      // En teléfono la configuración abre con la lista de secciones: se entra a General.
      if (ancho < 768) await page.locator('[data-tab="general"]:visible').first().click()
      const campo = page.getByLabel('Descuento máximo que puede autorizar un cajero (%)')
      await expect(campo).toBeVisible({ timeout: 20_000 })
      await expect(campo).toHaveValue('0')
      await campo.fill('150')
      await page.getByRole('button', { name: 'Guardar descuento máximo' }).click()
      await expect(page.getByText('Ingresa un porcentaje entre 0 y 100.')).toBeVisible()
      expect(one(`SELECT max_discount_pct FROM businesses WHERE id=${t.businessId}`)).toBe('0')
      await campo.fill('15')
      await page.getByRole('button', { name: 'Guardar descuento máximo' }).click()
      await expect(page.getByText('Un cajero puede autorizar hasta 15% de descuento.')).toBeVisible()
      await expect.poll(() => one(`SELECT max_discount_pct FROM businesses WHERE id=${t.businessId}`)).toBe('15')
      await page.reload()
      if (ancho < 768) await page.locator('[data-tab="general"]:visible').first().click()
      await expect(page.getByLabel('Descuento máximo que puede autorizar un cajero (%)')).toHaveValue('15')
      expect((await page.getByRole('button', { name: 'Guardar descuento máximo' }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await sinScrollHorizontal(page)
      await page.getByLabel('Descuento máximo que puede autorizar un cajero (%)').scrollIntoViewIfNeeded()
      await page.waitForTimeout(400)
      await page.screenshot({ path: path.join(CAPTURAS, `lote-p3-descuento-${ancho}.png`) })
    })
  }

  /* ── P4 ── */
  for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
    test(`P4-${ancho} — Modo Caja: ⋯ con la cuenta vacía explica las opciones grises; con un plato desaparece la nota`, async ({ page }) => {
      await page.setViewportSize({ width: ancho, height: alto })
      await loginCaja(page, t)
      await page.goto('/pos')
      await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
      if (ancho < 768) await page.getByTestId('tab-cuenta').dispatchEvent('click')
      await page.getByTestId('cuenta-mas').click()
      const menuMas = page.getByRole('menu', { name: 'Más acciones' })
      await expect(menuMas.getByTestId('cuenta-mas-nota')).toHaveText('Agrega un plato para usar estas opciones')
      await expect(menuMas.getByRole('menuitem', { name: 'Descuento (PIN)' })).toBeDisabled()
      await sinScrollHorizontal(page)
      await page.waitForTimeout(300)
      await page.screenshot({ path: path.join(CAPTURAS, `lote-p4-menu-vacia-${ancho}.png`) })
      await page.keyboard.press('Escape')
      if (ancho < 768) await page.getByRole('navigation', { name: 'Vistas de la caja' }).getByRole('button', { name: /Productos/ }).click()
      await agregar(page, 'polar', 'Cerveza Polar')
      if (ancho < 768) await page.getByTestId('tab-cuenta').dispatchEvent('click')
      await page.getByTestId('cuenta-mas').click()
      await expect(page.getByRole('menu', { name: 'Más acciones' })).toBeVisible()
      await expect(page.getByTestId('cuenta-mas-nota')).toHaveCount(0)
    })
  }

  /* ── P6 ── */
  for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
    test(`P6-${ancho} — Separar cuenta › Partes iguales: 3 partes, $ y Bs por parte, la última absorbe; una venta con 3 pagos`, async ({ page }) => {
      test.setTimeout(240_000)
      await page.setViewportSize({ width: ancho, height: alto })
      await loginCaja(page, t)
      await abrirPosConTasa(page)
      await agregar(page, 'smash', 'Smash Burger')
      await agregar(page, 'coca', 'Coca Cola')
      if (ancho < 768) await page.getByTestId('tab-cuenta').dispatchEvent('click')
      await etiquetar(page, 'Mesa 7')
      await expect(page.getByTestId('cuenta-total')).toHaveText('$10.00')

      await page.getByTestId('cuenta-mas').click()
      await page.getByTestId('cuenta-dividir').click()
      const modal = page.getByRole('dialog', { name: /Separar cuenta/ })
      await modal.getByRole('tab', { name: 'Partes iguales' }).click()
      const partes = modal.getByTestId('partes-iguales')
      await expect(partes).toBeVisible()
      await expect(partes.getByTestId('parte')).toHaveCount(2)
      await partes.getByRole('button', { name: 'Una parte más' }).click()
      await expect(partes.getByTestId('partes-n')).toHaveText('3')
      const esperadas = repartirPartes(10, r2(10 * rate), 3)
      const montos = partes.getByTestId('parte-monto')
      await expect(montos).toHaveCount(3)
      for (let i = 0; i < 3; i++) {
        await expect(montos.nth(i)).toContainText(`$${esperadas[i].usd.toFixed(2)}`)
        await expect(montos.nth(i)).toContainText(esperadas[i].bs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
      }
      // La segunda parte paga con Pago Móvil y deja referencia.
      await partes.getByTestId('parte').nth(1).getByLabel('Método').selectOption({ label: 'Pago Móvil' })
      await partes.getByTestId('parte').nth(1).getByLabel('Referencia (opcional)').fill('0412')
      expect((await partes.getByTestId('partes-cobrar').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await sinScrollHorizontal(page)
      await page.waitForTimeout(300)
      await page.screenshot({ path: path.join(CAPTURAS, `lote-p6-partes-${ancho}.png`) })

      await partes.getByTestId('partes-cobrar').click()
      await expect(modal).toBeHidden({ timeout: 15_000 })
      await expect.poll(() => one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='paid'`)).toBe('1')
      const [saleId, total] = one(`SELECT id, total_usd FROM sales WHERE business_id=${t.businessId} AND status='paid'`).split('\t')
      expect(Number(total)).toBe(10)
      const pagos = sql(`SELECT CAST(p.amount_usd AS DOUBLE), CAST(p.amount_bs AS DOUBLE), m.name, COALESCE(p.reference,'') FROM sale_payments p JOIN payment_methods m ON m.id=p.payment_method_id WHERE p.sale_id=${saleId} ORDER BY p.id`)
        .split('\n').map(l => l.split('\t'))
      expect(pagos.map(p => Number(p[0]))).toEqual(esperadas.map(e => e.usd))
      expect(pagos.map(p => Number(p[1]))).toEqual(esperadas.map(e => e.bs))
      expect(pagos.map(p => p[2])).toEqual(['Efectivo USD', 'Pago Móvil', 'Efectivo USD'])
      expect(pagos[1][3]).toBe('0412')
      // Una sola venta con sus dos productos; la cuenta "Mesa 7" ya no está abierta.
      expect(one(`SELECT COUNT(*) FROM sale_items WHERE sale_id=${saleId}`)).toBe('2')
      await expect.poll(() => one(`SELECT COUNT(*) FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='Mesa 7'`)).toBe('0')
    })
  }

  /* ── P8 ── */
  test('P8a — API: anular la cuenta marchada devuelve ANULADO con todo lo marchado y lo deja en la bitácora', async () => {
    const api = await apiCaja(t)
    const c = await api.post('/api/pos/drafts', { data: { items: [] } })
    const { draft } = await c.json() as { draft: { id: number } }
    const items = [{ product_id: menu.smash, variant_id: null, quantity: 2 }, { product_id: menu.papas, variant_id: null, quantity: 1 }, { product_id: menu.coca, variant_id: null, quantity: 1 }]
    const m = await api.post(`/api/pos/cuentas/${draft.id}/comanda`, { data: { accion: 'marchar', items, etiqueta: 'Mesa 2' } })
    expect(m.status()).toBe(200)
    expect((await m.json() as { comanda: { numero: number } }).comanda.numero).toBe(1)

    const a = await api.post(`/api/pos/cuentas/${draft.id}/comanda`, { data: { accion: 'anular', etiqueta: 'Mesa 2' } })
    expect(a.status()).toBe(200)
    const { comanda } = await a.json() as { comanda: { numero: number; nuevas: unknown[]; anuladas: Array<{ cantidad: number; nombre: string }> } }
    expect(comanda.nuevas).toHaveLength(0)
    expect(comanda.numero).toBe(1) // no es una marcha nueva
    expect(comanda.anuladas.map(x => `${x.cantidad} ${x.nombre}`).sort()).toEqual(['1 Papas Rústicas', '2 Smash Burger']) // la Coca no va a cocina
    const log = one(`SELECT user_id, reason FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_cuenta_anulada_marchada' AND model_type='sale' AND model_id=${draft.id}`).split('\t')
    expect(log[0]).toBe(String(t.adminId))
    expect(log[1]).toBe('Cuenta anulada con platos ya marchados')
    // Lo marchado queda en cero: un segundo anular no imprime nada y el contador de marchas no sube.
    const b = await api.post(`/api/pos/cuentas/${draft.id}/comanda`, { data: { accion: 'anular', etiqueta: 'Mesa 2' } })
    expect((await b.json() as { comanda: unknown }).comanda).toBeNull()
    const est = await (await api.get(`/api/pos/cuentas/${draft.id}/comanda`)).json() as { veces: number; marchado: Record<string, unknown> }
    expect(est.veces).toBe(1)
    expect(est.marchado).toEqual({})
    await api.dispose()
  })

  test('P8b — UI: ⋯ › Anular cuenta con platos marchados imprime ANULADO (respaldo del navegador) y la cuenta se borra', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await loginCaja(page, t)
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await agregar(page, 'smash', 'Smash Burger')
    await etiquetar(page, 'Mesa 3')
    const marcha = page.waitForEvent('popup', { timeout: 15_000 })
    await page.getByTestId('cuenta-marchar').click()
    await (await marcha).close()
    await expect(page.getByText(/Marchado 1 vez/)).toBeVisible({ timeout: 10_000 })
    const draftId = one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='Mesa 3'`)

    await page.getByTestId('cuenta-mas').click()
    await page.getByRole('menuitem', { name: 'Anular cuenta' }).click()
    const popup = page.waitForEvent('popup', { timeout: 15_000 })
    await page.getByRole('button', { name: /^(Cerrar y borrar ticket|Vaciar ticket)$/ }).click()
    const w = await popup
    await w.waitForLoadState()
    const papeles = await w.locator('pre[data-papel]').allInnerTexts()
    await w.close()
    expect(papeles).toHaveLength(1)
    expect(papeles[0]).toContain('*** ANULADO ***')
    expect(papeles[0]).toContain('MESA 3')
    expect(papeles[0]).toContain('1 X SMASH BURGER')
    expect(one(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_cuenta_anulada_marchada' AND model_id=${draftId}`)).toBe('1')
  })

  test('P8c — anular una cuenta SIN marchar no imprime nada ni deja fila de anulación', async ({ page }) => {
    await loginCaja(page, t)
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await agregar(page, 'smash', 'Smash Burger')
    await etiquetar(page, 'Mesa 5')
    let popups = 0
    page.on('popup', () => { popups++ })
    await page.getByTestId('cuenta-mas').click()
    await page.getByRole('menuitem', { name: 'Anular cuenta' }).click()
    await page.getByRole('button', { name: /^(Cerrar y borrar ticket|Vaciar ticket)$/ }).click()
    await page.waitForTimeout(1500)
    expect(popups).toBe(0)
    expect(one(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_cuenta_anulada_marchada'`)).toBe('0')
  })

  /* ── P10 ── */
  test('P10a — API cajero: el PIN se pide una vez; el borrador guardado conserva el precio y no lo vuelve a pedir; el cobro tampoco', async () => {
    sql(`UPDATE businesses SET allow_cashier_price_override=0 WHERE id=${t.businessId}`)
    const caj = await apiComo(cajeroId, 'cashier')
    const c = await caj.post('/api/pos/drafts', { data: { items: [] } })
    expect(c.status()).toBe(201)
    const { draft } = await c.json() as { draft: { id: number } }
    const linea = (precio: number, q = 2) => ({ product_id: cerveza, quantity: q, discount_usd: 0, unit_price_override: precio, override_reason: 'Happy hour' })

    expect((await caj.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [linea(1.75)] } })).status()).toBe(403) // sin PIN
    const ok = await caj.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [linea(1.75)], override_auth_pin: PIN } })
    expect(ok.status(), await ok.text()).toBe(200)
    const log = JSON.parse(one(`SELECT new_values FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_precio_manual_autorizado' AND model_id=${draft.id}`)) as { autorizo: number; lineas: Array<{ product_id: number; precio: number }> }
    expect(log.autorizo).toBe(pinAdminId)
    expect(log.lineas).toEqual([{ product_id: cerveza, variant_id: null, precio: 1.75 }])

    // Guardados siguientes (otra cantidad, otro producto) sin PIN: la línea ya estaba autorizada.
    const otra = await caj.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [linea(1.75, 3), { product_id: menu.coca, quantity: 1, discount_usd: 0 }], label: 'Mesa 8' } })
    expect(otra.status(), await otra.text()).toBe(200)
    expect(one(`SELECT price_source, CAST(unit_price_override AS DOUBLE), CAST(quantity AS DOUBLE) FROM sale_items WHERE sale_id=${draft.id} AND product_id=${cerveza}`)).toBe('manual\t1.75\t3')
    expect(one(`SELECT COUNT(*) FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_precio_manual_autorizado' AND model_id=${draft.id}`)).toBe('1')
    // Un precio distinto es otro cambio: vuelve a pedir PIN.
    expect((await caj.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [linea(1.5, 3)] } })).status()).toBe(403)

    // Cobro del borrador: con draft_id no re-pide el PIN; sin draft_id sí.
    const pago = { payment_method_id: Number(one(`SELECT id FROM payment_methods WHERE business_id=${t.businessId} AND name='Efectivo USD'`)), amount_usd: 7.25, amount_bs: r2(7.25 * rate) }
    const venta = { items: [{ ...linea(1.75, 3), price_per_unit_usd: 1.75, sale_mode: 'unit' }, { product_id: menu.coca, quantity: 1, price_per_unit_usd: 2, sale_mode: 'unit', discount_usd: 0 }], status: 'paid', origin: 'pos', price_mode: 'bcv', payments: [pago] }
    expect((await caj.post('/api/sales', { data: venta })).status()).toBe(403)
    const cobrada = await caj.post('/api/sales', { data: { ...venta, draft_id: draft.id } })
    expect(cobrada.status(), await cobrada.text()).toBe(201)
    const sale = (await cobrada.json() as { sale: { id: number; total_usd: string } }).sale
    expect(Number(sale.total_usd)).toBe(7.25) // 3 × 1.75 + 2
    // Un draft_id ajeno (de otro usuario) no autoriza nada.
    const adm = await apiCaja(t)
    const ajeno = await (await adm.post('/api/pos/drafts', { data: { items: [] } })).json() as { draft: { id: number } }
    await adm.patch(`/api/pos/drafts/${ajeno.draft.id}`, { data: { items: [linea(1.75, 3)] } })
    expect((await caj.post('/api/sales', { data: { ...venta, draft_id: ajeno.draft.id } })).status()).toBe(403)
    await adm.dispose()
    await caj.dispose()
  })

  test('P10b — UI: un borrador con precio manual recargado al abrir /pos conserva "Manual" y se cobra a ese precio', async ({ page }) => {
    const api = await apiCaja(t)
    const { draft } = await (await api.post('/api/pos/drafts', { data: { items: [] } })).json() as { draft: { id: number } }
    const p = await api.patch(`/api/pos/drafts/${draft.id}`, { data: { items: [{ product_id: cerveza, quantity: 2, discount_usd: 0, unit_price_override: 1.75, override_reason: 'Happy hour' }], label: 'Mesa 9' } })
    expect(p.status()).toBe(200)
    await api.dispose()

    await page.setViewportSize({ width: 1440, height: 900 })
    await loginCaja(page, t)
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('cuenta-fila').filter({ hasText: 'Mesa 9' }).click()
    await expect(page.getByTestId('cuenta-titulo')).toHaveText('Mesa 9', { timeout: 15_000 })
    await expect(page.getByTestId('cuenta-total')).toHaveText('$3.50')
    // Un plato más y Separar (guarda la cuenta y espera la respuesta): el precio manual no vuelve al del producto.
    await agregar(page, 'coca', 'Coca Cola')
    await page.getByTestId('cuenta-mas').click()
    await page.getByTestId('cuenta-dividir').click()
    await expect(page.getByRole('dialog', { name: /Separar cuenta/ })).toBeVisible({ timeout: 10_000 })
    expect(one(`SELECT price_source, CAST(price_per_unit_usd AS DOUBLE) FROM sale_items WHERE sale_id=${draft.id} AND product_id=${cerveza}`)).toBe('manual\t1.75')
    await page.keyboard.press('Escape')

    await page.getByTestId('cuenta-cobrar').click()
    const cobro = page.getByRole('dialog', { name: 'Procesar Pago' })
    await expect(cobro).toContainText('5.50')
    await cobro.getByText('Efectivo USD').click()
    await cobro.getByRole('button', { name: 'Confirmar Venta' }).click()
    await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 15_000 })
    const [saleId, total] = one(`SELECT id, total_usd FROM sales WHERE business_id=${t.businessId} AND status='paid'`).split('\t')
    expect(Number(total)).toBe(5.5)
    expect(one(`SELECT price_source, CAST(price_per_unit_usd AS DOUBLE) FROM sale_items WHERE sale_id=${saleId} AND product_id=${cerveza}`)).toBe('manual\t1.75')
  })
})
