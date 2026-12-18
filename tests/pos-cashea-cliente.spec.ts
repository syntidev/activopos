import { test, expect, type APIRequestContext } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, BUSINESS_ID, apiAs, cleanupTestProducts, login } from './p0-helpers'

/**
 * POS: el cliente elegido viaja en la sincronización del borrador (PATCH /api/pos/drafts/{id}) y, al cobrar con
 * Cashea aprobado por el borrador, la venta conserva su client_id. Negocio de pruebas 267 (p0-helpers), servidor local.
 */
const FIN_NAME = 'ZZ CasheaCli Pago'
const CLIENT = `ZZ CasheaCli Cliente ${Date.now() % 100000}`
let api: APIRequestContext
let productId = 0
let clientId = 0
let abriCaja = false

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ timeout: 180_000 })

function cleanup(): void {
  const prods = sql(`SELECT id FROM products WHERE business_id=${BUSINESS_ID} AND name LIKE 'ZZ CasheaCli%'`).split('\n').filter(Boolean)
  if (prods.length > 0) {
    const sales = sql(`SELECT DISTINCT sale_id FROM sale_items WHERE product_id IN (${prods.join(',')})`).split('\n').filter(Boolean)
    if (sales.length > 0) {
      const sl = sales.join(',')
      sql(`DELETE FROM sale_payments WHERE sale_id IN (${sl})`)
      sql(`DELETE FROM sale_items WHERE sale_id IN (${sl})`)
      sql(`DELETE FROM sales WHERE business_id=${BUSINESS_ID} AND id IN (${sl})`)
    }
  }
  sql(`DELETE FROM clients WHERE business_id=${BUSINESS_ID} AND name LIKE 'ZZ CasheaCli%'`)
  sql(`DELETE FROM payment_methods WHERE business_id=${BUSINESS_ID} AND name='${FIN_NAME}'`)
  sql(`DELETE FROM activity_logs WHERE business_id=${BUSINESS_ID} AND action LIKE 'financing_%'`)
  cleanupTestProducts('CasheaCli')
}

test.beforeAll(async () => {
  cleanup()
  api = await apiAs()
  // Con la caja cerrada el POS solo muestra "Caja Cerrada": la prueba abre la suya y la cierra al final.
  if (sql(`SELECT COUNT(*) FROM cash_registers WHERE business_id=${BUSINESS_ID} AND closed_at IS NULL`) === '0') {
    const open = await api.post('/api/cash/open', { data: { opening_amount_usd: 0, opening_amount_bs: 0, close_notes: 'ZZ CasheaCli' } })
    expect(open.status(), await open.text()).toBe(201)
    abriCaja = true
  }
  expect((await api.patch('/api/config/catalog', { data: { financing: { enabled: true, mode: 'cashea' } } })).status()).toBe(200)
  const p = await api.post('/api/products', { data: { name: 'ZZ CasheaCli A', cost_per_unit_usd: 40, price_per_unit_usd: 100, stock_quantity: 20 } })
  expect(p.status(), await p.text()).toBe(201)
  productId = (await p.json()).product.id as number
  const c = await api.post('/api/clients', { data: { name: CLIENT } })
  expect(c.status(), await c.text()).toBeLessThan(300)
  clientId = ((await c.json()) as { client: { id: number } }).client.id
  sql(`INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order) VALUES (${BUSINESS_ID}, '${FIN_NAME}', 'other', 1, 1, 99)`)
})

test.afterAll(async () => {
  await api.patch('/api/config/catalog', { data: { financing: { enabled: false, mode: 'cashea' } } }).catch(() => undefined)
  sql(`UPDATE businesses SET settings = JSON_REMOVE(JSON_REMOVE(IFNULL(settings, JSON_OBJECT()), '$.financing'), '$.catalog_financing_badge') WHERE id = ${BUSINESS_ID}`)
  cleanup()
  if (abriCaja) await api.post('/api/cash/close', { data: { closing_amount_usd: 0, closing_amount_bs: 0, close_notes: 'ZZ CasheaCli' } })
  await api.dispose()
})

test('POS: elegir cliente, pedir y aprobar Cashea por el borrador, cobrar: la venta conserva el client_id', async ({ page }) => {
  const d = await api.post('/api/pos/drafts', { data: { items: [{ product_id: productId, quantity: 1, discount_usd: 0 }] } })
  expect(d.status(), await d.text()).toBeLessThan(300)
  const draftId = ((await d.json()) as { draft: { id: number } }).draft.id

  await login(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/pos?draft=${draftId}`)
  await page.getByRole('button', { name: 'Seleccionar cliente' }).click()
  await page.getByLabel('Buscar cliente').fill(CLIENT)
  await page.getByText(CLIENT, { exact: true }).first().click()
  await expect(page.getByRole('button', { name: 'Seleccionar cliente' })).toContainText(CLIENT)

  // Pedir Cashea guarda el borrador con el cliente elegido.
  const panel = page.getByTestId('financing-panel')
  await panel.getByRole('button', { name: 'Pedir Cashea' }).click()
  await panel.getByRole('button', { name: 'Confirmar' }).click()
  await expect(panel.getByTestId('financing-badge')).toHaveAttribute('data-status', 'requested', { timeout: 30_000 })
  expect(sql(`SELECT IFNULL(client_id,'null') FROM sales WHERE id=${draftId}`)).toBe(String(clientId))

  await panel.getByRole('button', { name: 'Aprobar' }).click()
  await panel.getByRole('button', { name: 'Confirmar' }).click()
  await expect(panel.getByTestId('financing-badge')).toHaveAttribute('data-status', 'approved')

  await page.getByRole('button', { name: 'Procesar Pago' }).click()
  await page.getByRole('button', { name: FIN_NAME }).first().click()
  await page.locator('#cobro-cedula').fill('V-12345678')
  await page.getByRole('button', { name: 'Confirmar Venta' }).click()
  await expect.poll(() => sql(`SELECT CONCAT(status,'|',IFNULL(client_id,'null'),'|',IFNULL(financing_status,'null')) FROM sales WHERE id=${draftId}`), { timeout: 30_000 })
    .toBe(`paid|${clientId}|approved`)
})
