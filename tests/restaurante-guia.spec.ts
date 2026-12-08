import { expect, test, type APIResponse, type Page } from '@playwright/test'
import { BASE, ensureBusiness, ensureUser, login, seedCarta, sql, type CartaSeed } from './helpers/restaurante-kds'

/**
 * Restaurante · Lote 2 — guía "Para empezar a usar el salón" (pasos que se marcan solos con datos reales), avisos que guían,
 * textos sin palabras técnicas y ayuda del módulo (restaurante y cocina).
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

let A = 0
let admin = 0, cashier = 0
let waiter = 0, cook = 0
let carta: CartaSeed
let tableId = 0

type Json = Record<string, unknown>
type Guide = { areas_tables: boolean; stations: boolean; routing: boolean; users: boolean; test_order: boolean }
const call = (page: Page, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, data?: Json): Promise<APIResponse> => page.request.fetch(`${BASE}${url}`, { method, data })
const body = async (r: APIResponse): Promise<Json> => (await r.json()) as Json
const as = (page: Page, role: 'admin' | 'cashier' | 'waiter' | 'kitchen', uid: number): ReturnType<typeof login> => login(page.context(), A, role, uid)
const guide = async (page: Page): Promise<Guide> => (await body(await call(page, 'GET', '/api/restaurante/guia'))).guide as Guide
/** Palabras que el prompt del lote prohíbe en textos visibles. */
const FORBIDDEN = /servidor|endpoint|ruteo|estaci[oó]n por defecto|payload|sincroniz|draft|Estaciones y ruteo/i

test.beforeAll(() => {
  A = ensureBusiness('zzkds-e', true)
  admin = ensureUser(A, 'admin', 'Admin Guia')
  cashier = ensureUser(A, 'cashier', 'Cajera Guia')
  // Mesonero y cocina existen pero apagados: el paso "usuarios" arranca sin hacer.
  waiter = ensureUser(A, 'waiter', 'Maria G')
  cook = ensureUser(A, 'kitchen', 'Cocina G')
  sql(`UPDATE users SET is_active=0 WHERE business_id=${A} AND role IN ('waiter','kitchen')`)
  carta = seedCarta(A)
})

test('la guía es solo del administrador y empieza con los 5 pasos sin hacer', async ({ page }) => {
  await as(page, 'admin', admin)
  expect(await guide(page)).toEqual({ areas_tables: false, stations: false, routing: false, users: false, test_order: false })
  await as(page, 'cashier', cashier)
  expect((await call(page, 'GET', '/api/restaurante/guia')).status()).toBe(403)
  await as(page, 'waiter', waiter)
  expect((await call(page, 'GET', '/api/restaurante/guia')).status()).toBe(403)
})

test('sin áreas: el salón vacío dice qué hacer y la guía aparece con 0 de 5', async ({ page }) => {
  await as(page, 'admin', admin)
  await page.goto('/restaurante/mesas')
  await expect(page.getByText('Todavía no hay mesas')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Crear áreas y mesas' })).toHaveAttribute('href', /sec=salon/)
  await expect(page.getByRole('heading', { name: 'Para empezar a usar el salón' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '0 de 5' })).toBeVisible()
  expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN)
})

test('paso 1: el área sola no basta; con una mesa se marca (1 de 5)', async ({ page }) => {
  await as(page, 'admin', admin)
  const area = ((await body(await call(page, 'POST', '/api/restaurante/areas', { name: 'Salón' }))).area as { id: number }).id
  expect((await guide(page)).areas_tables).toBe(false)
  tableId = ((await body(await call(page, 'POST', '/api/restaurante/mesas', { area_id: area, label: 'G1', capacity: 4 }))).tables as Array<{ id: number }>)[0].id
  expect((await guide(page)).areas_tables).toBe(true)
  await page.goto('/restaurante/mesas')
  await expect(page.getByRole('status').filter({ hasText: '1 de 5' })).toBeVisible()
  // El mesonero no ve la guía.
  sql(`UPDATE users SET is_active=1 WHERE id=${waiter}`)
  await as(page, 'waiter', waiter)
  await page.goto('/restaurante/mesas')
  await expect(page.getByRole('button', { name: /^Mesa G1,/ }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Para empezar a usar el salón' })).toHaveCount(0)
  sql(`UPDATE users SET is_active=0 WHERE id=${waiter}`)
})

test('"Enviar a cocina" sin puntos de preparación avisa y lleva a crearlos; nunca un botón mudo', async ({ page }) => {
  sql(`UPDATE users SET is_active=1 WHERE id=${waiter}`)
  await as(page, 'waiter', waiter)
  const acc = ((await body(await call(page, 'POST', '/api/restaurante/cuentas', { table_id: tableId, guests: 2 }))).account as { id: number }).id
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${acc}/items`, { product_id: carta.pasta, quantity: 1 })).status()).toBe(201)
  await page.goto(`/restaurante/cuenta/${acc}`)
  await expect(page.getByText('Todavía no hay a dónde enviar. Crea un punto de preparación (Cocina, Barra…)')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Enviar a cocina/ })).toBeDisabled()
  await expect(page.getByText('Sin enviar').first()).toBeVisible()
  await as(page, 'admin', admin)
  await page.goto(`/restaurante/cuenta/${acc}`)
  await expect(page.getByRole('link', { name: 'Crear un punto de preparación' })).toHaveAttribute('href', /sec=puntos/)
  expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN)
  sql(`UPDATE users SET is_active=0 WHERE id=${waiter}`)
})

test('pasos 2 y 3: punto de preparación y categoría con "Hay que prepararlo"', async ({ page }) => {
  await as(page, 'admin', admin)
  const cocina = ((await body(await call(page, 'POST', '/api/restaurante/estaciones', { name: 'Cocina', warn_min: 10, critical_min: 20 }))).station as { id: number }).id
  expect(await guide(page)).toMatchObject({ stations: true, routing: false })
  expect((await call(page, 'PUT', '/api/restaurante/ruteo', { category_id: carta.categoryId, station_id: cocina, requires_preparation: true })).status()).toBe(200)
  expect(await guide(page)).toMatchObject({ stations: true, routing: true })
})

test('paso 4: hacen falta mesonero y cocina activos', async ({ page }) => {
  await as(page, 'admin', admin)
  sql(`UPDATE users SET is_active=1 WHERE id=${waiter}`)
  expect((await guide(page)).users).toBe(false) // falta cocina
  sql(`UPDATE users SET is_active=1 WHERE id=${cook}`)
  expect((await guide(page)).users).toBe(true)
})

test('paso 5: el pedido de prueba cuenta cuando algo se envió; con los 5, la guía se esconde y se reabre con "Ver guía"', async ({ page }) => {
  await as(page, 'waiter', waiter)
  // La cuenta del paso anterior sigue abierta con un ítem sin enviar: se envía ahora que ya hay a dónde.
  const open = await body(await call(page, 'GET', '/api/restaurante/cuentas?status=abiertas'))
  const id = (open.cuentas as Array<{ id: number }>)[0].id
  expect((await call(page, 'POST', `/api/restaurante/cuentas/${id}/enviar`, {})).status()).toBe(200)
  await as(page, 'admin', admin)
  expect(await guide(page)).toEqual({ areas_tables: true, stations: true, routing: true, users: true, test_order: true })
  await page.goto('/restaurante/mesas')
  await expect(page.getByRole('heading', { name: 'Para empezar a usar el salón' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Ver guía' }).click()
  await expect(page.getByRole('heading', { name: 'Para empezar a usar el salón' })).toBeVisible()
  await expect(page.getByText('Todo listo. Ya puedes atender mesas.')).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar guía' }).click()
  await expect(page.getByRole('button', { name: 'Ver guía' })).toBeVisible()
})

test('Configurar: Puntos de preparación y sus textos en lenguaje llano', async ({ page }) => {
  await as(page, 'admin', admin)
  await page.goto('/configuracion?tab=restaurante&sec=categorias')
  await expect(page.getByRole('heading', { name: 'Puntos de preparación', exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { name: '¿A dónde va cada categoría?' })).toBeVisible()
  await expect(page.getByText('Hay que prepararlo').first()).toBeVisible()
  expect(await page.locator('body').innerText()).not.toMatch(FORBIDDEN)
  await page.goto('/configuracion?tab=restaurante&sec=modificadores')
  await expect(page.getByText('Todavía no tienes modificadores')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Crear el primero' })).toBeVisible()
})

test('Cocina sin puntos de preparación: dice qué hacer con su botón', async ({ page }) => {
  sql(`UPDATE prep_stations SET active=0 WHERE business_id=${A}`)
  await as(page, 'admin', admin)
  await page.goto('/kds')
  await expect(page.getByText('Todavía no hay puntos de preparación')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('link', { name: 'Crear un punto de preparación' })).toHaveAttribute('href', /sec=puntos/)
  sql(`UPDATE prep_stations SET active=1 WHERE business_id=${A}`)
})

test('ayuda: el botón flotante abre la guía del módulo y la de cocina; las dos están en la grilla de Ayuda', async ({ page }) => {
  await as(page, 'admin', admin)
  await page.goto('/restaurante/mesas')
  await page.getByRole('button', { name: 'Abrir ayuda' }).click()
  const dlg = page.getByRole('dialog')
  for (const t of ['Abrir una mesa', 'Tomar el pedido', 'Enviar a cocina', 'Saber que un plato está listo', 'Cobrar', 'Dividir la cuenta', 'Cancelar una mesa', 'Juntar y cambiar mesa', 'Preparar la cocina', 'Crear mesoneros']) {
    await expect(dlg.getByText(t, { exact: true }).first()).toBeVisible()
  }
  await page.goto('/kds')
  await page.getByRole('button', { name: 'Abrir ayuda' }).click()
  await expect(page.getByRole('dialog').getByText('Qué significa cada color')).toBeVisible()
  await page.goto('/ayuda')
  await page.getByText('Salón y mesas', { exact: true }).first().click()
  await expect(page.getByRole('dialog').getByText('Abrir una mesa', { exact: true }).first()).toBeVisible()
})
