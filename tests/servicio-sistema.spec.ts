/**
 * Servicio inteligente F5 (rama feat/servicio-sistema): Antonio para todo el sistema.
 *  - Plantillas de rituales de tienda y de pedidos web (además de la de comida), aplicables con un botón y editables.
 *  - Antonio en el POS clásico: accesorio sugerido por los pares REALES de F2, nunca agotado; Cobrar siempre clicable.
 *  - Antonio en Pedidos: pedido nuevo / listo con los rituales de la plantilla de pedidos web.
 *  - Avisos del dueño (Escritorio / Tu Día): solo con datos que los justifican, llevan a su pantalla, se descartan por hoy.
 *  - Consejos del sistema verificados contra el código y apagables. Cajero y mesero no ven avisos de dueño.
 * Corre en el tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-sistema.spec.ts
 *
 * Ventas ZZ sembradas (pagadas, hace 2 días): 8 × Bici + Casco · 6 × Bici + Luz · 6 × Bomba
 *   → Bici→Casco 57 % (el par más fuerte, pero Casco está AGOTADO: nunca se sugiere) · Bici→Luz 43 %, lift 1.4 (el que sale).
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { existsSync, readFileSync } from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, type CajaTenant } from './helpers/modo-caja'
import { TIPS_SISTEMA } from '../src/lib/servicio/tips-sistema'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 240_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const CAJERO_EMAIL = 'zzcaja-cajero-sistema@example.test'
const MESERO_EMAIL = 'zzcaja-mesero-sistema@example.test'

let t: CajaTenant
let cajeroId = 0
let meseroId = 0
const id = { bici: 0, casco: 0, luz: 0, bomba: 0 }
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

function haceDosDias(): string {
  return new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
}

const PRECIOS: Record<number, number> = {}
let nTicket = 0
function venta(at: string, productos: number[]): number {
  assertCajaTenant(t.businessId)
  const total = productos.reduce((a, p) => a + PRECIOS[p], 0)
  const n = `ZZF5-${++nTicket}`
  sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, sold_at, created_at, updated_at)
       VALUES (${t.businessId}, ${t.adminId}, '${n}', 'paid', 'pos', ${total}, ${total * 40}, 40, '${at}', '${at}', '${at}')`)
  const sid = Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND ticket_number='${n}'`))
  sql(productos.map(p => `INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
       SELECT ${sid}, id, name, 'unit', 'und', 1, ${PRECIOS[p]}, ${PRECIOS[p]}, ${PRECIOS[p] * 40}, 40 FROM products WHERE id=${p} AND business_id=${t.businessId}`).join(';\n'))
  return sid
}
const veces = (n: number, fn: () => void): void => { for (let i = 0; i < n; i++) fn() }

const AJUSTES = {
  activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 10, usuarios_off: [], tipos_categoria: {},
  combina_activo: true, soporte_min: 3, confianza_min: 25,
}
/** POS clásico (sin Modo Caja): Antonio encendido. */
function settings(extra: Record<string, unknown> = {}): void {
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='${JSON.stringify({ pos_modo_cuentas: false, servicio_tips: { ...AJUSTES, ...extra } })}' WHERE id=${t.businessId}`)
}
const ajusteGuardado = (clave: string): string => one(`SELECT JSON_EXTRACT(settings, '$.servicio_tips.${clave}') FROM businesses WHERE id=${t.businessId}`)

async function token(userId: number, role: string, name: string): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId, businessId: t.businessId, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function apiComo(userId: number, role: string, name: string): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(userId, role, name)}` } })
}
async function comoCajero(page: Page): Promise<void> {
  await page.context().addCookies([{ name: 'activopos_session', value: await token(cajeroId, 'cashier', 'ZZ Cajera Sol'), url: BASE }])
}

function limpiarServicio(): void {
  assertCajaTenant(t.businessId)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM customer_feedback WHERE business_id=${t.businessId}`)
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  limpiarServicio()
  purgeCajaTenant(t.businessId)
  settings()
  for (const [email, nombre, rol] of [[CAJERO_EMAIL, 'ZZ Cajera Sol', 'cashier'], [MESERO_EMAIL, 'ZZ Mesero Tito', 'mesero']]) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  }
  cajeroId = Number(one(`SELECT id FROM users WHERE email='${CAJERO_EMAIL}' AND business_id=${t.businessId}`))
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))

  const api = await apiCaja(t)
  const cat = (name: string, orden: number): number => {
    sql(`INSERT INTO categories (business_id, name, sort_order, active) VALUES (${t.businessId}, '${name}', ${orden}, 1)`)
    return Number(one(`SELECT MAX(id) FROM categories WHERE business_id=${t.businessId} AND name='${name}'`))
  }
  const bicis = cat('Bicicletas ZZ', 1)
  const acc = cat('Accesorios ZZ', 2)
  const crear = async (data: Record<string, unknown>): Promise<number> => {
    const r = await api.post('/api/products', { data: { cost_per_unit_usd: 1, ...data } })
    if (r.status() !== 201) throw new Error(`No se creó ${String(data.name)}: ${r.status()} ${await r.text()}`)
    return ((await r.json()) as { product: { id: number } }).product.id
  }
  id.bici = await crear({ name: 'Bici Ruta ZZ', price_per_unit_usd: 300, category_id: bicis, stock_quantity: 20 })
  // El par más fuerte de la bici, pero agotado: nunca se sugiere.
  id.casco = await crear({ name: 'Casco Aero ZZ', price_per_unit_usd: 60, category_id: acc, stock_quantity: 0 })
  id.luz = await crear({ name: 'Luz Trasera ZZ', price_per_unit_usd: 15, category_id: acc, stock_quantity: 30 })
  id.bomba = await crear({ name: 'Bomba Piso ZZ', price_per_unit_usd: 25, category_id: acc, stock_quantity: 30 })
  Object.assign(PRECIOS, { [id.bici]: 300, [id.casco]: 60, [id.luz]: 15, [id.bomba]: 25 })
  const at = haceDosDias()
  veces(8, () => venta(at, [id.bici, id.casco]))
  veces(6, () => venta(at, [id.bici, id.luz]))
  veces(6, () => venta(at, [id.bomba]))

  // Caja abierta de la cajera (el POS clásico la pide).
  const caj = await apiComo(cajeroId, 'cashier', 'ZZ Cajera Sol')
  const open = await caj.post('/api/cash/open', { data: { opening_amount_usd: 10, opening_amount_bs: 400 } })
  if (!open.ok() && open.status() !== 409) throw new Error(`No abrió la caja: ${open.status()} ${await open.text()}`)
  await caj.dispose()
  await api.dispose()
})

test.afterAll(async () => {
  if (!t) return
  limpiarServicio()
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM users WHERE email IN ('${CAJERO_EMAIL}', '${MESERO_EMAIL}') AND business_id=${t.businessId}`)
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='{}' WHERE id=${t.businessId}`)
})

/* ── helpers de pantalla ── */

const tarjeta = (page: Page) => page.getByTestId('antonio')
/** Responde "Ahora no" a las tarjetas de otros momentos hasta que salga la del momento pedido. */
async function hastaMomento(page: Page, momento: string, max = 6): Promise<void> {
  for (let i = 0; i < max; i++) {
    await expect(tarjeta(page)).toBeVisible({ timeout: 20_000 })
    if ((await tarjeta(page).getAttribute('data-momento')) === momento) return
    const antes = await tarjeta(page).getAttribute('aria-label')
    await page.getByTestId('antonio-ahora-no').click()
    // La siguiente tarjeta puede salir enseguida: basta con que la apartada ya no esté.
    await expect.poll(async () => (await tarjeta(page).count()) === 0 || (await tarjeta(page).getAttribute('aria-label')) !== antes).toBe(true)
  }
  throw new Error(`No salió la tarjeta de ${momento}`)
}
function solapan(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}
async function abrirPos(page: Page, w: number, h: number): Promise<void> {
  await page.setViewportSize({ width: w, height: h })
  await comoCajero(page)
  await page.goto('/pos')
  await expect(page.getByPlaceholder('Buscar producto o código...')).toBeVisible({ timeout: 30_000 })
}
async function agregar(page: Page, nombre: string): Promise<void> {
  const box = page.getByPlaceholder('Buscar producto o código...')
  await box.fill(nombre)
  const card = page.getByTestId('product-card').filter({ hasText: nombre }).first()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await card.click()
  await box.fill('')
}

/* ── S01 Configuración: plantillas ── */

test('S01 — Configuración › Servicio: plantillas de tienda y de pedidos web a un toque, editables y guardadas (DB)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  await page.goto('/configuracion?tab=servicio')
  await expect(page.getByTestId('tab-servicio')).toBeVisible({ timeout: 30_000 })
  // Las tres plantillas están, ninguna aplicada.
  await expect(page.getByTestId('servicio-plantilla')).toHaveText(/Aplicar plantilla de comida/)
  const retail = page.getByTestId('servicio-plantilla-retail')
  const catalogo = page.getByTestId('servicio-plantilla-catalogo')
  await expect(retail).toHaveText(/Aplicar plantilla de tienda/)

  // Clic hasta que el botón responda (la pestaña puede re-renderizar justo al cargar).
  await expect(async () => { await retail.click({ timeout: 2_000 }); await expect(retail).toBeDisabled({ timeout: 1_000 }) }).toPass({ timeout: 20_000 })
  await expect(retail).toHaveText(/Plantilla de tienda aplicada/)
  const filas = page.getByTestId('servicio-rituales').locator('li')
  await expect(filas).toHaveCount(5)
  await expect(page.getByLabel('Ritual 3')).toHaveValue('Ofrece un accesorio compatible')
  // Editable como la de comida: el dueño cambia el texto del último.
  await page.getByLabel('Ritual 5').fill('Invítalo a volver por su revisión gratis')
  await catalogo.click()
  await expect(catalogo).toBeDisabled()
  await expect(filas).toHaveCount(8)
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-sistema-plantillas-1440.png'), fullPage: false })
  await page.getByRole('button', { name: 'Guardar servicio' }).click()
  await expect(page.getByText('Servicio guardado')).toBeVisible({ timeout: 15_000 })

  const enDb = sql(`SELECT CONCAT(orden,'|',momento,'|',texto) FROM servicio_rituales WHERE business_id=${t.businessId} ORDER BY orden`).split('\n')
  expect(enDb).toEqual([
    '0|abrir|Pregunta para qué uso lo necesita',
    '1|primer_plato|Confirma modelo, talla o compatibilidad',
    '2|combina|Ofrece un accesorio compatible',
    '3|cobrada|Explica la garantía y los cuidados',
    '4|cobrada|Invítalo a volver por su revisión gratis',
    '5|pedido_nuevo|Confirma el pedido al cliente',
    '6|pedido_listo|Avísale al cliente que su pedido está listo',
    '7|pedido_despachado|Pídele su opinión sobre el pedido',
  ])
  // El texto editado ya no es el de la plantilla: el botón vuelve a ofrecer solo el que falta.
  await page.reload()
  await expect(page.getByTestId('tab-servicio')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('servicio-plantilla-retail')).toBeEnabled()
  await expect(page.getByTestId('servicio-plantilla-catalogo')).toBeDisabled()
})

/* ── S02 POS clásico: accesorio sugerido real, nunca agotado; Cobrar clicable ── */

test('S02 — POS clásico (cajera, 1280): Antonio sugiere el accesorio de un par real (no el agotado), Cobrar sigue clicable', async ({ page }) => {
  await abrirPos(page, 1280, 800)
  await agregar(page, 'Bici Ruta ZZ')
  await hastaMomento(page, 'combina')
  const card = tarjeta(page)
  await expect(page.getByTestId('antonio-texto')).toHaveText('Ofrece un accesorio compatible')
  await expect(page.getByTestId('antonio-contexto')).toContainText('Bici Ruta ZZ')
  await expect(page.getByTestId('antonio-sugerencia')).toContainText('Luz Trasera ZZ')
  await expect(card).not.toContainText('Casco Aero ZZ')
  // USD y Bs juntos en el precio sugerido.
  await expect(page.getByTestId('antonio-sugerencia')).toContainText('$')
  await expect(page.getByTestId('antonio-sugerencia')).toContainText('Bs')

  // Cobrar (Procesar Pago) nunca queda bajo la tarjeta: cajas sin solape y clic real posible.
  const cobrar = page.getByRole('button', { name: 'Procesar Pago' })
  await expect(cobrar).toBeEnabled()
  const bc = await card.boundingBox()
  const bb = await cobrar.boundingBox()
  expect(bc && bb && !solapan(bc, bb)).toBeTruthy()
  await cobrar.click({ trial: true })
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-sistema-pos-1280.png') })

  await page.getByTestId('antonio-agregar').click()
  await expect(page.getByTestId('ticket-line')).toHaveCount(2)
  await expect(page.getByTestId('ticket-line').filter({ hasText: 'Luz Trasera ZZ' })).toHaveCount(1)
  await expect.poll(() => one(`SELECT CONCAT(tipo,'|',resultado,'|',user_id,'|',origen_id) FROM servicio_sugerencias WHERE business_id=${t.businessId} AND producto_id=${id.luz}`))
    .toBe(`combina|agregada|${cajeroId}|${id.bici}`)
  // Nunca se ofreció el agotado.
  expect(one(`SELECT COUNT(*) FROM servicio_sugerencias WHERE business_id=${t.businessId} AND producto_id=${id.casco}`)).toBe('0')

  // Se cobra: sale la despedida de tienda (garantía y cuidados), con la marca guardada a nombre de la cajera.
  await cobrar.click()
  const dlg = page.getByRole('dialog')
  await dlg.getByRole('button', { name: /^Efectivo USD$/ }).click()
  await dlg.getByRole('button', { name: 'Confirmar Venta' }).click()
  await expect(page.getByRole('dialog', { name: 'Venta registrada' })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: /Nueva venta/ }).click()
  await hastaMomento(page, 'cobrada')
  await expect(page.getByTestId('antonio-contexto')).toContainText('ya pagó')
  await expect(page.getByTestId('antonio-texto')).toHaveText('Explica la garantía y los cuidados')
  await page.getByTestId('antonio-hecho').click()
  await expect.poll(() => one(`SELECT CONCAT(estado,'|',user_id) FROM servicio_checks WHERE business_id=${t.businessId} AND ritual_texto='Explica la garantía y los cuidados'`))
    .toBe(`hecho|${cajeroId}`)
})

test('S03 — POS clásico en el teléfono (390): la tarjeta queda encima de la barra, Cobrar clicable', async ({ page }) => {
  await abrirPos(page, 390, 844)
  await agregar(page, 'Bomba Piso ZZ')
  await expect(tarjeta(page)).toBeVisible({ timeout: 20_000 })
  const cobrar = page.getByRole('button', { name: 'Cobrar', exact: true })
  await expect(cobrar).toBeEnabled()
  const bc = await tarjeta(page).boundingBox()
  const bb = await cobrar.boundingBox()
  expect(bc && bb && !solapan(bc, bb)).toBeTruthy()
  await cobrar.click({ trial: true })
  const ancho = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(ancho).toBeLessThanOrEqual(390)
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-sistema-pos-390.png') })
})

/* ── S04 Pedidos: plantilla de pedidos web ── */

test('S04 — Pedidos: «Confirma el pedido» al entrar y «Avísale que está listo» al pasar a Listo', async ({ page }) => {
  test.setTimeout(180_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  const numero = `ZZF5W-${Date.now() % 100000}`
  sql(`INSERT INTO orders (business_id, order_number, status, origin, client_name, client_phone, payment_kind, total_usd, total_bs, rate_used, send_to_kds, created_at, updated_at)
       VALUES (${t.businessId}, '${numero}', 'received', 'catalog', 'ZZ Ana Web', '04145550001', 'bs', 15.00, 600.00, 40.0000, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`)
  const oid = Number(one(`SELECT id FROM orders WHERE order_number='${numero}' AND business_id=${t.businessId}`))
  sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, course) VALUES (${oid}, ${id.luz}, 'Luz Trasera ZZ', 1, 15, 15, 1)`)

  await page.goto('/pedidos')
  await expect(tarjeta(page)).toBeVisible({ timeout: 30_000 })
  await expect(tarjeta(page)).toHaveAttribute('data-momento', 'pedido_nuevo')
  await expect(page.getByTestId('antonio-contexto')).toHaveText(`Pedido #${numero} de ZZ Ana Web entró y espera confirmación.`)
  await expect(page.getByTestId('antonio-texto')).toHaveText('Confirma el pedido al cliente')
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-sistema-pedidos-1440.png') })
  await page.getByTestId('antonio-hecho').click()
  await expect(tarjeta(page)).toBeHidden()

  // Pasa a Listo mientras la pantalla está abierta (el tablero relee cada 30 s).
  assertCajaTenant(t.businessId)
  sql(`UPDATE orders SET status='ready' WHERE id=${oid} AND business_id=${t.businessId}`)
  await expect(tarjeta(page)).toHaveAttribute('data-momento', 'pedido_listo', { timeout: 60_000 })
  await expect(page.getByTestId('antonio-texto')).toHaveText('Avísale al cliente que su pedido está listo')
  await page.getByTestId('antonio-ahora-no').click()
})

/* ── S05 Avisos del dueño ── */

interface AvisosResp { dia: string; avisos: Array<{ id: string; tipo: string; titulo: string; detalle: string; href: string }>; tip: { id: string; href: string } | null }

test('S05 — Avisos del dueño: solo con datos que los justifican, máximo 3, llevan a su pantalla y se descartan por hoy', async ({ page }) => {
  const api = await apiCaja(t)
  // Solo lo justificado: el Casco (entre lo más vendido, sin existencia) sí; la bici (19 > umbral 5) y la luz (29) no;
  // sin opiniones bajas ni cuentas viejas, esos avisos no existen.
  const antes = await (await api.get('/api/servicio/avisos')).json() as AvisosResp
  expect(antes.avisos.map(a => a.tipo)).toEqual(['stock'])
  expect(antes.avisos[0].detalle).toContain('Casco Aero ZZ (quedan 0)')
  expect(antes.avisos[0].detalle).not.toContain('Bici Ruta ZZ')
  expect(antes.avisos[0].detalle).not.toContain('Luz Trasera ZZ')

  // Motivos reales: la bici (lo más vendido) en su umbral, una opinión de 1 estrella y una cuenta abierta hace 5 h.
  assertCajaTenant(t.businessId)
  sql(`UPDATE products SET stock_alert_threshold=25 WHERE id=${id.bici} AND business_id=${t.businessId}`)
  const sid = venta(haceDosDias(), [id.bomba])
  sql(`INSERT INTO customer_feedback (business_id, sale_id, rating, comentario, origen, created_at) VALUES (${t.businessId}, ${sid}, 1, 'ZZ tardaron mucho', 'qr', UTC_TIMESTAMP(3))`)
  sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, draft_label, created_at, updated_at)
       VALUES (${t.businessId}, ${t.adminId}, 'ZZF5-VIEJA', 'draft', 'pos', 25, 1000, 40, 'ZZ Vieja', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 HOUR), UTC_TIMESTAMP(3))`)
  const vieja = Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND ticket_number='ZZF5-VIEJA'`))
  sql(`INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
       VALUES (${vieja}, ${id.bomba}, 'Bomba Piso ZZ', 'unit', 'und', 1, 25, 25, 1000, 40)`)

  const r = await (await api.get('/api/servicio/avisos')).json() as AvisosResp
  expect(r.avisos.map(a => a.tipo)).toEqual(['opiniones', 'cuentas', 'stock'])
  expect(r.avisos.length).toBeLessThanOrEqual(3)
  const stock = r.avisos.find(a => a.tipo === 'stock')
  // La bici (la más vendida) primero, ahora que su umbral la alcanza.
  expect(stock?.detalle).toMatch(/^Bici Ruta ZZ \(quedan 19\) y Casco Aero ZZ \(quedan 0\)\./)
  expect(stock?.detalle).not.toContain('Luz Trasera ZZ')
  expect(r.avisos.find(a => a.tipo === 'cuentas')?.detalle).toContain('«ZZ Vieja»')
  expect(r.avisos.map(a => a.href)).toEqual(['/reportes/opiniones', '/pos', '/inventario'])
  await api.dispose()

  // En el Escritorio del dueño: los 3 avisos; cada uno lleva a su pantalla.
  await page.setViewportSize({ width: 1280, height: 900 })
  await loginCaja(page, t)
  await page.goto('/escritorio')
  const panel = page.getByTestId('antonio-dueno')
  await expect(panel).toBeVisible({ timeout: 30_000 })
  await expect(panel.getByTestId('antonio-aviso')).toHaveCount(3)
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-sistema-escritorio-1280.png') })
  await panel.locator('[data-tipo="opiniones"]').getByTestId('antonio-aviso-ir').click()
  await expect(page).toHaveURL(/\/reportes\/opiniones/, { timeout: 30_000 })

  // Descartado por hoy: no vuelve al recargar; los demás siguen.
  await page.goto('/escritorio')
  await expect(panel.getByTestId('antonio-aviso')).toHaveCount(3, { timeout: 30_000 })
  await panel.locator('[data-tipo="cuentas"]').getByTestId('antonio-aviso-descartar').click()
  await expect(panel.getByTestId('antonio-aviso')).toHaveCount(2)
  await page.reload()
  await expect(panel.getByTestId('antonio-aviso')).toHaveCount(2, { timeout: 30_000 })
  await expect(panel.locator('[data-tipo="cuentas"]')).toHaveCount(0)

  // También en Tu Día.
  await page.goto('/tu-dia')
  await expect(page.getByTestId('antonio-dueno').getByTestId('antonio-aviso')).toHaveCount(2, { timeout: 30_000 })

  // Teléfono: una columna sin desborde.
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/escritorio')
  await expect(page.getByTestId('antonio-dueno')).toBeVisible({ timeout: 30_000 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByTestId('antonio-dueno').screenshot({ path: path.join(CAPTURAS, 'servicio-sistema-escritorio-375.png') })
})

/* ── S06 Consejos del sistema ── */

test('S06 — Consejos del sistema: cada uno probado contra el código, sale al dueño y se apaga', async ({ page }) => {
  // Verificación contra el código: el archivo existe y contiene la evidencia literal de la función.
  for (const tip of TIPS_SISTEMA) {
    const archivo = path.join(__dirname, '..', tip.archivo)
    expect(existsSync(archivo), `${tip.id}: falta ${tip.archivo}`).toBeTruthy()
    expect(readFileSync(archivo, 'utf8').includes(tip.evidencia), `${tip.id}: ${tip.archivo} no contiene «${tip.evidencia}»`).toBeTruthy()
  }
  const api = await apiCaja(t)
  const r = await (await api.get('/api/servicio/avisos')).json() as AvisosResp
  expect(r.tip).not.toBeNull()
  expect(TIPS_SISTEMA.map(x => x.id)).toContain(r.tip?.id)
  expect(r.tip).not.toHaveProperty('archivo')
  await api.dispose()

  await page.setViewportSize({ width: 1280, height: 900 })
  await loginCaja(page, t)
  await page.goto('/escritorio')
  await expect(page.getByTestId('antonio-tip')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('antonio-tip-apagar').click()
  await expect(page.getByTestId('antonio-tip')).toBeHidden()
  await expect.poll(() => ajusteGuardado('tips_sistema')).toBe('false')
  await page.reload()
  await expect(page.getByTestId('antonio-dueno')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('antonio-tip')).toHaveCount(0)
  // El mismo ajuste en Configuración › Servicio › Antonio para ti.
  await page.goto('/configuracion?tab=servicio')
  await expect(page.getByTestId('tab-servicio')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Consejos de ActivoPOS' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: 'Avisos del día' })).toHaveAttribute('aria-pressed', 'true')
})

/* ── S07 Roles ── */

test('S07 — Cajero y mesero no ven avisos de dueño (API 403 y nada en pantalla)', async ({ page }) => {
  const caj = await apiComo(cajeroId, 'cashier', 'ZZ Cajera Sol')
  expect((await caj.get('/api/servicio/avisos')).status()).toBe(403)
  expect((await caj.post('/api/servicio/avisos', { data: { tips_sistema: true } })).status()).toBe(403)
  await caj.dispose()
  const mes = await apiComo(meseroId, 'mesero', 'ZZ Mesero Tito')
  expect((await mes.get('/api/servicio/avisos')).status()).toBe(403)
  await mes.dispose()
  expect(ajusteGuardado('tips_sistema')).toBe('false')

  await page.setViewportSize({ width: 1280, height: 900 })
  await comoCajero(page)
  const resp = page.waitForResponse(r => r.url().includes('/api/servicio/avisos'), { timeout: 30_000 })
  await page.goto('/escritorio')
  expect((await resp).status()).toBe(403)
  await expect(page.getByTestId('antonio-dueno')).toHaveCount(0)
})
