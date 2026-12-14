import { test } from '@playwright/test'
import { sql } from './alta-helpers'
import {
  BASE, HOME, bs, completarPedido, entrarAlPanel, expect, irALaLista, preparar, sembrar, stock, stockTalla,
  telefono, usd, whatsappAbierto,
} from './helpers/catalogo-generico'

/** Compra completa en el catálogo estándar, a 390 y 1280: de la portada al pedido cobrado en el panel. */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })

let bid = 0
test.beforeAll(() => { bid = sembrar() })

for (const [ancho, alto] of [[390, 844], [1280, 800]] as const) {
  test.describe(`compra ${ancho}px`, () => {
    test.use({ viewport: { width: ancho, height: alto } })

    test('portada → buscar → categoría → ficha → talla → carrito → pedido → panel → cobro', async ({ page }) => {
      test.setTimeout(240_000)
      bid = sembrar()
      await preparar(page)
      const nombre = `ZZD Cliente ${ancho} ${Date.now()}`
      const total = 12.5 * 2 + 18 // 2 franelas M + 1 short

      // Portada y búsqueda
      await page.goto(HOME)
      await expect(page.getByRole('article').filter({ hasText: 'ZZD Zapato Trote' }).first()).toBeVisible()
      await page.getByRole('button', { name: 'Buscar productos' }).click()
      await page.getByRole('searchbox').first().fill('Termo')
      await expect(page.getByRole('link', { name: /ZZD Termo Acero/ }).first()).toBeVisible()

      // Lista y filtro de categoría
      await page.goto(HOME)
      await irALaLista(page)
      await page.getByRole('tab', { name: /^ZZD Ropa/ }).or(page.getByRole('button', { name: /^ZZD Ropa/ })).first().click()
      await expect(page.getByRole('article').filter({ hasText: 'ZZD Franela Dry' })).toBeVisible()
      await expect(page.getByRole('article').filter({ hasText: 'ZZD Zapato Trote' })).toHaveCount(0)

      // Ficha, talla y cantidad
      await page.getByRole('link', { name: 'Ver detalle: ZZD Franela Dry' }).click()
      await expect(page.getByRole('heading', { level: 1, name: 'ZZD Franela Dry' })).toBeVisible()
      await page.getByRole('button', { name: 'Talla: M', exact: true }).click()
      await page.getByRole('button', { name: 'Agregar al carrito' }).click()
      const carrito = page.getByRole('dialog', { name: 'Mi Pedido' })
      await carrito.getByRole('button', { name: 'Aumentar cantidad de ZZD Franela Dry' }).click()
      await carrito.getByRole('button', { name: 'Cerrar carrito' }).click()

      // Segundo y tercer producto: uno se queda, otro se quita
      await page.goto(HOME)
      await page.getByRole('button', { name: 'Agregar ZZD Short Running al carrito' }).first().click()
      await page.getByRole('button', { name: 'Agregar ZZD Llavero al carrito' }).first().click()
      await page.getByRole('button', { name: /^Carrito —/ }).click()
      await carrito.getByRole('button', { name: 'Reducir cantidad de ZZD Llavero' }).click()
      await expect(carrito.getByText('ZZD Llavero')).toHaveCount(0)
      await expect(carrito.getByText(usd(total)).first()).toBeVisible()
      await expect(carrito.getByText(bs(total), { exact: true })).toBeVisible()

      // Datos, pago y envío
      await carrito.getByRole('button', { name: 'Finalizar por WhatsApp' }).click()
      await completarPedido(page, nombre, telefono())
      await expect(page.getByRole('heading', { name: '¡Gracias por tu compra!' })).toBeVisible()
      expect(await whatsappAbierto(page)).toHaveLength(1)

      const [orderId, numero, totalUsd, totalBs, estado] = sql(
        `SELECT id, order_number, total_usd, total_bs, status FROM orders WHERE business_id=${bid} AND client_name='${nombre}'`).split('\t')
      expect([Number(totalUsd), Number(totalBs), estado]).toEqual([total, total * 100, 'received'])

      // Stock antes de cobrar: la talla NO baja; el producto sin talla queda RESERVADO desde que se crea el pedido
      // (así funciona hoy; ver reporte: CLAUDE.md dice que solo descuenta al pagar).
      expect(stockTalla(bid, 'M')).toBe(5)
      expect(stock(bid, 'ZZD Short Running')).toBe(19)

      // Panel
      await entrarAlPanel(page, bid)
      await page.goto('/pedidos')
      await page.getByRole('textbox', { name: 'Buscar pedidos' }).or(page.getByRole('searchbox', { name: 'Buscar pedidos' })).fill(nombre)
      await expect(page.getByText(nombre).first()).toBeVisible()
      // El panel escribe "Bs 4.300,00" (sin punto) y el catálogo "Bs. 4.300,00": el punto es opcional.
      await expect(page.getByText(/\$43\.00 · Bs\.? 4\.300,00/).first()).toBeVisible()
      await expect(page.getByLabel(`Pedido ${numero}`).first()).toBeVisible()

      // Cobro (misma API que usa el botón): aquí sí baja la talla y la reserva pasa a venta sin descontar dos veces
      const metodo = Number(sql(`SELECT id FROM payment_methods WHERE business_id=${bid} AND type='cash' LIMIT 1`))
      const cobro = await page.request.post(`/api/orders/${orderId}/cobrar`, { data: { payment_method_id: metodo } })
      expect(cobro.status()).toBe(200)
      expect(stockTalla(bid, 'M')).toBe(3)
      expect(stock(bid, 'ZZD Short Running')).toBe(19)
      expect(sql(`SELECT s.status FROM orders o JOIN sales s ON s.id=o.sale_id WHERE o.id=${orderId}`)).toBe('paid')
    })
  })
}
