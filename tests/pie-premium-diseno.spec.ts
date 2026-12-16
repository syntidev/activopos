import { test, expect, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { zzbId } from './helpers/own-business-carta'

/**
 * Corrección visual del pie premium: crédito completo que no se cruza con el aviso de cookies, enlaces sin el azul por defecto,
 * una sola entrada "Deportes", columna del evento con su nombre y contacto legible.
 * Requiere servidor + base temporal (TEST_DB=..._tmp): siembra el negocio 217 (zzb-pruebas, premium) con contacto, evento 200K y deportes.
 * La base es descartable, por eso los datos de prueba no se revierten.
 */
const BASE = process.env.E2E_BASE_URL ?? ''
const HOME = '/catalogo-premium/zzb-pruebas'
const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
const AZULES_POR_DEFECTO = ['rgb(37, 99, 235)', 'rgb(0, 0, 238)']

interface Rect { top: number; bottom: number; left: number; right: number }
// El título de la columna del evento sale del Evento activo; el nombre de la config del kit (otro valor) NO debe aparecer.
const NOMBRE_EVENTO = 'ZZB Gran Fondo de Prueba'
const SLUG_EVENTO = 'zzb-pie-prueba'
const DIRECCION = 'Av. Francisco de Miranda, C.C. Lido, Local 12'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

test.beforeAll(() => {
  if (!BASE || !process.env.TEST_DB?.endsWith('_tmp')) throw new Error('pie-premium-diseno.spec: requiere E2E_BASE_URL y TEST_DB=..._tmp')
  sql(`UPDATE businesses SET catalog_template='premium', legal_name='ZZB Pruebas C.A.', rif='J-12345678-9', evento_enabled=1,
       address='${DIRECCION}',
       phone='04143954211', whatsapp='584143954211', catalog_hours='Lunes a viernes: 8:00 am a 6:00 pm\\nSábados: 9:00 am a 2:00 pm',
       kit200k_config='{"nombre_evento":"Kit viejo 200K","fecha_texto":"","badge_hero":"","seo_title":"","seo_description":"","activo":true,"mostrar_en_header":true}'
       WHERE id=${BIZ}`)
  sql(`DELETE FROM eventos WHERE business_id=${BIZ} AND slug='${SLUG_EVENTO}'`)
  sql(`INSERT INTO eventos (business_id, slug, nombre, edicion, fecha_evento, activo, updated_at)
       VALUES (${BIZ}, '${SLUG_EVENTO}', '${NOMBRE_EVENTO}', 99, '2027-01-01', 1, NOW(3))`)
  sql(`UPDATE products SET description='Prueba\\nDeportes: Running, Ciclismo, Natación, Triatlón, Outdoor, Día a día, Náutica'
       WHERE business_id=${BIZ} AND active=1 AND id IN (SELECT id FROM (SELECT id FROM products WHERE business_id=${BIZ} AND active=1 ORDER BY id LIMIT 5) t)`)
})

test.afterAll(() => { sql(`DELETE FROM eventos WHERE business_id=${BIZ} AND slug='${SLUG_EVENTO}'`) })

/** Abre la tienda con el aviso de cookies visible y baja hasta el final (la rueda: el scroll vive en el contenedor de la página). */
async function irAlPie(page: Page, ancho: number, alto: number): Promise<void> {
  await page.setViewportSize({ width: ancho, height: alto })
  await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
  await expect(page.getByTestId('cookie-notice')).toBeVisible()
  await page.waitForTimeout(1500)
  await page.mouse.move(ancho / 2, alto / 2)
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 3000); await page.waitForTimeout(200) }
  await page.waitForTimeout(300)
}

const rect = (page: Page, testId: string): Promise<Rect> =>
  page.getByTestId(testId).evaluate(el => { const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right } })

for (const [ancho, alto] of [[390, 844], [768, 1024], [1280, 900]] as const) {
  test(`${ancho}: el crédito se ve completo y no se cruza con el aviso de cookies`, async ({ page }) => {
    await irAlPie(page, ancho, alto)
    const credito = page.getByTestId('platform-credit')
    await expect(credito).toBeVisible()
    const c = await rect(page, 'platform-credit')
    const k = await rect(page, 'cookie-notice')
    expect(c.left, 'crédito dentro de la pantalla (izquierda)').toBeGreaterThanOrEqual(0)
    expect(c.right, 'crédito dentro de la pantalla (derecha)').toBeLessThanOrEqual(ancho)
    expect(c.bottom, 'crédito dentro de la pantalla (abajo)').toBeLessThanOrEqual(alto)
    const seCruzan = c.left < k.right && c.right > k.left && c.top < k.bottom && c.bottom > k.top
    expect(seCruzan, `crédito ${JSON.stringify(c)} vs aviso ${JSON.stringify(k)}`).toBe(false)
    // El texto no queda recortado por un contenedor.
    const recortado = await credito.evaluate(el => el.scrollWidth > el.clientWidth + 1)
    expect(recortado).toBe(false)
  })
}

test('1280: el aviso de cookies no pasa de 420 px de ancho', async ({ page }) => {
  await irAlPie(page, 1280, 900)
  const k = await rect(page, 'cookie-notice')
  expect(k.right - k.left).toBeLessThanOrEqual(420)
})

test('1280: ningún enlace del pie usa el azul por defecto y los títulos van atenuados en mayúsculas', async ({ page }) => {
  await irAlPie(page, 1280, 900)
  const colores = await page.locator('footer a, footer button').evaluateAll(els =>
    els.filter(e => (e as HTMLElement).offsetParent !== null).map(e => ({ texto: (e.textContent ?? '').trim(), color: getComputedStyle(e).color })))
  expect(colores.length).toBeGreaterThan(5)
  for (const c of colores) expect(AZULES_POR_DEFECTO, `"${c.texto}" usa el azul por defecto`).not.toContain(c.color)
  const titulo = page.locator('footer button[aria-expanded] span').first()
  expect(await titulo.evaluate(el => getComputedStyle(el).textTransform)).toBe('uppercase')
  expect(await titulo.evaluate(el => getComputedStyle(el).fontSize)).toBe('12px')
  expect(await page.locator('footer a', { hasText: 'Términos' }).evaluate(el => getComputedStyle(el).fontSize)).toBe('14px')
})

test('1280: Deportes es una sola entrada y la columna del evento lleva el nombre del Evento activo + "Reserva tu kit"', async ({ page }) => {
  await irAlPie(page, 1280, 900)
  const pie = page.locator('footer')
  await expect(pie.getByRole('link', { name: 'Deportes', exact: true })).toHaveCount(1)
  await expect(pie.locator('a[href*="deporte="]')).toHaveCount(0)
  await expect(pie.getByRole('button', { name: NOMBRE_EVENTO })).toBeAttached()
  // No queda escrito fijo ni sale del nombre de la config del kit.
  await expect(pie).not.toContainText('Gran Fondo 200K')
  await expect(pie).not.toContainText('Kit viejo 200K')
  await expect(pie.getByRole('link', { name: 'Reserva tu kit' })).toBeVisible()
  await expect(pie.getByRole('button', { name: 'Visítanos' })).toBeAttached()
})

test('1280: WhatsApp con formato legible, dirección en 2 líneas máximo y horario con un tramo por línea', async ({ page }) => {
  await irAlPie(page, 1280, 900)
  const pie = page.locator('footer')
  await expect(pie.getByRole('link', { name: /WhatsApp/ })).toHaveText('+58 414-395-4211')
  const dir = pie.locator(`[title="${DIRECCION}"]`)
  const lineas = await dir.evaluate(el => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
  expect(lineas).toBeLessThanOrEqual(2)
  // Completa, sin "…": el texto no queda recortado por el límite de 2 líneas.
  expect(await dir.evaluate(el => el.scrollHeight > el.clientHeight + 1), 'la dirección se corta con "…"').toBe(false)
  await expect(dir).toHaveText(DIRECCION)
  await expect(pie.getByText('Lunes a viernes:', { exact: false })).toBeVisible()
  await expect(pie.getByText('Sábados:', { exact: false })).toBeVisible()
})

test('1280: "Visítanos" mide 1.25fr y las columnas van separadas por 40 px', async ({ page }) => {
  await irAlPie(page, 1280, 900)
  const cols = await page.locator('[data-testid="footer-cols"] > div').evaluateAll(els =>
    els.map(e => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, w: b.width, titulo: (e.querySelector('button span')?.textContent ?? '').trim() } }))
  const visitanos = cols.find(c => c.titulo === 'Visítanos')
  const ayuda = cols.find(c => c.titulo === 'Ayuda y legal')
  expect(visitanos && ayuda, JSON.stringify(cols)).toBeTruthy()
  expect(visitanos!.w / ayuda!.w, 'proporción Visítanos / columna de 1fr').toBeGreaterThan(1.2)
  expect(visitanos!.w / ayuda!.w).toBeLessThan(1.3)
  for (let i = 1; i < cols.length; i++) expect(Math.round(cols[i].left - cols[i - 1].right), `separación entre columnas ${i}`).toBe(40)
})

test('1280: las columnas del pie quedan alineadas arriba', async ({ page }) => {
  await irAlPie(page, 1280, 900)
  const tops = await page.locator('[data-testid="footer-cols"] > div').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)))
  expect(tops.length).toBeGreaterThanOrEqual(3)
  expect(new Set(tops).size, `tops: ${JSON.stringify(tops)}`).toBe(1)
})
