/**
 * Pestaña "Favoritos" del POS (rama feat/pos-favoritos): ajuste del dueño (Automático / Manual / Mixto), ⭐ desde Productos,
 * el editor y el POS, y la pestaña como PRIMER chip en el POS clásico y en el Modo Caja.
 * Corre en su tenant propio "ZZ Favoritos Pruebas" (tests/helpers/favoritos.ts). Ventas ZZ sembradas por SQL:
 * desayuno a las 9:00 (13 UTC) y almuerzo a las 13:00 (17 UTC) de Caracas, más una venta devuelta total y una parcial
 * devuelta entera (no deben contar como vendidas).
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/pos-favoritos.spec.ts
 */
import { test, expect, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import {
  BASE, apiFav, devolucion, ensureFavTenant, hoyA, loginFav, purgeFavTenant, seedMenuFav, setSettings, venta,
  type FavTenant, type MenuFav,
} from './helpers/favoritos'
import { componerFavoritos, masVendidosSegunHora, minutoDelDiaNegocio, ordenarFijados } from '../src/lib/pos-favoritos'
import type { FavoritosResponse } from '../src/types/pos-favoritos'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let t: FavTenant
let m: MenuFav
let abriCaja = false
const CAPTURAS = path.join(__dirname, '__capturas__')
const NUEVE = hoyA(13)   // 9:00 Caracas
const TRECE = hoyA(17)   // 13:00 Caracas

test.beforeAll(async () => {
  t = ensureFavTenant()
  purgeFavTenant(t.businessId)
  setSettings(t.businessId, {})
  const api = await apiFav(t)
  m = await seedMenuFav(api, t.businessId)
  // Desayuno (9:00) poco volumen; almuerzo (13:00) mucho más: en 30 días gana el almuerzo, en la franja de las 9 el desayuno.
  m.desayuno.forEach((id, i) => venta(t, id, 10 - i, 13, 2))
  m.almuerzo.forEach((id, i) => venta(t, id, 30 - i, 17, 3))
  venta(t, m.devuelto, 100, 13, 1, 'returned')
  const parcial = venta(t, m.parcial, 100, 13, 1, 'partial_return')
  devolucion(t, parcial, m.parcial, 100)
  abriCaja = await openOwnCashRegister(api)
  await api.get('/api/pos/favoritos') // calienta la ruta en el servidor de desarrollo
  await api.dispose()
})

test.afterAll(async () => {
  if (abriCaja) {
    const api = await apiFav(t)
    await closeOwnCashRegister(api)
    await api.dispose()
  }
  if (process.env.KEEP_FAV === '1') return
  purgeFavTenant(t.businessId)
  setSettings(t.businessId, {})
})

async function favoritos(ahora: number, rol: 'admin' | 'cashier' = 'admin'): Promise<FavoritosResponse> {
  const api = await apiFav(t, rol)
  const r = await api.get(`/api/pos/favoritos?ahora=${ahora}`)
  expect(r.status()).toBe(200)
  const body = await r.json() as FavoritosResponse
  await api.dispose()
  return body
}

const fijadosDb = (): number[] => sql(`SELECT id FROM products WHERE business_id=${t.businessId} AND is_favorite=1 ORDER BY id`).split('\n').filter(Boolean).map(Number)

/* ── Lógica pura ── */

test('lib: orden manual, franja con fallback y mixto sin duplicados (máx. 12)', () => {
  expect(ordenarFijados([{ id: 1, name: 'B' }, { id: 2, name: 'A' }, { id: 3, name: 'C' }], [3])).toEqual([3, 2, 1])
  expect(masVendidosSegunHora([1, 2, 3, 4], [9, 1]).map(i => i.motivo)).toEqual(['mas_vendido', 'mas_vendido'])
  const auto = masVendidosSegunHora([1, 2, 3, 4, 5], [6, 1, 7])
  expect(auto.map(i => i.id)).toEqual([1, 2, 3, 4, 5, 6, 7])
  const mixto = componerFavoritos('mixto', [3, 50], masVendidosSegunHora([], Array.from({ length: 20 }, (_, i) => i + 1)))
  expect(mixto).toHaveLength(12)
  expect(mixto.slice(0, 2).map(i => i.motivo)).toEqual(['fijado', 'fijado'])
  expect(new Set(mixto.map(i => i.id)).size).toBe(12)
  expect(minutoDelDiaNegocio(new Date(Date.UTC(2026, 0, 1, 13, 0)), -4)).toBe(9 * 60)
  expect(minutoDelDiaNegocio(new Date(Date.UTC(2026, 0, 1, 2, 30)), -4)).toBe(22 * 60 + 30)
})

/* ── Automático según la hora ── */

test('Automático: a las 9:00 salen los de desayuno, a las 13:00 los de almuerzo; devueltos no cuentan', async () => {
  setSettings(t.businessId, { pos_favoritos_modo: 'automatico' })
  const nueve = await favoritos(NUEVE)
  expect(nueve.modo).toBe('automatico')
  expect(nueve.items.slice(0, 6).map(i => i.id)).toEqual(m.desayuno)
  expect(nueve.items.slice(0, 6).every(i => i.motivo === 'franja')).toBe(true)
  expect(nueve.items).toHaveLength(12)

  const trece = await favoritos(TRECE)
  expect(trece.items.slice(0, 6).map(i => i.id)).toEqual(m.almuerzo)

  for (const body of [nueve, trece]) {
    const ids = body.items.map(i => i.id)
    expect(ids).not.toContain(m.devuelto)
    expect(ids).not.toContain(m.parcial)
    expect(ids).not.toContain(m.oculto)
  }
})

test('Automático: con pocos datos en la franja (< 5) cae a los 30 días completos', async () => {
  // 3:00 Caracas: no hay ventas en esa franja → ranking de 30 días (gana el almuerzo).
  const madrugada = await favoritos(hoyA(7))
  expect(madrugada.items.every(i => i.motivo === 'mas_vendido')).toBe(true)
  expect(madrugada.items.slice(0, 6).map(i => i.id)).toEqual(m.almuerzo)
})

/* ── Permisos ── */

test('Cajero: ve la pestaña pero no puede marcar ⭐ (403)', async () => {
  const api = await apiFav(t, 'cashier')
  const r = await api.patch(`/api/products/${m.desayuno[0]}`, { data: { is_favorite: true } })
  expect(r.status()).toBe(403)
  const cfg = await api.patch('/api/config/business', { data: { pos_favoritos_modo: 'manual' } })
  expect(cfg.status()).toBe(403)
  expect((await api.get('/api/pos/favoritos')).status()).toBe(200)
  await api.dispose()
  expect(fijadosDb()).toEqual([])
})

/* ── Manual: ⭐ desde Productos, orden desde Configuración, ambos POS ── */

async function marcarEnProductos(page: Page, nombre: string): Promise<void> {
  const fila = page.locator('tr').filter({ hasText: nombre })
  const estrella = fila.getByTestId('fila-favorito')
  await expect(estrella).toHaveAttribute('aria-pressed', 'false')
  await estrella.click()
  await expect(estrella).toHaveAttribute('aria-pressed', 'true')
}

test('Manual: marcar 3 ⭐ en Productos, ordenarlos en Configuración y verlos primero en ese orden en ambos POS', async ({ page }) => {
  setSettings(t.businessId, {})
  await loginFav(page, t)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/productos')
  await expect(page.locator('tr').filter({ hasText: 'ZZ Arepa' })).toBeVisible({ timeout: 30_000 })
  const elegidos = [m.almuerzo[1], m.desayuno[4], m.agotado]
  for (const id of elegidos) await marcarEnProductos(page, m.nombres.get(id) ?? '')
  expect(fijadosDb()).toEqual([...elegidos].sort((a, b) => a - b))
  // El oculto marcado por SQL de prueba no debe salir en el POS (inactivo / oculto en POS: no aparece).
  sql(`UPDATE products SET is_favorite=1 WHERE id=${m.oculto} AND business_id=${t.businessId}`)

  // Configuración › General: modo Manual (por defecto es Mixto) y orden del dueño.
  await page.goto('/configuracion')
  const opciones = page.getByTestId('config-favoritos-modo')
  await expect(opciones.getByRole('radio', { name: /Mixto/ })).toBeChecked()
  await opciones.getByText('Manual', { exact: true }).click()
  await expect(opciones.getByRole('radio', { name: /Manual/ })).toBeChecked()
  await expect.poll(() => sql(`SELECT JSON_VALUE(settings, '$.pos_favoritos_modo') FROM businesses WHERE id=${t.businessId}`)).toBe('manual')

  // Lista del dueño: por defecto (sin orden guardado) va por nombre; el oculto se lista (sigue fijado) pero el POS no lo muestra.
  const orden = page.getByTestId('config-favoritos-orden')
  const nombresEnLista = async (): Promise<string[]> => (await orden.locator('li').allInnerTexts()).map(s => s.replace(/^\d+\.\s*/, '').trim())
  await expect.poll(nombresEnLista).toEqual(['ZZ Agotado', 'ZZ Jugo', 'ZZ Oculto', 'ZZ Pasta'])
  // El dueño sube "ZZ Pasta" al primer lugar.
  for (let i = 0; i < 3; i++) {
    const antes = await nombresEnLista()
    await page.getByRole('button', { name: 'Subir ZZ Pasta' }).click()
    await expect.poll(nombresEnLista).not.toEqual(antes)
  }
  await expect.poll(nombresEnLista).toEqual(['ZZ Pasta', 'ZZ Agotado', 'ZZ Jugo', 'ZZ Oculto'])
  const esperado = [m.almuerzo[1], m.agotado, m.desayuno[4]]

  const api = (await favoritos(NUEVE)).items
  expect(api.map(i => i.id)).toEqual(esperado)
  expect(api.every(i => i.motivo === 'fijado')).toBe(true)

  // POS clásico: Favoritos es la primera pestaña, abierta, en ese orden; el agotado se ve atenuado.
  await page.goto('/pos')
  const tab = page.getByTestId('tab-favoritos')
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tablist', { name: 'Filtrar por categoría' }).getByRole('tab').first()).toHaveText(/Favoritos/)
  const cards = page.getByTestId('product-card')
  await expect(cards).toHaveCount(3)
  await expect(cards.nth(0)).toContainText('ZZ Pasta')
  await expect(cards.nth(1)).toContainText('ZZ Agotado')
  await expect(cards.nth(2)).toContainText('ZZ Jugo')
  await expect(cards.nth(1)).toBeDisabled()
  await expect(cards.nth(1).getByText('Agotado', { exact: true })).toBeVisible() // el badge (no el nombre "ZZ Agotado"): mismo texto que el Modo Caja
  await expect(page.getByTestId('product-card').filter({ hasText: 'ZZ Oculto' })).toHaveCount(0)

  // Modo Caja: el chip Favoritos va primero, presionado, mismo orden; el agotado dice "Agotado".
  setSettings(t.businessId, { pos_favoritos_modo: 'manual', pos_favoritos_orden: esperado, pos_modo_cuentas: true })
  await page.goto('/pos')
  await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
  const chip = page.getByTestId('chip-favoritos')
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  const tarjetas = page.getByTestId('caja-producto')
  await expect(tarjetas).toHaveCount(3)
  await expect(tarjetas.nth(0)).toContainText('ZZ Pasta')
  await expect(tarjetas.nth(1)).toContainText('Agotado')
  await expect(tarjetas.nth(1)).toBeDisabled()
  await expect(tarjetas.nth(2)).toContainText('ZZ Jugo')
})

/* ── Mixto ── */

test('Mixto: primero los ⭐ y completa con más vendidos sin duplicados, máximo 12', async () => {
  // Jugo (⭐) también es top de desayuno: no se repite.
  setSettings(t.businessId, { pos_favoritos_modo: 'mixto', pos_favoritos_orden: [m.almuerzo[1], m.agotado, m.desayuno[4]] })
  const body = await favoritos(NUEVE)
  const ids = body.items.map(i => i.id)
  expect(body.modo).toBe('mixto')
  expect(ids.slice(0, 3)).toEqual([m.almuerzo[1], m.agotado, m.desayuno[4]])
  expect(body.items.slice(0, 3).every(i => i.motivo === 'fijado')).toBe(true)
  expect(ids).toHaveLength(12)
  expect(new Set(ids).size).toBe(12)
  // Después de los fijados, la franja de las 9: desayuno sin el Jugo ya fijado.
  expect(ids.slice(3, 8)).toEqual(m.desayuno.filter(id => id !== m.desayuno[4]))
  expect(ids).not.toContain(m.oculto)
})

test('Ausente = Mixto (por defecto)', async () => {
  setSettings(t.businessId, {})
  expect((await favoritos(NUEVE)).modo).toBe('mixto')
})

/* ── Cambiar el modo en Configuración cambia el POS sin reiniciar nada ── */

test('Cambiar el modo en Configuración cambia el POS (navegación del cliente, sin recargar el servidor)', async ({ page }) => {
  setSettings(t.businessId, { pos_favoritos_modo: 'manual', pos_favoritos_orden: [m.almuerzo[1], m.agotado, m.desayuno[4]] })
  await loginFav(page, t)
  await page.clock.setFixedTime(new Date(NUEVE))
  await page.goto('/pos')
  await expect(page.getByTestId('tab-favoritos')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 })
  await expect(page.getByTestId('product-card')).toHaveCount(3)

  await page.goto('/configuracion')
  await page.getByTestId('config-favoritos-modo').getByText('Automático', { exact: true }).click()
  await expect.poll(() => sql(`SELECT JSON_VALUE(settings, '$.pos_favoritos_modo') FROM businesses WHERE id=${t.businessId}`)).toBe('automatico')

  // Navegación del cliente por el menú (sin recarga completa): el aviso de Configuración invalidó el cache de 60 s.
  await page.locator('a[href="/pos"]').first().click()
  await expect(page).toHaveURL(/\/pos$/)
  await expect(page.getByTestId('tab-favoritos')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 })
  const cards = page.getByTestId('product-card')
  await expect(cards).toHaveCount(12)
  await expect(cards.nth(0)).toContainText('ZZ Arepa') // 9:00 (reloj simulado): desayuno primero
})

/* ── Fijar desde el POS (admin) / el cajero no tiene el gesto ── */

test('POS: el admin fija un producto con presión larga (clic derecho); el cajero no tiene el menú', async ({ page }) => {
  setSettings(t.businessId, { pos_favoritos_modo: 'manual', pos_favoritos_orden: [m.almuerzo[1], m.agotado, m.desayuno[4]] })
  await loginFav(page, t)
  await page.goto('/pos')
  await expect(page.getByTestId('tab-favoritos')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('tab', { name: 'Comida' }).click()
  const sopa = page.getByTestId('product-card').filter({ hasText: 'ZZ Sopa' })
  await sopa.click({ button: 'right' })
  await page.getByTestId('fijar-favorito').click()
  await expect.poll(() => sql(`SELECT is_favorite FROM products WHERE id=${m.almuerzo[3]}`)).toBe('1')
  // La pestaña se refresca sola (sin recargar) y el ticket NO recibió el producto por el gesto.
  await page.getByTestId('tab-favoritos').click()
  await expect(page.getByTestId('product-card').filter({ hasText: 'ZZ Sopa' })).toHaveCount(1)

  // Presión larga real (táctil): mantener 700 ms abre el menú → Quitar.
  const box = await page.getByTestId('product-card').filter({ hasText: 'ZZ Sopa' }).boundingBox()
  if (!box) throw new Error('sin caja')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(700)
  await page.mouse.up()
  await expect(page.getByTestId('fijar-favorito')).toHaveText(/Quitar de Favoritos/)
  await page.getByTestId('fijar-favorito').click()
  await expect.poll(() => sql(`SELECT is_favorite FROM products WHERE id=${m.almuerzo[3]}`)).toBe('0')

  // Cajero: el clic derecho no abre nada.
  await loginFav(page, t, 'cashier')
  await page.goto('/pos')
  await expect(page.getByTestId('tab-favoritos')).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('product-card').first().click({ button: 'right' })
  await expect(page.getByTestId('fijar-favorito')).toHaveCount(0)
})

/* ── Editor de producto ── */

test('Editor: la fila "Favorito del POS" guarda is_favorite', async ({ page }) => {
  await loginFav(page, t)
  await page.goto(`/productos/${m.almuerzo[0]}/editar`)
  await page.getByRole('tab', { name: 'Catálogo' }).click({ timeout: 30_000 })
  const fila = page.getByRole('button', { name: 'Favorito del POS' })
  await expect(fila).toHaveAttribute('aria-pressed', 'false', { timeout: 20_000 })
  await fila.click()
  await expect(fila).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Guardar cambios' }).click()
  await expect.poll(() => sql(`SELECT is_favorite FROM products WHERE id=${m.almuerzo[0]}`), { timeout: 15_000 }).toBe('1')
})

/* ── Capturas 1440 / 768 / 390 de ambos POS ── */

for (const [w, h] of [[1440, 900], [768, 1024], [390, 844]] as const) {
  test(`capturas ${w}px: POS clásico y Modo Caja con Favoritos`, async ({ page }) => {
    setSettings(t.businessId, { pos_favoritos_modo: 'mixto', pos_favoritos_orden: [m.almuerzo[1], m.agotado, m.desayuno[4]] })
    await loginFav(page, t)
    // Sin reloj simulado: con la hora fija las animaciones (framer-motion) no avanzan y la captura sale vacía.
    await page.setViewportSize({ width: w, height: h })
    await page.goto('/pos')
    await expect(page.getByTestId('tab-favoritos')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 })
    await expect(page.getByTestId('product-card').first()).toBeVisible()
    const sinDesborde = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(sinDesborde).toBe(true)
    await page.waitForTimeout(800) // entrada animada de las tarjetas (framer-motion)
    await page.screenshot({ path: path.join(CAPTURAS, `favoritos-pos-${w}.png`) })

    setSettings(t.businessId, { pos_favoritos_modo: 'mixto', pos_favoritos_orden: [m.almuerzo[1], m.agotado, m.desayuno[4]], pos_modo_cuentas: true })
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('chip-favoritos')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('caja-producto').first()).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(CAPTURAS, `favoritos-caja-${w}.png`) })
  })
}
