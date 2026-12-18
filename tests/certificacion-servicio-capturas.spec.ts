/**
 * F6 — Capturas para la aprobación visual de Carlos (1440 · 1280 · 390) del servicio inteligente.
 * No certifica lógica (eso lo hacen las servicio-*.spec.ts y certificacion-servicio.spec.ts): siembra datos reales en el
 * tenant "ZZ Caja Pruebas" y fotografía cada pantalla. Una pantalla que falle no detiene las demás (queda en el log).
 * Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/certificacion-servicio-capturas.spec.ts
 */
import { test, expect, request as pwRequest, type Browser, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { mkdirSync, writeFileSync } from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'
import { PLANTILLA_CATALOGO, PLANTILLA_COMIDA } from '../src/lib/servicio/momentos'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 600_000 })

const DIR = path.join(__dirname, '__capturas__', 'certificacion-servicio')
const MESERO_EMAIL = 'zzcaja-mesero-capt@example.test'
const VISTAS = [{ n: '1440', w: 1440, h: 900 }, { n: '1280', w: 1280, h: 800 }, { n: '390', w: 390, h: 844 }]
const log: Array<{ pantalla: string; vista: string; ok: boolean; nota?: string }> = []

let t: CajaTenant
let menu: Menu
let meseroId = 0
let opinaPath = ''
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

function settings(cuentas: boolean): void {
  assertCajaTenant(t.businessId)
  const s = {
    pos_modo_cuentas: cuentas, pos_modo_mesero: cuentas,
    // confianza 26: clave de caché de pares propia de esta spec (no hereda la de otra corrida).
    servicio_tips: { activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 10, usuarios_off: [], tipos_categoria: {}, combina_activo: true, soporte_min: 3, confianza_min: 26 },
    opinion: { activo: true, qr_ticket: true, google_url: 'ChIJzzCertificacionServicio' },
  }
  sql(`UPDATE businesses SET settings='${JSON.stringify(s)}' WHERE id=${t.businessId}`)
}
async function cookie(userId: number, role: string, name: string): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId, businessId: t.businessId, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function pagina(browser: Browser, quien: 'admin' | 'mesero', v: { w: number; h: number }): Promise<Page> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: v.w, height: v.h }, hasTouch: quien === 'mesero' })
  const [id, rol, nombre] = quien === 'admin' ? [t.adminId, 'admin', 'ZZ Caja Admin'] : [meseroId, 'mesero', 'ZZ Mesera Capt']
  await ctx.addCookies([{ name: 'activopos_session', value: await cookie(id as number, rol as string, nombre as string), url: BASE }])
  return ctx.newPage()
}
async function foto(browser: Browser, pantalla: string, quien: 'admin' | 'mesero', paso: (page: Page, vista: string) => Promise<void>): Promise<void> {
  for (const v of VISTAS) {
    const page = await pagina(browser, quien, v)
    try {
      await paso(page, v.n)
      await page.waitForTimeout(600) // animaciones de entrada
      await page.screenshot({ path: path.join(DIR, `${pantalla}-${v.n}.png`), fullPage: true })
      const desborde = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
      log.push({ pantalla, vista: v.n, ok: true, ...(desborde ? { nota: 'desborde horizontal' } : {}) })
    } catch (e) {
      await page.screenshot({ path: path.join(DIR, `${pantalla}-${v.n}-FALLO.png`), fullPage: true }).catch(() => undefined)
      log.push({ pantalla, vista: v.n, ok: false, nota: (e as Error).message.split('\n')[0] })
    } finally {
      await page.context().close()
    }
  }
}
function venta(productos: number[], precio: number, atendio: number | null): number {
  assertCajaTenant(t.businessId)
  const n = `ZZCAPT-${Math.random().toString(36).slice(2, 8)}`
  const total = precio * productos.length
  sql(`INSERT INTO sales (business_id, cashier_id, atendio_id, ticket_number, status, origin, total_usd, total_bs, rate_used, sold_at, created_at, updated_at)
       VALUES (${t.businessId}, ${t.adminId}, ${atendio ?? 'NULL'}, '${n}', 'paid', 'pos', ${total}, ${total * 40}, 40, NOW(3) - INTERVAL 1 DAY, NOW(3) - INTERVAL 2 DAY, NOW(3))`)
  const sid = Number(one(`SELECT id FROM sales WHERE business_id=${t.businessId} AND ticket_number='${n}'`))
  sql(productos.map(p => `INSERT INTO sale_items (sale_id, product_id, product_name, sale_mode, unit_label, quantity, price_per_unit_usd, subtotal_usd, subtotal_bs, rate_used)
       SELECT ${sid}, id, name, 'unit', 'und', 1, ${precio}, ${precio}, ${precio * 40}, 40 FROM products WHERE id=${p} AND business_id=${t.businessId}`).join(';\n'))
  return sid
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM customer_feedback WHERE business_id=${t.businessId}`)
  settings(true)
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${t.businessId}, 'ZZ Mesera Capt', '${MESERO_EMAIL}', '!no-login', 'mesero', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${MESERO_EMAIL}')`)
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  ;[...PLANTILLA_COMIDA, ...PLANTILLA_CATALOGO].forEach((r, i) => sql(`INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, updated_at)
    VALUES (${t.businessId}, '${r.texto}', '${r.momento}', 1, ${i}, NOW(3))`))
  // Ventas reales con un par fuerte Smash → Papas (6 de 8 tickets con Smash; lift 1.5) para "Combina con…" y "Mi turno".
  const vendidas: number[] = []
  for (let i = 0; i < 6; i++) vendidas.push(venta([menu.smash, menu.papas], 6, meseroId))
  for (let i = 0; i < 2; i++) vendidas.push(venta([menu.smash], 8, meseroId))
  // Tickets sin Smash: sin ellos el lift Smash→Papas sería 1 y el motor (bien) no sugiere nada.
  for (let i = 0; i < 4; i++) venta([menu.coca], 2, meseroId)
  // Opiniones reales por el flujo público (token firmado): 5, 4 y 2 estrellas (la de 2 dispara el aviso del dueño).
  const pub = await pwRequest.newContext({ baseURL: BASE })
  for (const [i, rating] of [[0, 5], [1, 4], [2, 2]] as const) {
    const r = await api.get(`/api/opinion/token?sale=${vendidas[i]}`)
    if (r.status() !== 200) throw new Error(`token ${r.status()} ${await r.text()}`)
    const { token } = (await r.json()) as { token: string }
    const o = await pub.post(`/api/public/opinion/${encodeURIComponent(token)}`, { data: { rating, comentario: rating <= 2 ? 'ZZ tardó la comida' : 'ZZ muy buena atención' } })
    if (o.status() !== 201) throw new Error(`opinión ${o.status()} ${await o.text()}`)
  }
  const tk = (await (await api.get(`/api/opinion/token?sale=${vendidas[3]}`)).json()) as { path: string }
  opinaPath = tk.path
  // Rituales cumplidos y sugerencias medidas (para Mi turno y los reportes).
  sql(`INSERT INTO servicio_checks (business_id, cuenta_id, cuenta_etiqueta, ritual_id, ritual_texto, momento, estado, user_id, created_at, updated_at)
       SELECT ${t.businessId}, ${vendidas[0]}, 'ZZ Mesa 1', id, texto, momento, 'hecho', ${meseroId}, NOW(3) - INTERVAL 1 DAY, NOW(3) FROM servicio_rituales WHERE business_id=${t.businessId} AND momento IN ('abrir','marchar')`)
  // Una cuenta vieja (>3 h) con productos: aviso "cuentas viejas".
  expect((await api.post('/api/pos/drafts', { data: { label: 'ZZ Mesa olvidada', items: [{ product_id: menu.coca, quantity: 1 }] } })).status()).toBe(201)
  sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 4 HOUR WHERE business_id=${t.businessId} AND status='draft' AND draft_label='ZZ Mesa olvidada'`)
  await pub.dispose()
  await api.dispose()
  mkdirSync(DIR, { recursive: true })
})

test.afterAll(async () => {
  writeFileSync(path.join(DIR, 'capturas-log.json'), JSON.stringify(log, null, 2))
  if (!t) return
  assertCajaTenant(t.businessId)
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  sql(`DELETE FROM customer_feedback WHERE business_id=${t.businessId}`)
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`)
  sql(`UPDATE businesses SET settings='{}' WHERE id=${t.businessId}`)
})

test('capturas — configuración, reportes, escritorio y opinión (admin)', async ({ browser }) => {
  settings(true)
  for (const [nombre, ruta, listo] of [
    ['config-servicio', '/configuracion?tab=servicio', '[data-ajuste="asistente"]'],
    ['config-opinion', '/configuracion?tab=opinion', 'main'],
    ['escritorio-avisos', '/escritorio', '[data-testid^="aviso"], [class*="aviso"]'],
    ['reportes-equipo', '/reportes/equipo', 'main'],
    ['reportes-venta-sugerida', '/reportes/venta-sugerida', 'main'],
    ['reportes-opiniones', '/reportes/opiniones', 'main'],
  ] as const) {
    await foto(browser, nombre, 'admin', async page => {
      await page.goto(ruta)
      await expect(page.locator(listo).first()).toBeVisible({ timeout: 30_000 })
      await page.waitForLoadState('networkidle').catch(() => undefined)
    })
  }
  await foto(browser, 'opina-token', 'admin', async page => {
    await page.context().clearCookies()
    await page.goto(opinaPath)
    await expect(page.getByRole('link', { name: /Google/ }).first()).toBeVisible({ timeout: 30_000 })
  })
})

test('capturas — /mesero con tarjeta y /mi-turno (mesera)', async ({ browser }) => {
  settings(true)
  await foto(browser, 'mesero-tarjeta', 'mesero', async (page, vista) => {
    await page.goto('/mesero')
    await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
    const nueva = page.getByTestId('mesero-nueva')
    if (!(await nueva.isVisible())) await page.getByTestId('mesero-boton-cuentas').click()
    await nueva.click()
    await page.getByTestId('nueva-cuenta-etiqueta').fill(`ZZ Mesa ${vista}`)
    await page.getByTestId('nueva-cuenta-crear').click()
    // El aviso de otra mesa pudo recogerse en la píldora (12 s sin tocarlo): la píldora lo vuelve a abrir.
    const pildora = page.getByTestId('antonio-pildora')
    await expect(page.getByTestId('antonio').or(pildora)).toBeVisible({ timeout: 20_000 })
    if (await pildora.isVisible()) await pildora.click()
    await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 20_000 })
  })
  await foto(browser, 'mi-turno', 'mesero', async page => {
    await page.goto('/mi-turno')
    await expect(page.locator('main').first()).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle').catch(() => undefined)
  })
})

test('capturas — Modo Caja, POS clásico con «Combina con…» y Pedidos (admin)', async ({ browser }) => {
  const api = await apiCaja(t)
  const abri = await openOwnCashRegister(api)
  try {
    settings(true)
    await foto(browser, 'modo-caja-tarjeta', 'admin', async (page, vista) => {
      expect((await api.post('/api/pos/drafts', { data: { label: `ZZ Barra ${vista}`, items: [{ product_id: menu.coca, quantity: 1 }] } })).status()).toBe(201)
      await page.goto('/pos')
      await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
      if (!(await page.getByTestId('cuenta-fila').first().isVisible())) await page.getByRole('button', { name: /^Cuentas/ }).first().click()
      await page.getByTestId('cuenta-fila').filter({ hasText: `ZZ Barra ${vista}` }).click()
      await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 20_000 })
    })
    settings(false)
    await foto(browser, 'pos-clasico-combina', 'admin', async page => {
      // Ticket limpio: sin las cuentas del Modo Caja ni la "olvidada" (el POS clásico las abre como pestañas).
      const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
      if (ids.length > 0) {
        sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
        sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
      }
      await page.goto('/pos')
      const box = page.getByPlaceholder('Buscar producto o código...')
      await expect(box).toBeVisible({ timeout: 30_000 })
      await box.fill('Smash')
      await page.getByTestId('product-card').filter({ hasText: 'Smash Burger' }).first().click()
      await box.fill('')
      for (let i = 0; i < 4; i++) {
        await expect(page.getByTestId('antonio')).toBeVisible({ timeout: 10_000 })
        if ((await page.getByTestId('antonio').getAttribute('data-momento')) === 'combina') break
        await page.getByTestId('antonio-ahora-no').click()
        await page.waitForTimeout(500)
      }
      await expect(page.getByTestId('antonio-sugerencia')).toContainText('Papas')
    })
    const numero = `ZZCAPT-${Date.now() % 100000}`
    sql(`INSERT INTO orders (business_id, order_number, status, origin, client_name, client_phone, payment_kind, total_usd, total_bs, rate_used, send_to_kds, created_at, updated_at)
         VALUES (${t.businessId}, '${numero}', 'received', 'catalog', 'ZZ Ana Web', '04145550001', 'bs', 8.00, 320.00, 40.0000, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`)
    const oid = Number(one(`SELECT id FROM orders WHERE order_number='${numero}' AND business_id=${t.businessId}`))
    sql(`INSERT INTO order_items (order_id, product_id, product_name, quantity, price_per_unit_usd, subtotal_usd, course) VALUES (${oid}, ${menu.smash}, 'Smash Burger', 1, 8, 8, 1)`)
    await foto(browser, 'pedidos-tarjeta', 'admin', async page => {
      await page.goto('/pedidos')
      await expect(page.getByTestId('antonio')).toBeVisible({ timeout: 30_000 })
    })
  } finally {
    if (abri) await closeOwnCashRegister(api)
    await api.dispose()
  }
  const fallos = log.filter(l => !l.ok)
  expect.soft(fallos, JSON.stringify(fallos)).toEqual([])
})
