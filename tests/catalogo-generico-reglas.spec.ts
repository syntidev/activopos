import { test, type Locator } from '@playwright/test'
import { sql } from './alta-helpers'
import {
  BASE, HOME, SLUG, bs, completarPedido, expect, preparar, productId, sembrar, telefono, usd, whatsappAbierto,
} from './helpers/catalogo-generico'

/** Reglas de dinero del catálogo estándar: USD y Bs juntos, WhatsApp con el pedido, precio puesto por el servidor. */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })

let bid = 0
test.beforeAll(() => { bid = sembrar() })
test.beforeEach(async ({ page }) => { test.setTimeout(150_000); await preparar(page) })

const veces = async (donde: Locator, re: RegExp): Promise<number> => ((await donde.innerText()).match(re) ?? []).length

for (const ruta of ['', '/productos']) {
  test(`cada tarjeta con precio muestra USD y Bs (${ruta || 'portada'})`, async ({ page }) => {
    await page.goto(HOME + ruta)
    const cards = page.getByRole('article')
    await expect(cards.filter({ hasText: 'ZZD Zapato Trote' }).first().getByText(bs(40))).toBeVisible()
    const textos = await cards.allInnerTexts()
    expect(textos.length).toBeGreaterThanOrEqual(12)
    expect(textos.filter(t => t.includes('$') && !t.includes('Bs.'))).toEqual([])
  })
}

test('ficha: precio principal y relacionados en USD y Bs', async ({ page }) => {
  await page.goto(`${HOME}/p/${productId(bid, 'ZZD Zapato Trote')}`)
  await expect(page.getByText(usd(40), { exact: true })).toBeVisible()
  await expect(page.getByText(bs(40), { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /ZZD Sandalia Playa/ })).toContainText(bs(15))
})

// BUG línea base: el subtotal por línea del carrito solo muestra USD (CartDrawer.tsx:412-416); la regla sellada pide ambos.
test.fail('carrito: cada monto en USD tiene su Bs', async ({ page }) => {
  await page.goto(HOME)
  await page.getByRole('button', { name: 'Agregar ZZD Short Running al carrito' }).first().click()
  await page.getByRole('button', { name: /^Carrito —/ }).click()
  const carrito = page.getByRole('dialog', { name: 'Mi Pedido' })
  await expect(carrito.getByText('ZZD Short Running')).toBeVisible()
  expect(await veces(carrito, /Bs\. \d/g)).toBe(await veces(carrito, /\$/g))
})

test('WhatsApp abre con el pedido: número del negocio, producto, total en USD y Bs', async ({ page }) => {
  await page.goto(HOME)
  await page.getByRole('button', { name: 'Agregar ZZD Termo Acero al carrito' }).first().click()
  await page.getByRole('button', { name: /^Carrito —/ }).click()
  await page.getByRole('dialog', { name: 'Mi Pedido' }).getByRole('button', { name: 'Finalizar por WhatsApp' }).click()
  const nombre = `ZZD Wa ${Date.now()}`
  await completarPedido(page, nombre, telefono())
  await expect.poll(() => whatsappAbierto(page)).toHaveLength(1)

  const url = new URL((await whatsappAbierto(page))[0])
  expect(url.hostname).toBe('wa.me')
  expect(url.pathname).toBe('/584121234567')
  const texto = url.searchParams.get('text') ?? ''
  const numero = sql(`SELECT order_number FROM orders WHERE business_id=${bid} AND client_name='${nombre}'`)
  // Bs con el MISMO formato de la pantalla (lib/format-bs): "Bs. 1.425,00" (P1 #5 del informe F0 del genérico 360).
  for (const parte of [numero, nombre, 'ZZD Termo Acero', '$14.25', bs(14.25)]) expect(texto).toContain(parte)
})

test('el precio manipulado en el request se ignora: manda el del servidor', async ({ page }) => {
  const nombre = `ZZD Precio ${Date.now()}`
  const res = await page.request.post(`/api/catalog/${SLUG}/order`, {
    data: {
      items: [{ product_id: productId(bid, 'ZZD Zapato Trote'), qty: 2, price_usd: 0.01, subtotal_usd: 0.02, price_per_unit_usd: 0.01 }],
      total_usd: 0.02, total_bs: 2, rate_used: 1,
      customer_name: nombre, customer_phone: telefono(), customer_reference: 'x', payment_method: 'Pago móvil',
    },
  })
  expect(res.status()).toBe(201)
  const [total, totalBs, tasa, unitario] = sql(
    `SELECT o.total_usd, o.total_bs, o.rate_used, i.price_per_unit_usd FROM orders o JOIN order_items i ON i.order_id=o.id
     WHERE o.business_id=${bid} AND o.client_name='${nombre}'`).split('\t').map(Number)
  expect([total, totalBs, tasa, unitario]).toEqual([80, 8000, 100, 40])
})
