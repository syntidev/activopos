/**
 * Servicio inteligente F3 — opinión del cliente (rama feat/servicio-opinion).
 * Tenant PROPIO "ZZ Opina Pruebas" (slug zzopina-pruebas), creado por SQL si falta. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-opinion.spec.ts --no-deps
 *
 * Cubre: token válido guarda la opinión con venta, mesa y mesero; token reusado y caducado → error claro; botón de Google
 * visible con 1 y con 5 estrellas (anti review-gating); rate limit; panel solo admin (cajero/mesero 403); QR del ticket
 * según el ajuste (HTML y ticket-data); alerta ≤2 en Notificaciones. Capturas: 390 (pública) y 1280 (panel).
 */
import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test'
import { SignJWT } from 'jose'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { firmarOpinion } from '../src/lib/opinion'

// lib/opinion lee el secreto al firmar (no al importar): el mismo JWT_SECRET del servidor de pruebas.
process.env.JWT_SECRET = envValue('JWT_SECRET')

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const SLUG = 'zzopina-pruebas'
const GOOGLE = 'https://g.page/r/ZZopinaPruebas/review'
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

let bid = 0
let adminId = 0
let cajeroId = 0
let meseroId = 0
let productId = 0
let metodoId = 0
let abriCaja = false

function assertTenant(): void {
  const name = one(`SELECT name FROM businesses WHERE id=${bid}`)
  if (name !== 'ZZ Opina Pruebas') throw new Error(`El negocio ${bid} ("${name}") no es el tenant ZZ Opina: no se escribe en él`)
}

function usuario(nombre: string, email: string, rol: string): number {
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${bid}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3) WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  return Number(one(`SELECT id FROM users WHERE email='${email}' AND business_id=${bid}`))
}

function ajustes(opinion: { activo: boolean; qr_ticket: boolean; google_url: string | null }): void {
  assertTenant()
  sql(`UPDATE businesses SET settings='${JSON.stringify({ pos_modo_cuentas: true, pos_modo_mesero: true, opinion })}' WHERE id=${bid}`)
}

async function api(userId: number, role: string): Promise<APIRequestContext> {
  assertTenant()
  const token = await new SignJWT({ userId, businessId: bid, role, name: `ZZ ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
}

/** IP propia por prueba (x-real-ip, como Nginx): el rate limit de una prueba no contamina a las demás. */
async function publico(ip: string): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { 'x-real-ip': ip } })
}

async function ventaPagada(admin: APIRequestContext, draftId?: number): Promise<number> {
  const rate = (await (await admin.get('/api/rates/bcv')).json() as { rate: number }).rate
  const r = await admin.post('/api/sales', {
    data: {
      status: 'paid', origin: 'pos', items: [{ product_id: productId, quantity: 1, sale_mode: 'unit' }],
      payments: [{ payment_method_id: metodoId, amount_usd: 6, amount_bs: Math.round(6 * rate * 100) / 100 }],
      ...(draftId ? { draft_id: draftId } : {}),
    },
  })
  expect(r.status(), await r.text()).toBe(201)
  const body = await r.json() as { sale?: { id: number }; id?: number }
  return body.sale?.id ?? body.id as number
}

async function tokenDeVenta(admin: APIRequestContext, saleId: number): Promise<string> {
  const r = await admin.get(`/api/sales/${saleId}/ticket-data`)
  const body = await r.json() as { ticket: { sale: { opinion_path?: string | null } } }
  const p = body.ticket.sale.opinion_path
  if (!p) throw new Error('ticket-data sin opinion_path')
  return p.replace('/opina/', '')
}

test.beforeAll(async () => {
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT 'ZZ Opina Pruebas', 'zzopina@example.test', '${SLUG}', 0, 'ZZ Opina Pruebas', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${SLUG}')`)
  bid = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  assertTenant()
  adminId = usuario('ZZ Opina Admin', 'zzopina-admin@example.test', 'admin')
  cajeroId = usuario('ZZ Opina Cajera', 'zzopina-cajera@example.test', 'cashier')
  meseroId = usuario('ZZ Mesero Ana', 'zzopina-mesero@example.test', 'mesero')
  sql(`INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
       SELECT ${bid}, 'Efectivo USD', 'cash', 1, 0, 1 WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id=${bid})`)
  metodoId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} LIMIT 1`))
  limpiar()
  ajustes({ activo: true, qr_ticket: true, google_url: GOOGLE })
  const admin = await api(adminId, 'admin')
  const p = await admin.post('/api/products', { data: { name: 'ZZ Arepa Reina', price_per_unit_usd: 6, cost_per_unit_usd: 2, stock_quantity: 100 } })
  expect(p.status(), await p.text()).toBe(201)
  productId = (await p.json() as { product: { id: number } }).product.id
  abriCaja = await openOwnCashRegister(admin)
  await admin.dispose()
})

function limpiar(): void {
  assertTenant()
  sql(`DELETE FROM customer_feedback WHERE business_id=${bid}`)
  sql(`DELETE FROM notifications WHERE business_id=${bid}`)
  const ventas = sql(`SELECT id FROM sales WHERE business_id=${bid}`).split('\n').filter(Boolean)
  if (ventas.length > 0) {
    const l = ventas.join(',')
    sql(`DELETE FROM sale_payments WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sale_items WHERE sale_id IN (${l})`)
    sql(`DELETE FROM sales WHERE id IN (${l})`)
  }
  sql(`DELETE FROM activity_logs WHERE business_id=${bid}`)
  const prods = sql(`SELECT id FROM products WHERE business_id=${bid}`).split('\n').filter(Boolean)
  if (prods.length > 0) {
    sql(`DELETE FROM inventory_entries WHERE product_id IN (${prods.join(',')})`)
    sql(`DELETE FROM products WHERE business_id=${bid}`)
  }
}

test.afterAll(async () => {
  if (abriCaja) {
    const admin = await api(adminId, 'admin')
    await closeOwnCashRegister(admin)
    await admin.dispose()
  }
  limpiar()
  sql(`DELETE FROM cash_movements WHERE business_id=${bid}`)
  sql(`DELETE FROM cash_registers WHERE business_id=${bid}`)
  ajustes({ activo: false, qr_ticket: false, google_url: null })
})

test('O01 — cuenta del mesero cobrada en caja: la tableta pide el token y la opinión se guarda con venta, mesa y mesero; ≤2 alerta al dueño', async () => {
  const mesero = await api(meseroId, 'mesero')
  const admin = await api(adminId, 'admin')
  const pub = await publico('10.9.0.1')
  try {
    const d = await mesero.post('/api/pos/drafts', { data: { label: 'ZZ Mesa 4', items: [{ product_id: productId, quantity: 1 }] } })
    expect(d.status(), await d.text()).toBeLessThan(300)
    const draftId = Number(one(`SELECT id FROM sales WHERE business_id=${bid} AND status='draft' AND draft_label='ZZ Mesa 4' ORDER BY id DESC LIMIT 1`))
    expect(draftId).toBeGreaterThan(0)

    // Antes de cobrar, la tableta no recibe token.
    expect((await mesero.get(`/api/opinion/token?draft=${draftId}`)).status()).toBe(404)

    const saleId = await ventaPagada(admin, draftId)
    expect(one(`SELECT CONCAT(atencion_draft_id,'|',atencion_label,'|',atendio_id) FROM sales WHERE id=${saleId}`)).toBe(`${draftId}|ZZ Mesa 4|${meseroId}`)

    const t = await mesero.get(`/api/opinion/token?draft=${draftId}`)
    expect(t.status(), await t.text()).toBe(200)
    const datos = await t.json() as { token: string; publica: { negocio: string; google_url: string | null } }
    expect(datos.publica).toMatchObject({ negocio: 'ZZ Opina Pruebas', google_url: GOOGLE })

    const g = await pub.post(`/api/public/opinion/${datos.token}`, { data: { rating: 2, chips: ['sabor'], comentario: 'ZZ tardó la comida' } })
    expect(g.status(), await g.text()).toBe(201)
    expect(one(`SELECT CONCAT(sale_id,'|',rating,'|',mesa,'|',atendio_id,'|',origen,'|',comentario) FROM customer_feedback WHERE business_id=${bid} AND sale_id=${saleId}`))
      .toBe(`${saleId}|2|ZZ Mesa 4|${meseroId}|tableta|ZZ tardó la comida`)

    // Alerta ≤2: fila en notifications y aparece en la campana (history) apuntando al panel.
    expect(one(`SELECT COUNT(*) FROM notifications WHERE business_id=${bid} AND type='opinion_baja'`)).toBe('1')
    const h = await admin.get('/api/notifications/history')
    const hist = await h.json() as { notifications: { type: string; title: string; url: string }[] }
    expect(hist.notifications.find(n => n.type === 'opinion')).toMatchObject({ title: 'Opinión baja: 2 de 5', url: '/reportes/opiniones' })

    // Con 4 no hay alerta nueva.
    const s2 = await ventaPagada(admin)
    expect((await pub.post(`/api/public/opinion/${await tokenDeVenta(admin, s2)}`, { data: { rating: 4 } })).status()).toBe(201)
    expect(one(`SELECT COUNT(*) FROM notifications WHERE business_id=${bid} AND type='opinion_baja'`)).toBe('1')
  } finally {
    await mesero.dispose(); await admin.dispose(); await pub.dispose()
  }
})

test('O02 — token reusado → 409 y la página dice que ya opinó; caducado → 410 y aviso; alterado → 404', async ({ page }) => {
  const admin = await api(adminId, 'admin')
  const pub = await publico('10.9.0.2')
  try {
    const saleId = await ventaPagada(admin)
    const token = await tokenDeVenta(admin, saleId)
    expect((await pub.post(`/api/public/opinion/${token}`, { data: { rating: 5 } })).status()).toBe(201)
    const otra = await pub.post(`/api/public/opinion/${token}`, { data: { rating: 1 } })
    expect(otra.status()).toBe(409)
    expect((await otra.json() as { error: string }).error).toContain('Ya recibimos tu opinión')
    expect(one(`SELECT COUNT(*) FROM customer_feedback WHERE sale_id=${saleId}`)).toBe('1')
    await page.goto(`/opina/${token}`)
    await expect(page.getByTestId('opinion-aviso')).toHaveAttribute('data-estado', 'usado')
    await expect(page.getByRole('heading', { name: 'Ya recibimos tu opinión' })).toBeVisible()

    // Caducado: firmado con un vencimiento de ayer.
    const s2 = await ventaPagada(admin)
    const viejo = firmarOpinion(s2, new Date(Date.now() - 86_400_000), 'qr')
    const c = await pub.post(`/api/public/opinion/${viejo}`, { data: { rating: 3 } })
    expect(c.status()).toBe(410)
    expect((await c.json() as { error: string }).error).toContain('venció')
    await page.goto(`/opina/${viejo}`)
    await expect(page.getByRole('heading', { name: 'Este enlace ya venció' })).toBeVisible()

    // Firma alterada.
    const malo = `${token.slice(0, -2)}xx`
    expect((await pub.post(`/api/public/opinion/${malo}`, { data: { rating: 3 } })).status()).toBe(404)
    // Calificación fuera de rango.
    const s3 = await ventaPagada(admin)
    expect((await pub.post(`/api/public/opinion/${await tokenDeVenta(admin, s3)}`, { data: { rating: 6 } })).status()).toBe(400)
  } finally {
    await admin.dispose(); await pub.dispose()
  }
})

test('O03 — anti review-gating: el botón de Google está con 1 y con 5 estrellas (y antes de elegir); captura 390', async ({ browser }) => {
  const admin = await api(adminId, 'admin')
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  try {
    for (const nota of [1, 5]) {
      const token = await tokenDeVenta(admin, await ventaPagada(admin))
      await page.goto(`/opina/${token}`)
      const boton = page.getByTestId('opinion-google-boton')
      await expect(boton).toBeVisible()
      await expect(boton).toHaveAttribute('href', GOOGLE)
      await expect(page.getByText('Tu opinión nos ayuda. Si quieres, también puedes contarlo en Google.')).toBeVisible()
      await page.getByTestId(`opinion-cara-${nota}`).click()
      await expect(page.getByTestId(`opinion-cara-${nota}`)).toHaveAttribute('aria-checked', 'true')
      await expect(boton).toBeVisible()
      await page.getByTestId('opinion-chip-atencion').click()
      if (nota === 5) await page.screenshot({ path: path.join(CAPTURAS, 'opinion-publica-390.png'), fullPage: true })
      await page.getByTestId('opinion-enviar').click()
      await expect(page.getByTestId('opinion-gracias')).toBeVisible()
      await expect(page.getByTestId('opinion-google-boton')).toBeVisible()
      if (nota === 1) await page.screenshot({ path: path.join(CAPTURAS, 'opinion-gracias-390.png'), fullPage: true })
    }
    // Sin enlace configurado: no hay botón.
    ajustes({ activo: true, qr_ticket: true, google_url: null })
    const token = await tokenDeVenta(admin, await ventaPagada(admin))
    await page.goto(`/opina/${token}`)
    await expect(page.getByTestId('opinion-form')).toBeVisible()
    await expect(page.getByTestId('opinion-google')).toHaveCount(0)
  } finally {
    ajustes({ activo: true, qr_ticket: true, google_url: GOOGLE })
    await ctx.close(); await admin.dispose()
  }
})

test('O04 — rate limit: más de 20 envíos por IP en 10 min → 429', async () => {
  const pub = await publico(`10.9.4.${Date.now() % 250}`)
  try {
    const estados: number[] = []
    for (let i = 0; i < 21; i++) estados.push((await pub.post('/api/public/opinion/zz.zz.q.invalido', { data: { rating: 3 } })).status())
    expect(estados.slice(0, 20).every(s => s === 404)).toBe(true)
    expect(estados[20]).toBe(429)
    // Otra IP sigue entrando.
    const otra = await publico('10.9.4.251')
    expect((await otra.post('/api/public/opinion/zz.zz.q.invalido', { data: { rating: 3 } })).status()).toBe(404)
    await otra.dispose()
  } finally {
    await pub.dispose()
  }
})

test('O05 — panel solo admin: cajero y mesero 403; admin ve promedio, filtros por mesero y turno; captura 1280', async ({ browser }) => {
  for (const [id, rol] of [[cajeroId, 'cashier'], [meseroId, 'mesero']] as const) {
    const c = await api(id, rol)
    expect((await c.get('/api/opiniones')).status(), rol).toBe(403)
    await c.dispose()
  }
  const admin = await api(adminId, 'admin')
  const r = await admin.get('/api/opiniones')
  expect(r.status()).toBe(200)
  const d = await r.json() as { total: number; promedio: number; personal: { id: number; nombre: string }[]; filas: { atendio: string | null; mesa: string | null }[] }
  expect(d.total).toBeGreaterThanOrEqual(4)
  expect(d.personal.map(p => p.id)).toContain(meseroId)
  const soloMesero = await (await admin.get(`/api/opiniones?atendio=${meseroId}`)).json() as { total: number; filas: { mesa: string | null; atendio: string | null }[] }
  expect(soloMesero.total).toBe(1)
  expect(soloMesero.filas[0]).toMatchObject({ mesa: 'ZZ Mesa 4', atendio: 'ZZ Mesero Ana' })
  expect((await admin.get('/api/opiniones?desde=2026-12-10&hasta=2026-12-01')).status()).toBe(400)
  await admin.dispose()

  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 900 } })
  const token = await new SignJWT({ userId: adminId, businessId: bid, role: 'admin', name: 'ZZ Opina Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await ctx.addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  const page = await ctx.newPage()
  try {
    await page.goto('/reportes/opiniones')
    await expect(page.getByTestId('opiniones-panel')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByTestId('opiniones-promedio')).not.toHaveText('—')
    await expect(page.getByTestId('opiniones-lista')).toContainText('ZZ tardó la comida')
    await page.screenshot({ path: path.join(CAPTURAS, 'opiniones-panel-1280.png'), fullPage: true })
    // La campana muestra la alerta ≤2.
    await page.getByRole('button', { name: /notificaciones/i }).first().click()
    await expect(page.getByText('Opinión baja: 2 de 5')).toBeVisible()
    // Cajero en la página: fuera.
    const cajero = await browser.newContext({ baseURL: BASE })
    const tc = await new SignJWT({ userId: cajeroId, businessId: bid, role: 'cashier', name: 'ZZ Cajera' })
      .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(envValue('JWT_SECRET')))
    await cajero.addCookies([{ name: 'activopos_session', value: tc, url: BASE }])
    const pc = await cajero.newPage()
    await pc.goto('/reportes/opiniones')
    await expect(pc).not.toHaveURL(/\/reportes\/opiniones/)
    await cajero.close()
  } finally {
    await ctx.close()
  }
})

test('O06 — QR del ticket según el ajuste: HTML y ticket-data lo traen solo con el QR encendido, cobrada y sin opinar', async () => {
  const admin = await api(adminId, 'admin')
  try {
    const saleId = await ventaPagada(admin)
    const html = async (): Promise<string> => (await admin.get(`/api/sales/${saleId}/ticket`)).text()
    const path_ = async (): Promise<string | null | undefined> =>
      (await (await admin.get(`/api/sales/${saleId}/ticket-data`)).json() as { ticket: { sale: { opinion_path?: string | null } } }).ticket.sale.opinion_path

    expect(await path_()).toMatch(/^\/opina\/[0-9a-z]+\.[0-9a-z]+\.q\.[A-Za-z0-9_-]{22}$/)
    const con = await html()
    expect(con).toContain('data-ticket-opinion')
    expect(con).toContain('<svg')

    ajustes({ activo: true, qr_ticket: false, google_url: GOOGLE })
    expect(await path_()).toBeNull()
    expect(await html()).not.toContain('data-ticket-opinion')

    ajustes({ activo: false, qr_ticket: true, google_url: GOOGLE })
    expect(await path_()).toBeNull()
    // Apagado: tampoco hay token para la tableta.
    expect((await admin.get(`/api/opinion/token?sale=${saleId}`)).status()).toBe(404)

    ajustes({ activo: true, qr_ticket: true, google_url: GOOGLE })
    const pub = await publico('10.9.0.6')
    expect((await pub.post(`/api/public/opinion/${(await path_())?.replace('/opina/', '')}`, { data: { rating: 5 } })).status()).toBe(201)
    await pub.dispose()
    // Ya opinó: el QR no vuelve a salir y la tableta recibe 409.
    expect(await path_()).toBeNull()
    expect((await admin.get(`/api/opinion/token?sale=${saleId}`)).status()).toBe(409)
  } finally {
    ajustes({ activo: true, qr_ticket: true, google_url: GOOGLE })
    await admin.dispose()
  }
})

test('O08 — /mesero: la caja cobra la cuenta abierta y la tableta ofrece «Pásale la tableta»; la opinión entra y vuelve sola; captura 1194', async ({ browser }) => {
  const mesero = await api(meseroId, 'mesero')
  const admin = await api(adminId, 'admin')
  const token = await new SignJWT({ userId: meseroId, businessId: bid, role: 'mesero', name: 'ZZ Mesero Ana' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1194, height: 834 }, hasTouch: true })
  await ctx.addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  const page = await ctx.newPage()
  try {
    await mesero.post('/api/pos/drafts', { data: { label: 'ZZ Mesa 7', items: [{ product_id: productId, quantity: 1 }] } })
    const draftId = Number(one(`SELECT id FROM sales WHERE business_id=${bid} AND status='draft' AND draft_label='ZZ Mesa 7' ORDER BY id DESC LIMIT 1`))
    await page.goto('/mesero')
    await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 60_000 })
    await page.getByTestId('mesero-cuenta-fila').filter({ hasText: 'ZZ Mesa 7' }).click()
    // Desde F1 la barra muestra la mesa y además el total ($ y Bs): basta con que nombre la mesa.
    await expect(page.getByTestId('mesero-barra-cuenta')).toContainText('ZZ Mesa 7')

    // La caja cobra (otra sesión) y borra el borrador, como el cobro real del Modo Caja.
    const saleId = await ventaPagada(admin, draftId)
    await admin.delete(`/api/pos/drafts/${draftId}`)

    await expect(page.getByTestId('mesero-opinion')).toBeVisible({ timeout: 40_000 })
    await page.getByTestId('mesero-pasa-tableta').click()
    await expect(page.getByTestId('pasa-tableta')).toBeVisible()
    await page.getByTestId('opinion-cara-4').click()
    await expect(page.getByTestId('opinion-google')).toBeVisible()
    await page.screenshot({ path: path.join(CAPTURAS, 'opinion-tableta-1194.png') })
    await page.getByTestId('opinion-enviar').click()
    await expect(page.getByTestId('opinion-gracias')).toBeVisible()
    // Vuelve sola a la cuenta tras el "¡Gracias!".
    await expect(page.getByTestId('pasa-tableta')).toHaveCount(0, { timeout: 10_000 })
    expect(one(`SELECT CONCAT(rating,'|',origen,'|',mesa,'|',atendio_id) FROM customer_feedback WHERE sale_id=${saleId}`)).toBe(`4|tableta|ZZ Mesa 7|${meseroId}`)
  } finally {
    await ctx.close(); await mesero.dispose(); await admin.dispose()
  }
})

test('O07 — Configuración › Opinión del cliente: el dueño guarda el enlace de Google; uno que no es de Google → 422; cajero 403', async () => {
  const admin = await api(adminId, 'admin')
  const cajero = await api(cajeroId, 'cashier')
  try {
    expect((await cajero.get('/api/config/opinion')).status()).toBe(403)
    const malo = await admin.patch('/api/config/opinion', { data: { google: 'https://evil.example.com/review' } })
    expect(malo.status()).toBe(422)
    const placeId = await admin.patch('/api/config/opinion', { data: { google: 'ChIJZZopinaPruebas123' } })
    expect(placeId.status()).toBe(200)
    expect((await placeId.json() as { config: { google_url: string } }).config.google_url).toBe('https://search.google.com/local/writereview?placeid=ChIJZZopinaPruebas123')
    const ok = await admin.patch('/api/config/opinion', { data: { google: GOOGLE, activo: true, qr_ticket: true } })
    expect((await ok.json() as { config: { google_url: string } }).config.google_url).toBe(GOOGLE)
  } finally {
    await admin.dispose(); await cajero.dispose()
  }
})
