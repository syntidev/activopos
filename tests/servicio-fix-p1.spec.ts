/**
 * Fix de los P1 de la certificación del servicio inteligente (rama fix/servicio-p1, CLI-A).
 * Tenant PROPIO "ZZ Fix P1 Pruebas" (slug zzfixp1-pruebas), creado por SQL si falta. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-fix-p1.spec.ts
 *
 * P1-1 token de opinión: mesero/cajero solo de una venta suya cobrada hace ≤ 15 min; el mesero nunca por ?sale=; 30/h → 429.
 * P2-5 con ?draft= solo atencion_draft_id (nunca el id de una venta vieja).
 * P1-2 Reportes › Venta sugerida › «Por tipo» trae y pinta Bs junto al USD.
 * P2-6 /mi-turno pasa por el middleware (rol restringido → su casa). P2-7 /opina con %-escape roto → «inválido», no 500.
 * (P1-3, el motor que lanza, está en tests/certificacion-servicio.spec.ts › N5.)
 */
import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test'
import { SignJWT } from 'jose'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const CAPTURAS = path.join(__dirname, '__capturas__', 'servicio-fix-p1')
const SLUG = 'zzfixp1-pruebas'
const NOMBRE = 'ZZ Fix P1 Pruebas'
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

let bid = 0
const u = { admin: 0, cajero: 0, cajero2: 0, mesero: 0, mesero2: 0, operador: 0 }
let productId = 0
let metodoId = 0
let abriCaja = false

function assertTenant(): void {
  const name = one(`SELECT name FROM businesses WHERE id=${bid}`)
  if (name !== NOMBRE || [33, 55, 87].includes(bid)) throw new Error(`El negocio ${bid} ("${name}") no es el tenant ZZ Fix P1: no se escribe en él`)
}

function usuario(nombre: string, email: string, rol: string): number {
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${bid}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3) WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  return Number(one(`SELECT id FROM users WHERE email='${email}' AND business_id=${bid}`))
}

async function api(userId: number, role: string): Promise<APIRequestContext> {
  assertTenant()
  const token = await new SignJWT({ userId, businessId: bid, role, name: `ZZ ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
}

async function cookie(userId: number, role: string): Promise<string> {
  return new SignJWT({ userId, businessId: bid, role, name: `ZZ ${role}` })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}

/** Cobra 1 unidad (efectivo) como quien llame; con draftId, cobra esa cuenta del Modo Caja/mesero. */
async function cobrar(quien: APIRequestContext, draftId?: number): Promise<number> {
  const rate = (await (await quien.get('/api/rates/bcv')).json() as { rate: number }).rate
  const r = await quien.post('/api/sales', {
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

async function cuentaDelMesero(mesero: APIRequestContext, etiqueta: string): Promise<number> {
  const d = await mesero.post('/api/pos/drafts', { data: { label: etiqueta, items: [{ product_id: productId, quantity: 1 }] } })
  expect(d.status(), await d.text()).toBeLessThan(300)
  return Number(one(`SELECT id FROM sales WHERE business_id=${bid} AND status='draft' AND draft_label='${etiqueta}' ORDER BY id DESC LIMIT 1`))
}

function limpiar(): void {
  assertTenant()
  sql(`DELETE FROM customer_feedback WHERE business_id=${bid}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${bid}`)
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

test.beforeAll(async () => {
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT '${NOMBRE}', 'zzfixp1@example.test', '${SLUG}', 0, '${NOMBRE}', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${SLUG}')`)
  bid = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  assertTenant()
  u.admin = usuario('ZZ Fix Admin', 'zzfixp1-admin@example.test', 'admin')
  u.cajero = usuario('ZZ Fix Cajera', 'zzfixp1-cajera@example.test', 'cashier')
  u.cajero2 = usuario('ZZ Fix Cajero Dos', 'zzfixp1-cajero2@example.test', 'cashier')
  u.mesero = usuario('ZZ Fix Mesero', 'zzfixp1-mesero@example.test', 'mesero')
  u.mesero2 = usuario('ZZ Fix Mesera Dos', 'zzfixp1-mesero2@example.test', 'mesero')
  u.operador = usuario('ZZ Fix Operador', 'zzfixp1-operador@example.test', 'operador_reservas')
  sql(`INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
       SELECT ${bid}, 'Efectivo USD', 'cash', 1, 0, 1 WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id=${bid})`)
  metodoId = Number(one(`SELECT id FROM payment_methods WHERE business_id=${bid} LIMIT 1`))
  limpiar()
  const servicio = { activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 10, usuarios_off: [], tipos_categoria: {}, combina_activo: true }
  sql(`UPDATE businesses SET settings='${JSON.stringify({ pos_modo_cuentas: true, pos_modo_mesero: true, servicio_tips: servicio, opinion: { activo: true, qr_ticket: true, google_url: null } })}' WHERE id=${bid}`)
  const admin = await api(u.admin, 'admin')
  const p = await admin.post('/api/products', { data: { name: 'ZZ Cachapa Fix', price_per_unit_usd: 6, cost_per_unit_usd: 2, stock_quantity: 200 } })
  expect(p.status(), await p.text()).toBe(201)
  productId = (await p.json() as { product: { id: number } }).product.id
  abriCaja = await openOwnCashRegister(admin)
  await admin.dispose()
})

test.afterAll(async () => {
  if (!bid) return
  if (abriCaja) {
    const admin = await api(u.admin, 'admin')
    await closeOwnCashRegister(admin)
    await admin.dispose()
  }
  limpiar()
  sql(`DELETE FROM cash_movements WHERE business_id=${bid}`)
  sql(`DELETE FROM cash_registers WHERE business_id=${bid}`)
  sql(`UPDATE businesses SET settings='{}' WHERE id=${bid}`)
})

test('F01 — mesero: token solo por ?draft= de SU cuenta cobrada hace ≤ 15 min; ?sale= → 403; otro mesero → 404', async () => {
  const mesero = await api(u.mesero, 'mesero')
  const mesero2 = await api(u.mesero2, 'mesero')
  const admin = await api(u.admin, 'admin')
  try {
    const draftId = await cuentaDelMesero(mesero, 'ZZ Fix Mesa 1')
    const saleId = await cobrar(admin, draftId)
    expect(one(`SELECT CONCAT(atencion_draft_id,'|',atendio_id) FROM sales WHERE id=${saleId}`)).toBe(`${draftId}|${u.mesero}`)

    expect((await mesero.get(`/api/opinion/token?sale=${saleId}`)).status()).toBe(403)
    expect((await mesero2.get(`/api/opinion/token?draft=${draftId}`)).status()).toBe(404)
    const ok = await mesero.get(`/api/opinion/token?draft=${draftId}`)
    expect(ok.status(), await ok.text()).toBe(200)

    // Pasados 15 min del cobro, el mesero ya no lo obtiene; el dueño sí (sus 7 días: QR, reimpresión).
    sql(`UPDATE sales SET sold_at = UTC_TIMESTAMP(3) - INTERVAL 20 MINUTE WHERE id=${saleId} AND business_id=${bid}`)
    expect((await mesero.get(`/api/opinion/token?draft=${draftId}`)).status()).toBe(404)
    expect((await admin.get(`/api/opinion/token?sale=${saleId}`)).status()).toBe(200)
  } finally {
    await Promise.all([mesero.dispose(), mesero2.dispose(), admin.dispose()])
  }
})

test('F02 — cajero: ?sale= solo de una venta que cobró él (≤ 15 min); la de otro → 404 sin revelar si existe', async () => {
  const cajero = await api(u.cajero, 'cashier')
  const admin = await api(u.admin, 'admin')
  try {
    const ajena = await cobrar(admin)
    expect((await cajero.get(`/api/opinion/token?sale=${ajena}`)).status()).toBe(404)
    const propia = await cobrar(cajero)
    const r = await cajero.get(`/api/opinion/token?sale=${propia}`)
    expect(r.status(), await r.text()).toBe(200)
    sql(`UPDATE sales SET sold_at = UTC_TIMESTAMP(3) - INTERVAL 16 MINUTE WHERE id=${propia} AND business_id=${bid}`)
    expect((await cajero.get(`/api/opinion/token?sale=${propia}`)).status()).toBe(404)
  } finally {
    await Promise.all([cajero.dispose(), admin.dispose()])
  }
})

test('F03 — P2-5: ?draft=<id de una venta vieja sin cuenta> ya no devuelve el token de esa venta', async () => {
  const admin = await api(u.admin, 'admin')
  try {
    const vieja = await cobrar(admin)
    expect(one(`SELECT COUNT(*) FROM sales WHERE business_id=${bid} AND atencion_draft_id=${vieja}`)).toBe('0')
    expect((await admin.get(`/api/opinion/token?sale=${vieja}`)).status()).toBe(200)
    expect((await admin.get(`/api/opinion/token?draft=${vieja}`)).status()).toBe(404)
  } finally {
    await admin.dispose()
  }
})

test('F04 — límite por usuario: 30 pedidos de token por hora, el 31 → 429 (otro usuario no se ve afectado)', async () => {
  const cajero2 = await api(u.cajero2, 'cashier')
  const cajero = await api(u.cajero, 'cashier')
  try {
    for (let i = 0; i < 30; i++) {
      expect((await cajero2.get(`/api/opinion/token?sale=${900000 + i}`)).status()).toBe(404)
    }
    expect((await cajero2.get('/api/opinion/token?sale=900031')).status()).toBe(429)
    expect((await cajero.get('/api/opinion/token?sale=900031')).status()).toBe(404)
  } finally {
    await Promise.all([cajero2.dispose(), cajero.dispose()])
  }
})

test('F05 — Venta sugerida › «Por tipo»: el endpoint trae Bs y el panel pinta USD + Bs', async ({ browser }) => {
  const mesero = await api(u.mesero, 'mesero')
  const admin = await api(u.admin, 'admin')
  try {
    const draftId = await cuentaDelMesero(mesero, 'ZZ Fix Mesa Postre')
    sql(`INSERT INTO servicio_sugerencias (business_id, user_id, cuenta_id, cuenta_etiqueta, tipo, producto_id, producto_nombre, franja, resultado, precio_usd, created_at, updated_at)
         VALUES (${bid}, ${u.mesero}, ${draftId}, 'ZZ Fix Mesa Postre', 'postre', ${productId}, 'ZZ Cachapa Fix', 'noche', 'agregada', 6, NOW(3), NOW(3))`)
    const saleId = await cobrar(admin, draftId)
    const bsVenta = Number(one(`SELECT total_bs FROM sales WHERE id=${saleId}`))

    const d = await (await admin.get('/api/reports/venta-sugerida')).json() as { porTipo: Array<{ tipo: string; usd: number; bs: number }> }
    const postre = d.porTipo.find(t => t.tipo === 'postre')
    expect(postre).toBeDefined()
    expect(postre?.usd).toBe(6)
    expect(postre?.bs).toBeCloseTo(bsVenta, 2)

    const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 800 } })
    await ctx.addCookies([{ name: 'activopos_session', value: await cookie(u.admin, 'admin'), url: BASE }])
    const page = await ctx.newPage()
    try {
      await page.goto('/reportes/venta-sugerida')
      const fila = page.getByTestId('vs-tipo-postre')
      await expect(fila).toBeVisible({ timeout: 30_000 })
      await expect(fila).toContainText('$6.00')
      await expect(fila).toContainText('Bs.')
      await fila.scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(CAPTURAS, 'venta-sugerida-por-tipo-1280.png') })
      await page.setViewportSize({ width: 390, height: 844 })
      await fila.scrollIntoViewIfNeeded()
      await expect(fila).toContainText('Bs.')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'sin desborde horizontal en 390').toBe(true)
      await page.screenshot({ path: path.join(CAPTURAS, 'venta-sugerida-por-tipo-390.png') })
    } finally {
      await ctx.close()
    }
  } finally {
    await Promise.all([mesero.dispose(), admin.dispose()])
  }
})

test('F06 — P2-7: /opina con un %-escape roto nunca da 500; si llega a la página, dice «enlace no válido»', async ({ page }) => {
  for (const enlace of ['/opina/%E0%A4%A', '/opina/%25E0%25A4%25A', '/opina/abc%25']) {
    const r = await page.goto(enlace)
    const status = r?.status() ?? 0
    expect(status, enlace).toBeLessThan(500)
    // Next puede rechazar la URL antes de la página (400); si la deja pasar, la página la trata como enlace inválido.
    if (status === 200) await expect(page.getByTestId('opinion-aviso'), enlace).toHaveAttribute('data-estado', 'invalido')
  }
})

test('F07 — P2-6: /mi-turno lo cubre el middleware (sin sesión → /login; rol restringido → su casa)', async () => {
  const anon = await pwRequest.newContext({ baseURL: BASE })
  const operador = await api(u.operador, 'operador_reservas')
  try {
    const r = await anon.get('/mi-turno', { maxRedirects: 0 })
    expect(r.status()).toBe(307)
    expect(r.headers().location).toContain('/login')
    const o = await operador.get('/mi-turno', { maxRedirects: 0 })
    expect(o.status()).toBe(307)
    expect(o.headers().location).toContain('/reservas')
  } finally {
    await Promise.all([anon.dispose(), operador.dispose()])
  }
})
