import path from 'path'
import { expect, test, type Page } from '@playwright/test'
import { BASE, CAPTURAS as CAPTURAS_RESTAURANTE, ensureBusiness, ensureUser, login } from './helpers/restaurante-kds'

/**
 * Restaurante R1 — plano, áreas y mesas.
 * Corre contra activopos_kds o la base temporal activopos_rest_tmp (lo verifica el helper) y crea sus propios negocios ZZ.
 * Servidor: E2E_BASE_URL (por defecto http://localhost:3000). La configuración del salón vive en Configuración › Restaurante (pestaña).
 */

const CAPTURAS = path.join(CAPTURAS_RESTAURANTE, 'r1')
/** Configuración › Restaurante › Salón (la ruta vieja /configuracion/restaurante solo redirige aquí). */
const CONFIG_RESTAURANTE = '/configuracion?tab=restaurante'

interface TableRow { id: number; label: string; pos_x: number; pos_y: number; area_name: string }
async function listTables(page: Page, q?: string): Promise<TableRow[]> {
  const res = await page.request.get(`${BASE}/api/restaurante/mesas${q ? `?q=${encodeURIComponent(q)}` : ''}`)
  expect(res.status()).toBe(200)
  return ((await res.json()) as { tables: TableRow[] }).tables
}

async function noHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
}

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

let A = 0, B = 0, C = 0
let adminA = 0, cashierA = 0, adminB = 0, adminC = 0

test.beforeAll(() => {
  A = ensureBusiness('zzkds-a', true)
  B = ensureBusiness('zzkds-b', true)
  C = ensureBusiness('zzkds-c', false)
  adminA = ensureUser(A, 'admin', 'Plano Admin')
  cashierA = ensureUser(A, 'cashier', 'Plano Caja')
  adminB = ensureUser(B, 'admin', 'Plano Admin')
  adminC = ensureUser(C, 'admin', 'Plano Admin')
})

test('1 · sin flag: la página, el link y la API no existen', async ({ page, context }) => {
  await login(context, C, 'admin', adminC)
  expect((await page.request.get(`${BASE}/restaurante/mesas`)).status()).toBe(404)
  expect((await page.request.get(`${BASE}/configuracion/restaurante`)).status()).toBe(404)

  await page.goto('/escritorio')
  await expect(page.getByRole('link', { name: 'Plano' })).toHaveCount(0)

  expect((await page.request.get(`${BASE}/api/restaurante/mesas`)).status()).toBe(404)
  expect((await page.request.post(`${BASE}/api/restaurante/areas`, { data: { name: 'X' } })).status()).toBe(404)
})

test('2 · con flag: crear área y 3 mesas, arrastrar una y conservar la posición al recargar', async ({ page, context }) => {
  await login(context, A, 'admin', adminA)

  await page.goto(CONFIG_RESTAURANTE)
  await page.getByLabel('Nueva área').fill('Salón')
  await page.getByRole('button', { name: 'Crear área' }).click()
  await expect(page.getByText('Salón').first()).toBeVisible()

  await page.getByLabel('Del número').fill('1')
  await page.getByLabel('Al número').fill('3')
  await page.getByRole('button', { name: 'Crear 3 mesas' }).click()
  await expect.poll(async () => (await listTables(page)).length).toBe(3)

  const before = (await listTables(page)).find(t => t.label === '1')!

  await page.goto('/restaurante/mesas')
  await expect(page.getByRole('link', { name: 'Plano' }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Editar plano' }).click()

  const svg = page.getByRole('group', { name: /Editor del plano/ })
  const box = (await svg.boundingBox())!
  const cols = Number((await svg.getAttribute('viewBox'))!.split(' ')[2])
  const cell = box.width / cols
  const mesa1 = page.getByRole('button', { name: /^Mesa 1,/ })
  const m = (await mesa1.boundingBox())!
  const from = { x: m.x + m.width / 2, y: m.y + m.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + cell * 2, from.y + cell * 3, { steps: 8 })
  await page.mouse.up()

  await page.getByRole('button', { name: 'Guardar plano' }).click()
  await expect(page.getByRole('button', { name: 'Editar plano' })).toBeVisible()

  await page.reload()
  const after = (await listTables(page)).find(t => t.label === '1')!
  expect(after.pos_x).toBe(before.pos_x + 2)
  expect(after.pos_y).toBe(before.pos_y + 3)
})

test('3 · la búsqueda "salon 2" filtra la mesa 2 del área Salón', async ({ page, context }) => {
  await login(context, A, 'admin', adminA)
  const found = await listTables(page, 'salon 2')
  expect(found.map(t => t.label)).toEqual(['2'])
  expect(found[0].area_name).toBe('Salón')

  await page.goto('/restaurante/mesas')
  await page.getByLabel('Buscar mesa').fill('salon 2')
  await expect(page.getByRole('button', { name: /^Mesa 2,/ })).toHaveCSS('opacity', '1')
  await expect(page.getByRole('button', { name: /^Mesa 1,/ })).not.toHaveCSS('opacity', '1')

  const bad = await page.request.get(`${BASE}/api/restaurante/mesas?q=${encodeURIComponent('x'.repeat(61))}`)
  expect(bad.status()).toBe(400)
})

test('4 · el cajero no crea mesas (403) y el negocio B no ve las del A', async ({ page, context }) => {
  await login(context, A, 'cashier', cashierA)
  const area = (await (await page.request.get(`${BASE}/api/restaurante/areas`)).json() as { areas: { id: number }[] }).areas[0]
  const tableId = (await listTables(page))[0].id
  expect((await page.request.post(`${BASE}/api/restaurante/mesas`, { data: { area_id: area.id, label: '99' } })).status()).toBe(403)
  expect((await page.request.post(`${BASE}/api/restaurante/areas`, { data: { name: 'Nueva' } })).status()).toBe(403)
  expect((await page.request.patch(`${BASE}/api/restaurante/mesas/${tableId}`, { data: { pos_x: 9 } })).status()).toBe(403)
  // Las marcas manuales sí las puede hacer.
  expect((await page.request.patch(`${BASE}/api/restaurante/mesas/${tableId}`, { data: { cleaning_pending: true } })).status()).toBe(200)
  await page.request.patch(`${BASE}/api/restaurante/mesas/${tableId}`, { data: { cleaning_pending: false } })
  // Ni la cuenta ni el cajero entran a la configuración (middleware: ADMIN_ONLY).
  await page.goto(CONFIG_RESTAURANTE)
  expect(page.url()).toContain('/pos')

  await login(context, B, 'admin', adminB)
  expect(await listTables(page)).toHaveLength(0)
  expect((await page.request.patch(`${BASE}/api/restaurante/mesas/${tableId}`, { data: { label: 'robada' } })).status()).toBe(404)
  expect((await page.request.delete(`${BASE}/api/restaurante/mesas/${tableId}`)).status()).toBe(404)
  const forged = await page.request.post(`${BASE}/api/restaurante/mesas`, { data: { area_id: area.id, label: '7' } })
  expect(forged.status()).toBe(404) // el área es de otro negocio
})

for (const vp of [{ w: 1280, h: 800 }, { w: 375, h: 812 }]) {
  test(`5 · ${vp.w}px sin desborde horizontal y capturas`, async ({ page, context }) => {
    await login(context, A, 'admin', adminA)
    const tables = await listTables(page)
    await page.request.patch(`${BASE}/api/restaurante/mesas/${tables[1].id}`, { data: { cleaning_pending: true } })
    await page.request.patch(`${BASE}/api/restaurante/mesas/${tables[2].id}`, { data: { reserved_for: 'Rosa', reserved_at: new Date(2026, 10, 24, 20, 30).toISOString() } })
    await page.setViewportSize({ width: vp.w, height: vp.h })

    await page.goto('/restaurante/mesas')
    await expect(page.getByRole('heading', { name: 'Salón' })).toBeVisible()
    expect(await noHorizontalOverflow(page)).toBe(true)
    await page.screenshot({ path: path.join(CAPTURAS, `plano-${vp.w}.png`), fullPage: true })

    if (vp.w >= 760) {
      await page.getByRole('button', { name: 'Editar plano' }).click()
      await page.getByRole('button', { name: /^Mesa 2,/ }).click()
      expect(await noHorizontalOverflow(page)).toBe(true)
      await page.screenshot({ path: path.join(CAPTURAS, `editor-${vp.w}.png`), fullPage: true })
    } else {
      await page.getByRole('button', { name: /^Mesa 3,/ }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCSS('opacity', '1') // termina la animación de entrada
      await page.screenshot({ path: path.join(CAPTURAS, `detalle-${vp.w}.png`) })
      await page.keyboard.press('Escape')
    }

    await page.goto(CONFIG_RESTAURANTE)
    await expect(page.getByRole('heading', { name: 'Salón: áreas, mesas y plano' })).toBeVisible()
    expect(await noHorizontalOverflow(page)).toBe(true)
    await page.screenshot({ path: path.join(CAPTURAS, `config-${vp.w}.png`), fullPage: true })
  })
}
