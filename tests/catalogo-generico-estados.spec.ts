import { test } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, HOME, SLUG, expect, irALaLista, preparar, productId, sembrar, telefono, usd } from './helpers/catalogo-generico'

/** Estados límite del catálogo estándar. */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })

let bid = 0
test.beforeAll(() => { bid = sembrar() })
test.beforeEach(async ({ page }) => { test.setTimeout(120_000); await preparar(page) })

test('producto agotado: se ve, no se puede agregar y el servidor rechaza el pedido', async ({ page }) => {
  await page.goto(HOME)
  const card = page.getByRole('article').filter({ hasText: 'ZZD Bota Montaña' }).first()
  await expect(card.getByText('Sin stock')).toBeVisible()
  await expect(card.getByRole('button', { name: /al carrito/ })).toHaveCount(0)

  const id = productId(bid, 'ZZD Bota Montaña')
  await page.goto(`${HOME}/p/${id}`)
  await expect(page.getByRole('status').filter({ hasText: 'Agotado' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Agregar al carrito' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Consultar disponibilidad por WhatsApp' })).toBeVisible()

  const res = await page.request.post(`/api/catalog/${SLUG}/order`, {
    data: { items: [{ product_id: id, qty: 1 }], customer_name: 'ZZD Agotado', customer_phone: telefono(), customer_reference: 'x', payment_method: 'Pago móvil' },
  })
  expect(res.status()).toBe(409)
})

test('talla agotada marcada como tal en la ficha', async ({ page }) => {
  await page.goto(`${HOME}/p/${productId(bid, 'ZZD Franela Dry')}`)
  await page.getByRole('button', { name: 'Talla: S — agotado' }).click()
  await expect(page.getByRole('button', { name: 'Agregar al carrito' })).toHaveCount(0)
})

test('producto sin foto: tarjeta y ficha utilizables', async ({ page }) => {
  await page.goto(HOME)
  const card = page.getByRole('article').filter({ hasText: 'ZZD Sandalia Playa' }).first()
  await expect(card.getByText(usd(15))).toBeVisible()
  await expect(card.getByRole('img', { name: 'ZZD Sandalia Playa' })).toHaveCount(0)
  await page.goto(`${HOME}/p/${productId(bid, 'ZZD Sandalia Playa')}`)
  await expect(page.getByRole('heading', { level: 1, name: 'ZZD Sandalia Playa' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Agregar al carrito' })).toBeEnabled()
})

test('categoría vacía: no se ofrece', async ({ page }) => {
  await page.goto(HOME)
  await irALaLista(page)
  await expect(page.getByRole('article').first()).toBeVisible()
  await expect(page.getByText('ZZD Vacia')).toHaveCount(0)
})

test('búsqueda sin resultados: mensaje y salida', async ({ page }) => {
  await page.goto(`${HOME}/productos?buscar=xqzwkj`)
  await expect(page.getByText(/No (encontramos|tenemos) .xqzwkj/).filter({ visible: true }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: /Pregúntanos/ }).first()).toBeVisible()
})

test('producto inexistente responde 404', async ({ page }) => {
  const res = await page.goto(`${HOME}/p/999999999`)
  expect(res?.status()).toBe(404)
})

// BUG línea base: no hay src/app/catalogo/[slug]/not-found.tsx; notFound() cae en src/app/not-found.tsx (marca ActivoPOS).
test.fail('el 404 de un producto muestra la marca del negocio', async ({ page }) => {
  await page.goto(`${HOME}/p/999999999`)
  await expect(page.getByText('ZZ D Catalogo Generico').first()).toBeVisible({ timeout: 8_000 })
})

test.describe('tasa en cero', () => {
  test.beforeAll(() => { bid = sembrar(); sql(`UPDATE dollar_rates SET rate=0 WHERE business_id=${bid}`) })
  test.afterAll(() => { sembrar() })

  test('el catálogo no se rompe: productos y precio en USD siguen visibles', async ({ page }) => {
    const res = await page.goto(HOME)
    expect(res?.status()).toBe(200)
    await expect(page.getByRole('article').filter({ hasText: 'ZZD Zapato Trote' }).first().getByText(usd(40))).toBeVisible()
  })

  // BUG línea base: con tasa 0 la tarjeta pinta un "0" suelto (CatalogoGrid.tsx, `showBs && p.priceBs && ...`), no "—".
  // Sin fila de tasa el sistema usa la BCV o un respaldo (lib/bcv.ts): solo una tasa 0 guardada llega a este estado.
  test.fail('Bs muestra "—" cuando no hay tasa', async ({ page }) => {
    await page.goto(HOME)
    await expect(page.getByRole('article').filter({ hasText: 'ZZD Zapato Trote' }).first()).toContainText('—', { timeout: 8_000 })
  })
})
