/**
 * Modo Caja — arreglos de primera impresión (rama fix/modo-caja-navegacion):
 *   franja Caja · Pedidos · Cocina en /pos, /pedidos y /kds (F1/F2/F3, Esc vuelve a la caja), barra lateral que recuerda
 *   si está plegada, y cuentas vacías que no envejecen ni ensucian la lista.
 * Corre en el tenant de pruebas "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Nunca toca los negocios 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/pos-modo-caja-navegacion.spec.ts
 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, setModo, type CajaTenant, type Menu } from './helpers/modo-caja'
import { cuentaVisible, edadFila, VACIA_OCULTA_MIN } from '../src/lib/pos-modo-cuentas'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let t: CajaTenant
let menu: Menu
let abriCaja = false
let previo: { addons: string; modules: string } = { addons: '', modules: '' }
const CAPTURAS = path.join(__dirname, '__capturas__')

const one = (q: string): string => sql(q).split('\n')[0] ?? ''
const esc = (v: string): string => (v === 'NULL' ? 'NULL' : `'${v.replace(/'/g, "''")}'`)

test.beforeAll(async () => {
  t = ensureCajaTenant()
  purgeCajaTenant(t.businessId)
  setModo(t.businessId, true)
  // "Cocina" necesita la pantalla de cocina: complemento kds en el plan del tenant de pruebas (se restaura al final).
  previo = {
    addons: one(`SELECT IFNULL(addons,'NULL') FROM businesses WHERE id=${t.businessId}`),
    modules: one(`SELECT IFNULL(modules_enabled,'NULL') FROM businesses WHERE id=${t.businessId}`),
  }
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET addons='kds', modules_enabled='pos,inventory,pedidos,caja,kds' WHERE id=${t.businessId}`)
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  abriCaja = await openOwnCashRegister(api)
  await api.get('/api/pos/cuentas')
  await api.dispose()
})

test.afterAll(async () => {
  if (abriCaja) {
    const api = await apiCaja(t)
    await closeOwnCashRegister(api)
    await api.dispose()
  }
  purgeCajaTenant(t.businessId)
  setModo(t.businessId, false)
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET addons=${esc(previo.addons)}, modules_enabled=${esc(previo.modules)} WHERE id=${t.businessId}`)
})

test.beforeEach(async ({ page }) => { await loginCaja(page, t) })

/* ── helpers ── */

const barra = (page: Page) => page.getByTestId('barra-modos')
const modo = (page: Page, nombre: 'Caja' | 'Pedidos' | 'Cocina') => barra(page).getByRole('navigation', { name: 'Modos' }).locator(':scope > *').filter({ hasText: nombre })
const filas = (page: Page) => page.getByTestId('cuenta-fila')

async function abrirCaja(page: Page): Promise<void> {
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('caja-buscar')).toBeVisible()
}

/** Activo = la pestaña de la ruta actual (aria-current en su contenedor). */
async function esActivo(page: Page, nombre: 'Caja' | 'Pedidos' | 'Cocina'): Promise<void> {
  await expect(barra(page).locator('[aria-current="page"]')).toContainText(nombre, { timeout: 20_000 })
}

/** Quita el foco de cualquier campo para que Esc no lo consuma un input. */
async function soltarFoco(page: Page): Promise<void> {
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
}

async function borrador(api: APIRequestContext, etiqueta: string, items: { product_id: number; quantity: number }[]): Promise<number> {
  const r = await api.post('/api/pos/drafts', { data: { items } })
  if (!r.ok()) throw new Error(`draft: ${r.status()} ${await r.text()}`)
  const body = await r.json() as { draft?: { id: number }; id?: number }
  const id = body.draft?.id ?? body.id
  if (!id) throw new Error(`draft sin id: ${JSON.stringify(body)}`)
  const p = await api.patch(`/api/pos/drafts/${id}`, { data: { items, label: etiqueta } })
  if (!p.ok()) throw new Error(`draft label: ${p.status()} ${await p.text()}`)
  return id
}

/* ── Lógica pura ── */

test('L01 — cuenta vacía: no envejece y a las 24 h deja de listarse', () => {
  expect(edadFila(0, 2 * 24 * 60)).toBe('normal')
  expect(edadFila(1, 70)).toBe('rojo')
  expect(edadFila(2, 35)).toBe('ambar')
  expect(cuentaVisible(0, 10)).toBe(true)
  expect(cuentaVisible(0, VACIA_OCULTA_MIN)).toBe(false)
  expect(cuentaVisible(3, 10_000)).toBe(true)
})

/* ── Franja de modos ── */

test('N01 — la franja acompaña a Pedidos y Cocina; Caja vuelve al POS; F1/F2/F3 y Esc', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirCaja(page)
  await esActivo(page, 'Caja')
  await expect(modo(page, 'Pedidos')).toBeVisible()
  await expect(barra(page)).not.toContainText('Sala')

  // Clic: Caja → Pedidos (la franja sigue) → Caja
  await modo(page, 'Pedidos').click()
  await expect(page).toHaveURL(/\/pedidos$/, { timeout: 30_000 })
  await expect(barra(page)).toBeVisible({ timeout: 20_000 })
  await esActivo(page, 'Pedidos')
  await page.waitForLoadState('networkidle')
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-nav-pedidos-1440.png') })
  await modo(page, 'Caja').click()
  await expect(page).toHaveURL(/\/pos$/, { timeout: 30_000 })
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })

  // Teclado: F2 → Pedidos, F3 → Cocina, Esc → Caja, F2 → Pedidos, F1 → Caja
  await soltarFoco(page)
  await page.keyboard.press('F2')
  await expect(page).toHaveURL(/\/pedidos$/, { timeout: 30_000 })
  await esActivo(page, 'Pedidos')
  await page.keyboard.press('F3')
  await expect(page).toHaveURL(/\/kds$/, { timeout: 30_000 })
  await expect(barra(page)).toBeVisible({ timeout: 20_000 })
  await esActivo(page, 'Cocina')
  await soltarFoco(page)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/pos$/, { timeout: 30_000 })
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
  await soltarFoco(page)
  await page.keyboard.press('F2')
  await expect(page).toHaveURL(/\/pedidos$/, { timeout: 30_000 })
  await soltarFoco(page)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/pos$/, { timeout: 30_000 })
  await expect(barra(page)).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('F2')
  await expect(page).toHaveURL(/\/pedidos$/, { timeout: 30_000 })
  await expect(barra(page)).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('F1')
  await expect(page).toHaveURL(/\/pos$/, { timeout: 30_000 })
})

test('N02 — teléfono: la franja cabe en una fila en Caja y en Pedidos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await abrirCaja(page)
  for (const ruta of ['/pos', '/pedidos']) {
    if (ruta !== '/pos') await page.goto(ruta)
    await expect(barra(page)).toBeVisible({ timeout: 30_000 })
    const caja = await barra(page).boundingBox()
    expect(caja).not.toBeNull()
    // Una fila: la franja mide su alto fijo y nada se sale por la derecha.
    expect(caja!.height).toBeLessThanOrEqual(60)
    const desborda = await barra(page).evaluate(el => el.scrollWidth > el.clientWidth + 1)
    expect(desborda).toBe(false)
    for (const n of ['Caja', 'Pedidos', 'Cocina'] as const) await expect(modo(page, n)).toBeVisible()
    await page.screenshot({ path: path.join(CAPTURAS, `modo-caja-nav-${ruta.slice(1)}-390.png`) })
  }
})

test('N03 — sin el modo activo, Pedidos y Cocina se ven como antes (sin franja)', async ({ page }) => {
  setModo(t.businessId, false)
  try {
    await page.goto('/pedidos')
    await expect(page.locator('#main-content')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle')
    await expect(barra(page)).toHaveCount(0)
    await page.goto('/kds')
    await expect(page.locator('#main-content')).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle')
    await expect(barra(page)).toHaveCount(0)
    // Esc fuera del modo no navega
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/kds$/)
  } finally {
    setModo(t.businessId, true)
  }
})

/* ── Barra lateral ── */

test('S01 — barra lateral: abre plegada en la caja < 1600 px; la elección persiste al navegar y al recargar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/escritorio')
  await page.evaluate(() => { try { localStorage.removeItem('activopos:sidebar:collapsed') } catch { /* */ } })
  const toggle = page.getByRole('button', { name: /barra lateral/ })

  await abrirCaja(page)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 20_000 }) // sin elección: plegada en la caja
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-nav-pos-1440.png') })

  await toggle.click() // el usuario la abre
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await modo(page, 'Pedidos').click()
  await expect(page).toHaveURL(/\/pedidos$/, { timeout: 30_000 })
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
  await expect(toggle).toHaveAttribute('aria-expanded', 'true') // su elección gana a la regla automática

  await toggle.click() // la pliega
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await page.goto('/escritorio')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 20_000 })
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 20_000 })
  // Plegada: iconos con tooltip y 44 px de alto
  const item = page.getByRole('navigation', { name: 'Menú principal' }).getByRole('link').first()
  await expect(item).toHaveAttribute('title', /.+/)
  expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44)

  await page.evaluate(() => { try { localStorage.removeItem('activopos:sidebar:collapsed') } catch { /* */ } })
})

/* ── Cuentas vacías ── */

test('V01 — vacía de 2 días no aparece; vacía nueva sin alerta; con platos de 70 min en rojo; el contador cuenta las visibles', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const api = await apiCaja(t)
  const vieja = await borrador(api, 'ZZ Vacia Vieja', [])
  const nueva = await borrador(api, 'ZZ Vacia Nueva', [])
  const llena = await borrador(api, 'ZZ Platos 70', [{ product_id: menu.smash, quantity: 1 }])
  await api.dispose()
  sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 2 DAY WHERE business_id=${t.businessId} AND id=${vieja}`)
  sql(`UPDATE sales SET created_at = NOW(3) - INTERVAL 70 MINUTE WHERE business_id=${t.businessId} AND id=${llena}`)
  expect(nueva).toBeGreaterThan(0)

  await abrirCaja(page)
  await expect(filas(page).filter({ hasText: 'ZZ Platos 70' })).toHaveCount(1, { timeout: 20_000 })
  await expect(filas(page).filter({ hasText: 'ZZ Vacia Vieja' })).toHaveCount(0)
  // la vieja NO se borró: sigue en la base como borrador
  expect(one(`SELECT status FROM sales WHERE id=${vieja} AND business_id=${t.businessId}`)).toBe('draft')

  const vaciaNueva = filas(page).filter({ hasText: 'ZZ Vacia Nueva' })
  await expect(vaciaNueva).toHaveCount(1)
  await expect(vaciaNueva).toHaveAttribute('data-edad', 'normal')
  await expect(vaciaNueva).not.toContainText('Sin cobrar')

  const roja = filas(page).filter({ hasText: 'ZZ Platos 70' })
  await expect(roja).toHaveAttribute('data-edad', 'rojo')
  await expect(roja).toContainText('Sin cobrar hace más de 1 h')

  const visibles = await filas(page).count()
  await expect(page.getByRole('group', { name: 'Filtrar cuentas' }).getByRole('button', { name: /Abiertas/ })).toContainText(String(visibles))
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-nav-vacias-1440.png') })
})

/* ── Configuración ── */

test('K01 — el interruptor vive en su propia sección "Punto de venta"; el límite se deshabilita con el modo activo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/configuracion?tab=general')
  const sec = page.getByTestId('config-punto-venta')
  await expect(sec).toBeVisible({ timeout: 30_000 })
  await expect(sec.getByRole('heading', { name: 'Punto de venta' })).toBeVisible()
  await expect(sec.getByRole('button', { name: 'Modo Caja restaurante: cuentas en lista' })).toHaveAttribute('aria-pressed', 'true')
  await expect(sec.getByLabel('Máximo de tickets abiertos simultáneos')).toBeDisabled()
  await expect(sec.getByRole('button', { name: 'Guardar límite' })).toBeDisabled()
  await sec.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-config-1440.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/configuracion?tab=general')
  // Teléfono: Configuración abre en la lista de secciones; se entra a General.
  if (!(await sec.isVisible())) await page.getByRole('button', { name: 'General' }).or(page.getByRole('link', { name: 'General' })).first().click()
  await expect(sec).toBeVisible({ timeout: 30_000 })
  await sec.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-config-390.png') })
})
