import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { ensureOwnBusiness, OWN_SLUG } from './helpers/own-business-carta'

/**
 * Carta C2: opciones por producto (obligatorias/opcionales, precio extra), nota por línea, agotado del día, etiquetas, alérgenos,
 * relacionados y carrito editable. Negocio propio "ZZ B Pruebas" (prefijo ZZB); el seed deja a Carbonara con tres grupos.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

let bid = 0
const q = (query: string): string => sql(query.replace(/@BID/g, String(bid)))
const smashId = (): number => Number(q("SELECT id FROM products WHERE business_id=@BID AND name='Carbonara'"))
const optId = (group: string, name: string): number =>
  Number(q("SELECT o.id FROM product_options o JOIN product_option_groups g ON g.id=o.group_id WHERE g.product_id=" + smashId() + " AND g.name='" + group + "' AND o.name='" + name + "'"))

function limpiar(): void {
  const orders = q("SELECT id FROM orders WHERE business_id=@BID AND client_name LIKE 'ZZB %'").split('\n').filter(Boolean).join(',')
  if (orders) {
    q('DELETE FROM order_items WHERE order_id IN (' + orders + ')')
    q('DELETE FROM orders WHERE id IN (' + orders + ')')
  }
  q("DELETE FROM inventory_entries WHERE business_id=@BID AND notes LIKE 'Reserva pedido catálogo%'")
  q("DELETE FROM clients WHERE business_id=@BID AND name LIKE 'ZZB %'")
  q('UPDATE products SET sold_out_date=NULL WHERE business_id=@BID')
}

test.beforeAll(() => { bid = ensureOwnBusiness(); limpiar() })
test.afterAll(() => { limpiar() })

let seq = 0
const cliente = (): Record<string, string> => { seq += 1; return { customer_phone: '0414555' + String(1000 + seq), customer_cedula: 'V9' + String(100000 + seq), customer_name: 'ZZB Prueba C2', customer_reference: 'Para llevar', payment_method: 'Bs', payment_kind: 'bs', delivery_type: 'pickup' } }
const pedir = (request: APIRequestContext, items: Record<string, unknown>[]) =>
  request.post('/api/catalog/' + OWN_SLUG + '/order', { data: { ...cliente(), items } })
const ultimaLinea = (cols: string): string => q('SELECT ' + cols + ' FROM order_items WHERE order_id=(SELECT id FROM orders WHERE business_id=@BID ORDER BY id DESC LIMIT 1)')

test('POST /order: el precio extra de las opciones lo pone el servidor y la nota queda en la línea', async ({ request }) => {
  const options = [optId('Proteína', 'Pavo'), optId('Papas', 'Air fryer'), optId('Extras', 'Tocineta')]
  const res = await pedir(request, [{ product_id: smashId(), qty: 2, options, note: 'sin cebolla' }])
  expect(res.status()).toBe(201)
  expect(ultimaLinea("CONCAT(price_per_unit_usd,'|',note,'|',JSON_LENGTH(modifiers))")).toBe('14.5000|sin cebolla|3') // 12 base + 1 air fryer + 1.5 tocineta
})

test('POST /order: ignora precios del cliente y exige los grupos obligatorios', async ({ request }) => {
  const sinObligatorias = await pedir(request, [{ product_id: smashId(), qty: 1, options: [optId('Extras', 'Tocineta')] }])
  expect(sinObligatorias.status()).toBe(422)
  const trampa = await pedir(request, [{ product_id: smashId(), qty: 1, options: [optId('Proteína', 'Pavo'), optId('Papas', 'Fritas')], price_usd: 0.01 }])
  expect(trampa.status()).toBe(201)
  expect(ultimaLinea('price_per_unit_usd')).toBe('12.0000')
})

test('POST /order: opción inventada, dos en grupo único o sobre el tope responden 422', async ({ request }) => {
  const base = [optId('Proteína', 'Pavo'), optId('Papas', 'Fritas')]
  const casos = [
    [...base, 999999999],
    [...base, optId('Proteína', 'Cochino')],
    [...base, optId('Extras', 'Tocineta'), optId('Extras', 'Queso extra'), 999999998],
  ]
  for (const options of casos) expect((await pedir(request, [{ product_id: smashId(), qty: 1, options }])).status(), JSON.stringify(options)).toBe(422)
})

test('agotado del día: la ficha lo marca, /order responde 409 y el día siguiente se limpia solo', async ({ page, request }) => {
  const opts = [optId('Proteína', 'Pavo'), optId('Papas', 'Fritas')]
  q('UPDATE products SET sold_out_date=DATE(UTC_TIMESTAMP() - INTERVAL 4 HOUR) WHERE id=' + smashId())
  expect((await pedir(request, [{ product_id: smashId(), qty: 1, options: opts }])).status()).toBe(409)
  await page.goto('/catalogo-carta/' + OWN_SLUG + '/p/' + smashId())
  await expect(page.getByTestId('carta-agotado-hoy')).toBeVisible()
  await expect(page.getByTestId('carta-ficha-agregar')).toBeDisabled()
  q('UPDATE products SET sold_out_date=DATE_SUB(DATE(UTC_TIMESTAMP() - INTERVAL 4 HOUR), INTERVAL 1 DAY) WHERE id=' + smashId())
  await page.reload()
  await expect(page.getByTestId('carta-agotado-hoy')).toHaveCount(0)
  expect((await pedir(request, [{ product_id: smashId(), qty: 1, options: opts }])).status()).toBe(201)
})

const abrirFicha = async (page: Page): Promise<void> => { await page.goto('/catalogo-carta/' + OWN_SLUG + '/p/' + smashId()) }
const opcion = (page: Page, grupo: string, nombre: string) => page.locator('[data-testid="carta-opcion"][data-grupo="' + grupo + '"][data-opcion="' + nombre + '"]')

test('ficha: opciones en botones grandes, obligatorias bloquean Agregar, extras suman, etiquetas, alérgenos y relacionados', async ({ page }) => {
  await abrirFicha(page)
  await expect(page.getByTestId('carta-grupo')).toHaveCount(3)
  const agregar = page.getByTestId('carta-ficha-agregar')
  await expect(agregar).toBeDisabled()
  await expect(page.getByTestId('carta-faltan')).toContainText('Proteína')
  const caja = await opcion(page, 'Proteína', 'Pavo').boundingBox()
  expect(caja?.height ?? 0).toBeGreaterThanOrEqual(44)
  await opcion(page, 'Proteína', 'Pavo').click()
  await expect(agregar).toBeDisabled()
  await opcion(page, 'Papas', 'Air fryer').click()
  await expect(agregar).toBeEnabled()
  await expect(agregar).toContainText('$13.00')
  await opcion(page, 'Extras', 'Tocineta').click()
  await expect(agregar).toContainText('$14.50')
  await expect(page.getByTestId('carta-etiqueta').first()).toBeVisible()
  await expect(page.getByTestId('carta-alergenos')).toContainText(/gluten/i)
  await expect(page.getByTestId('carta-relacionados')).toBeVisible()
  expect(await page.getByTestId('carta-relacionados').getByTestId('carta-plato').count()).toBeGreaterThan(0)
})

test('carrito: opciones y nota visibles y editables, y el mensaje de WhatsApp las lista', async ({ page }) => {
  limpiar() // el tope de pedidos pendientes por teléfono (429) cuenta los de los tests anteriores
  await abrirFicha(page)
  await opcion(page, 'Proteína', 'Pavo').click()
  await opcion(page, 'Papas', 'Fritas').click()
  await page.getByTestId('carta-nota').fill('sin cebolla')
  await page.getByTestId('carta-ficha-agregar').click()
  await page.getByTestId('carta-agregado').getByRole('button', { name: 'Ver mi pedido' }).click() // en la ficha no hay barra de pedido
  await expect(page.getByTestId('carta-linea-detalle')).toContainText('Pavo')
  await expect(page.getByTestId('carta-linea-detalle')).toContainText('sin cebolla')
  await expect(page.getByTestId('carta-total-usd')).toHaveText('$12.00')

  await page.getByTestId('carta-linea-editar').click()
  const editor = page.getByTestId('carta-linea-editor')
  await editor.locator('[data-opcion="Air fryer"]').click()
  await editor.locator('[data-opcion="Cochino"]').click()
  await page.getByTestId('carta-linea-nota').fill('bien cocido')
  await page.getByTestId('carta-linea-guardar').click()
  await expect(page.getByTestId('carta-linea-detalle')).toContainText('Cochino')
  await expect(page.getByTestId('carta-linea-detalle')).toContainText('bien cocido')
  await expect(page.getByTestId('carta-total-usd')).toHaveText('$13.00')

  await page.getByTestId('carta-modalidad-llevar').click()
  await page.getByTestId('carta-nombre-cliente').fill('ZZB Maria')
  await page.getByTestId('carta-telefono').fill('04145559999')
  await page.getByTestId('carta-cedula').fill('V9999999')
  await page.getByTestId('carta-enviar').click()
  await expect(page.getByTestId('carta-confirmacion')).toBeVisible({ timeout: 30_000 })
  const mensaje = await page.getByTestId('carta-mensaje-wa').innerText()
  expect(mensaje).toContain('Cochino')
  expect(mensaje).toContain('Air fryer')
  expect(mensaje).toContain('bien cocido')
  expect(q("SELECT CONCAT(price_per_unit_usd,'|',note) FROM order_items WHERE order_id=(SELECT id FROM orders WHERE business_id=@BID AND client_name='ZZB Maria' LIMIT 1)")).toBe('13.0000|bien cocido')
})

test('PATCH /api/config/carta es solo para el admin del negocio', async ({ request }) => {
  const res = await request.patch('/api/config/carta', { data: { carta_paused: true }, maxRedirects: 0 })
  expect([301, 302, 303, 307, 308, 401, 403]).toContain(res.status())
})

test('Divisa: encendida la lista muestra el precio Divisa; apagada en "Cobro y precios", un solo precio (lista)', async ({ page }) => {
  q("UPDATE products SET wholesale_price_usd=10 WHERE business_id=@BID AND name='Smash Burger'")
  const precio = async (): Promise<string> => {
    await page.goto('/catalogo-carta/' + OWN_SLUG)
    return page.getByTestId('carta-plato').filter({ hasText: 'Smash Burger' }).getByTestId('carta-plato-precio-usd').innerText()
  }
  try {
    expect(await precio()).toBe('$10.00') // Divisa vigente (0 < divisa < lista)
    q("UPDATE businesses SET settings=JSON_SET(settings, '$.cobro_precios', JSON_OBJECT('divisa_enabled', false)) WHERE id=@BID")
    expect(await precio()).toBe('$11.00') // Divisa apagada: un solo precio
  } finally {
    q("UPDATE businesses SET settings=JSON_REMOVE(settings, '$.cobro_precios') WHERE id=@BID")
    q("UPDATE products SET wholesale_price_usd=NULL WHERE business_id=@BID AND name='Smash Burger'")
  }
})

test('pulido 375: horario en una línea con detalle al tocar; barra de pedido solo con carrito y fuera de la ficha; ficha sin foto compacta', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/catalogo-carta/' + OWN_SLUG)
  const horario = page.getByTestId('carta-horario')
  await expect(page.getByTestId('carta-estado')).toContainText(/Abierto · cierra a las/)
  await expect(horario.locator('summary')).toContainText('Ver horario')
  const alto = (await horario.locator('summary').boundingBox())?.height ?? 999
  expect(alto, 'resumen del horario en una línea').toBeLessThanOrEqual(56)
  await expect(horario.getByText('Dom', { exact: false }).first()).toBeHidden()
  await horario.locator('summary').click()
  await expect(horario.getByText('Dom', { exact: false }).first()).toBeVisible()

  await expect(page.getByTestId('carta-barra-pedido')).toHaveCount(0)
  await page.getByTestId('carta-plato').filter({ hasText: 'Smash Burger' }).getByTestId('carta-plato-agregar').click()
  await expect(page.getByTestId('carta-barra-pedido')).toBeVisible()

  await page.goto('/catalogo-carta/' + OWN_SLUG + '/p/' + smashId())
  await expect(page.getByTestId('carta-barra-pedido')).toHaveCount(0)
  const cabecera = (await page.locator('[data-testid="carta-ficha"] > div').first().boundingBox())?.height ?? 999
  expect(cabecera, 'cabecera tipográfica ≈ 40 % de 469 px').toBeLessThanOrEqual(200)
  await expect(page.getByTestId('carta-ficha-agregar')).toBeInViewport()
  await expect(page.getByTestId('carta-ficha-precio')).toBeInViewport()
  await page.evaluate(() => window.localStorage.clear())
})
