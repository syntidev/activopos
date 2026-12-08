import { expect, test, type APIResponse, type Page } from '@playwright/test'
import { BASE, ensureBusiness, ensureUser, login, seedCarta, sql, type CartaSeed } from './helpers/restaurante-kds'

/**
 * Restaurante · guardia de /restaurante/mesas con datos parecidos a un local real (3 áreas, 19 mesas con taburetes, una mesa ancha,
 * mesas rotadas, puertas y barra, cuentas abiertas con platos listos, una por cobrar, una solo con borradores y una VACÍA Y ANTIGUA).
 * Falla si la pantalla se cuelga (hilo principal sin responder), si recalcula el diseño sin parar estando quieta o si repite
 * peticiones sin control (sondeos, la guía, las hojas de estilo). Es la red de seguridad contra un ciclo de render.
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

let A = 0
let admin = 0, waiter = 0
let carta: CartaSeed

type Json = Record<string, unknown>
const call = (page: Page, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, data?: Json): Promise<APIResponse> => page.request.fetch(`${BASE}${url}`, { method, data })
const body = async (r: APIResponse): Promise<Json> => (await r.json()) as Json
const as = (page: Page, role: 'admin' | 'waiter', uid: number): ReturnType<typeof login> => login(page.context(), A, role, uid)

const OBSERVE_MS = 12_000
const HANG_MS = 6_000
/** En 12 s: sondeo de mesas cada 5 s (≤ 4) y refresco de la guía cada 10 s (≤ 3, con la carga inicial). */
const MAX_MESAS_POLLS = 4
const MAX_GUIA_FETCHES = 3
/** Recálculos de diseño con la pantalla quieta: el sondeo y los relojes cambian pocos nodos; cientos serían un ciclo. */
const MAX_IDLE_LAYOUTS = 60

test.beforeAll(() => {
  A = ensureBusiness('zzkds-e', true)
  admin = ensureUser(A, 'admin', 'Admin Salon')
  waiter = ensureUser(A, 'waiter', 'Mesonero Salon')
  carta = seedCarta(A)
})

test('0 · local de prueba: 3 áreas, 19 mesas, cuentas abiertas y una vacía antigua', async ({ page }) => {
  await as(page, 'admin', admin)
  const area = async (name: string): Promise<number> => ((await body(await call(page, 'POST', '/api/restaurante/areas', { name }))).area as { id: number }).id
  const frente = await area('FRENTE'), salon = await area('Salon'), patio = await area('Patio')
  const mesa = async (area_id: number, label: string, extra: Json = {}): Promise<number> =>
    ((await body(await call(page, 'POST', '/api/restaurante/mesas', { area_id, label, capacity: 4, ...extra }))).tables as Array<{ id: number }>)[0].id

  const ids: Record<string, number> = {}
  for (const l of ['1', '2', '3']) ids[`F${l}`] = await mesa(frente, l, { capacity: l === '1' ? 6 : 2, width: 2, height: l === '1' ? 3 : 2 })
  for (const l of ['1', '2', '3', '4', '5', '6', '7']) ids[`S${l}`] = await mesa(salon, l)
  for (const l of ['8', '9', '10']) ids[`T${l}`] = await mesa(salon, l, { shape: 'stool', capacity: 1, width: 1, height: 1 })
  ids.P1 = await mesa(patio, '1', { width: 4, height: 2 })
  for (const l of ['2', '3', '4', '5', '6']) ids[`P${l}`] = await mesa(patio, l)
  expect(Object.keys(ids)).toHaveLength(19)
  await call(page, 'POST', '/api/restaurante/elementos', { area_id: frente, kind: 'door', pos_x: 0, pos_y: 8, width: 3, height: 1 })
  await call(page, 'POST', '/api/restaurante/elementos', { area_id: salon, kind: 'bar', label: 'BARRA', pos_x: 6, pos_y: 11, width: 1, height: 8, rotation: 90 })

  // Cuentas: una vacía y antigua, varias con platos enviados (sin punto de preparación salen "listos"), una por cobrar y una con borradores.
  await as(page, 'waiter', waiter)
  const open = async (id: number): Promise<number> => ((await body(await call(page, 'POST', '/api/restaurante/cuentas', { table_id: id, guests: 2 }))).account as { id: number }).id
  const item = (acc: number, q = 1): Promise<APIResponse> => call(page, 'POST', `/api/restaurante/cuentas/${acc}/items`, { product_id: carta.pasta, quantity: q })
  const vacia = await open(ids.F1)
  sql(`UPDATE orders SET opened_at = UTC_TIMESTAMP(3) - INTERVAL 3 HOUR WHERE id=${vacia}`)
  for (const k of ['F2', 'F3', 'S1', 'S2', 'S3', 'P1', 'P2']) { const a = await open(ids[k]); await item(a, 2); await item(a); await call(page, 'POST', `/api/restaurante/cuentas/${a}/enviar`, {}) }
  const pc = await open(ids.S4); await item(pc); await call(page, 'POST', `/api/restaurante/cuentas/${pc}/enviar`, {}); await call(page, 'POST', `/api/restaurante/cuentas/${pc}/pedir-cuenta`, {})
  const bo = await open(ids.S5); await item(bo)
  await as(page, 'admin', admin)
  await call(page, 'PATCH', `/api/restaurante/mesas/${ids.P3}`, { reserved_for: 'Reserva', reserved_at: new Date(Date.now() + 3_600_000).toISOString() })
  await call(page, 'PATCH', `/api/restaurante/mesas/${ids.P4}`, { cleaning_pending: true })
  const abiertas = Number(sql(`SELECT COUNT(*) FROM orders WHERE business_id=${A} AND origin='table' AND account_status IN ('open','bill_requested')`))
  expect(abiertas).toBeGreaterThanOrEqual(10)
})

for (const vp of [{ w: 375, h: 812 }, { w: 1280, h: 800 }]) {
  test(`el salón no se cuelga ni entra en ciclo a ${vp.w}px (hilo vivo, diseño estable y peticiones acotadas)`, async ({ page }) => {
    await page.setViewportSize({ width: vp.w, height: vp.h })
    await as(page, 'admin', admin)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const hits = { mesas: 0, guia: 0 }
    const css = new Map<string, number>()
    const errors: string[] = []
    page.on('request', r => {
      const u = r.url()
      if (u.includes('/api/restaurante/mesas')) hits.mesas++
      if (u.includes('/api/restaurante/guia')) hits.guia++
      if (u.endsWith('.css')) css.set(u, (css.get(u) ?? 0) + 1)
    })
    page.on('pageerror', e => errors.push(e.message))

    await page.goto('/restaurante/mesas', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('tab', { name: /Salon/ })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('heading', { name: 'Para empezar a usar el salón' })).toBeVisible({ timeout: 20_000 })
    hits.mesas = 0; hits.guia = 0; css.clear()

    const layouts = async (): Promise<number> => ((await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'LayoutCount')?.value ?? 0)
    const before = await layouts()
    // Quieta 12 s: el hilo principal tiene que seguir respondiendo en cada comprobación.
    for (let t = 0; t < OBSERVE_MS; t += 3_000) {
      const alive = await Promise.race([
        page.evaluate(() => new Promise<string>(r => requestAnimationFrame(() => r('vivo')))),
        new Promise<string>(r => setTimeout(() => r('colgado'), HANG_MS)),
      ])
      expect(alive, 'el hilo principal dejó de responder').toBe('vivo')
      await page.waitForTimeout(3_000)
    }
    const idle = (await layouts()) - before

    expect(idle, `recálculos de diseño con la pantalla quieta (${idle})`).toBeLessThanOrEqual(MAX_IDLE_LAYOUTS)
    expect(hits.mesas, 'sondeos de mesas').toBeLessThanOrEqual(MAX_MESAS_POLLS)
    expect(hits.guia, 'refrescos de la guía').toBeLessThanOrEqual(MAX_GUIA_FETCHES)
    expect([...css.entries()].filter(([, n]) => n > 1), 'hojas de estilo pedidas más de una vez').toEqual([])
    expect(errors).toEqual([])

    // Sigue siendo operable: cambiar de área responde.
    await page.getByRole('tab', { name: /Patio/ }).click()
    await expect(page.getByRole('button', { name: /^Mesa 2,/ }).first()).toBeVisible()
  })
}
