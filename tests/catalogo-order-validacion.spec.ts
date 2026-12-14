import { test, type APIRequestContext } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, SLUG, expect, productId, sembrar, telefono } from './helpers/catalogo-generico'

/** Validación y control de stock de POST /api/catalog/[slug]/order (auditoría H1, H2, H3). Negocio ZZ propio. */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })

interface Linea { product_id: number; qty: number; variant_id?: number }

let bid = 0
test.beforeEach(() => { test.setTimeout(120_000); bid = sembrar() })
test.afterAll(() => {
  sql(`UPDATE products SET sale_mode='unit' WHERE business_id=${bid}`)
  sembrar()
})

const talla = (valor: string): number =>
  Number(sql(`SELECT id FROM product_variants WHERE product_id=${productId(bid, 'ZZD Franela Dry')} AND valor='${valor}'`))

async function pedir(request: APIRequestContext, items: Linea[]): Promise<{ status: number; pedidos: number }> {
  const nombre = `ZZD Val ${Date.now()} ${Math.random().toString(36).slice(2, 7)}`
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
  const res = await request.post(`/api/catalog/${SLUG}/order`, {
    headers: { 'x-real-ip': ip },
    data: { items, customer_name: nombre, customer_phone: telefono(), customer_reference: 'x', payment_method: 'Pago móvil' },
  })
  return { status: res.status(), pedidos: Number(sql(`SELECT COUNT(*) FROM orders WHERE business_id=${bid} AND client_name='${nombre}'`)) }
}

test('H1: líneas repetidas de un producto se suman contra el stock', async ({ request }) => {
  const id = productId(bid, 'ZZD Short Running') // stock 20
  expect(await pedir(request, [{ product_id: id, qty: 15 }, { product_id: id, qty: 15 }])).toEqual({ status: 409, pedidos: 0 })
  expect(await pedir(request, [{ product_id: id, qty: 12 }, { product_id: id, qty: 8 }])).toEqual({ status: 201, pedidos: 1 })
})

test('H1: líneas repetidas de una talla se suman contra el stock de la talla', async ({ request }) => {
  const id = productId(bid, 'ZZD Franela Dry')
  const m = talla('M') // stock 5
  expect(await pedir(request, [{ product_id: id, qty: 3, variant_id: m }, { product_id: id, qty: 3, variant_id: m }])).toEqual({ status: 409, pedidos: 0 })
  // Cada talla lleva su cuenta: 5 de M y 8 de L caben
  expect(await pedir(request, [{ product_id: id, qty: 5, variant_id: m }, { product_id: id, qty: 8, variant_id: talla('L') }])).toEqual({ status: 201, pedidos: 1 })
})

test('H2: variante inactiva, inexistente o de otro producto → 422', async ({ request }) => {
  const franela = productId(bid, 'ZZD Franela Dry')
  const l = talla('L')
  sql(`UPDATE product_variants SET is_active=0 WHERE id=${l}`)
  const rechazo = { status: 422, pedidos: 0 }
  expect(await pedir(request, [{ product_id: franela, qty: 1, variant_id: l }])).toEqual(rechazo)
  expect(await pedir(request, [{ product_id: franela, qty: 1, variant_id: 999_999_999 }])).toEqual(rechazo)
  expect(await pedir(request, [{ product_id: productId(bid, 'ZZD Short Running'), qty: 1, variant_id: talla('M') }])).toEqual(rechazo)
})

test('H3: qty fraccionaria solo en productos por peso', async ({ request }) => {
  const short = productId(bid, 'ZZD Short Running')
  expect(await pedir(request, [{ product_id: short, qty: 1.5 }])).toEqual({ status: 422, pedidos: 0 })

  const media = productId(bid, 'ZZD Media Deportiva') // $3.50
  sql(`UPDATE products SET sale_mode='weight' WHERE id=${media}`)
  expect(await pedir(request, [{ product_id: media, qty: 0.5 }])).toEqual({ status: 201, pedidos: 1 })
  // 0.001 × $3.50 redondea a $0.00: no hay línea gratis
  expect(await pedir(request, [{ product_id: media, qty: 0.001 }])).toEqual({ status: 422, pedidos: 0 })
  sql(`UPDATE products SET sale_mode='unit' WHERE id=${media}`)
})
