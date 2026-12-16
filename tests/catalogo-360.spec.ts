import fs from 'fs'
import path from 'path'
import { test, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, HOME, bs, expect, preparar, sembrar, telefono, usd, v2, whatsappAbierto } from './helpers/catalogo-360'

/**
 * Catálogo estándar 360 (v2): teléfono = B (Mostrador rápido), computador = tarjeta A + panel lateral con el mismo pedido.
 * Negocio ZZ propio (scripts/seed-catalogo-360-zz.sql); nunca 33, 55 ni 87. Capturas reales en .doc/generico-360/v2/.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/catalogo-360.spec.ts
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })

const OUT = path.join(__dirname, '..', '.doc', 'generico-360', 'v2')
const CAPTURAS = process.env.CAPTURAS === '1'
let bid = 0

test.beforeAll(async () => {
  bid = await sembrar()
  fs.mkdirSync(OUT, { recursive: true })
})

async function captura(page: Page, nombre: string, completa = false): Promise<void> {
  if (!CAPTURAS) return
  await page.waitForTimeout(250)
  await page.screenshot({ path: path.join(OUT, `${nombre}.png`), fullPage: completa })
}

/** Enlaces y botones visibles y usables (lo que el cliente puede tocar). */
const tocables = (page: Page): Promise<number> => page.evaluate(() =>
  Array.from(document.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')).filter(el => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
  }).length)

const fila = (page: Page, nombre: string) => page.getByRole('region', { name: /^ZZG (Víveres|Charcutería|Bebidas|Hogar)/ }).getByRole('article').filter({ hasText: nombre })

for (const [ancho, alto] of [[390, 844], [360, 780]] as const) {
  test.describe(`teléfono ${ancho}px`, () => {
    test.use({ viewport: { width: ancho, height: alto }, isMobile: true, hasTouch: true })

    test('portada: encabezado de una fila, estado real, tasa y primer producto en el primer pantallazo', async ({ page }) => {
      await page.goto(HOME)
      const header = page.getByRole('banner')
      await expect(header.getByText('ZZ G Variedades 360')).toBeVisible()
      await expect(page.getByTestId('estado-negocio')).toHaveText(/Abierto/)
      await expect(page.getByTestId('franja-tasa')).toContainText('Tasa BCV 100,00')
      await expect(page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'Los más pedidos' })).toBeVisible()
      // Sin estrellas ni "Sin reseñas"; sin letra gigante de reemplazo.
      await expect(page.getByText('Sin reseñas')).toHaveCount(0)
      const primero = await page.getByRole('article').first().boundingBox()
      expect(primero && primero.y).toBeLessThan(alto)
      // "Los más pedidos" sale de las ventas netas reales: refresco (30) > agua (20) > queso (12,5 kg) > arroz (10).
      const mas = page.getByRole('region', { name: 'Los más pedidos' }).getByRole('heading', { level: 3 })
      await expect(mas).toHaveText(['ZZG Refresco Cola 2 L', 'ZZG Agua Mineral 1,5 L', 'ZZG Queso Blanco Duro', 'ZZG Arroz Primor 1 kg'])
      await captura(page, `${ancho}-01-portada`)
    })

    test('sección, agotado y "bajo pedido"', async ({ page }) => {
      await page.goto(HOME)
      await page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'ZZG Víveres' }).click()
      await expect(page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'ZZG Víveres' })).toHaveAttribute('aria-current', 'true')
      // Encabezado y pestañas fijos al bajar (sticky): siguen arriba de la pantalla.
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100)
      await page.waitForTimeout(800) // fin del desplazamiento suave
      expect((await page.getByRole('banner').boundingBox())!.y).toBe(0)
      expect((await page.getByRole('navigation', { name: 'Categorías' }).boundingBox())!.y).toBeLessThan(60)
      const harina = fila(page, 'ZZG Harina PAN 1 kg')
      await expect(harina.getByText('Agotado hoy')).toBeVisible()
      await expect(harina.getByRole('link', { name: /Avísame/ })).toHaveAttribute('href', /wa\.me\/58?4121234567\?text=/)
      await expect(harina.getByRole('button', { name: /Agregar/ })).toHaveCount(0)
      await captura(page, `${ancho}-02-seccion`)
      await harina.scrollIntoViewIfNeeded()
      await captura(page, `${ancho}-03-agotado`)
      const torta = fila(page, 'ZZG Torta Tres Leches')
      await expect(torta.getByRole('link', { name: /Consultar/ })).toBeVisible()
    })

    test('unidad y kg: agregar, 0,5 kg, quitar; barra con total $ y Bs; pedido con cantidades exactas; N.º persistente', async ({ page }) => {
      test.setTimeout(180_000)
      bid = await sembrar()
      await preparar(page)
      await page.goto(HOME)

      // Unidad: "+" pasa a "− N +" (el mismo control en "Los más pedidos" y en su sección).
      await page.getByRole('button', { name: 'Agregar ZZG Refresco Cola 2 L' }).first().click()
      const ctrlRefresco = page.getByRole('group', { name: 'Cantidad de ZZG Refresco Cola 2 L' }).first()
      await ctrlRefresco.getByRole('button', { name: /^Agregar uno más/ }).click()
      await expect(ctrlRefresco.locator('output')).toHaveText('2')

      // Por peso: primer toque = 0,5 kg; +0,5 → 1 kg; −0,5 → 0,5 kg.
      await page.getByRole('button', { name: 'Agregar 0,5 kg de ZZG Queso Blanco Duro' }).first().click()
      const ctrlQueso = page.getByRole('group', { name: 'Cantidad de ZZG Queso Blanco Duro' }).first()
      await expect(ctrlQueso.locator('output')).toHaveText('0,5 kg')
      await ctrlQueso.getByRole('button', { name: /^Agregar 0,5 kg más/ }).click()
      await expect(ctrlQueso.locator('output')).toHaveText('1 kg')
      await ctrlQueso.getByRole('button', { name: /^Quitar 0,5 kg/ }).click()
      await expect(ctrlQueso.locator('output')).toHaveText('0,5 kg')
      await captura(page, `${ancho}-04-kg`)

      // Quitar: agregar y quitar el arroz lo saca del pedido.
      await fila(page, 'ZZG Arroz Primor 1 kg').getByRole('button', { name: 'Agregar ZZG Arroz Primor 1 kg' }).click()
      await fila(page, 'ZZG Arroz Primor 1 kg').getByRole('button', { name: /^Quitar uno/ }).click()
      await expect(fila(page, 'ZZG Arroz Primor 1 kg').getByRole('button', { name: 'Agregar ZZG Arroz Primor 1 kg' })).toBeVisible()

      // Barra: 2 artículos · 0,5 kg; total 2 × 2,10 + 0,5 × 6,00 = 7,20 → Bs. 720,00.
      const total = 2 * 2.1 + 0.5 * 6
      const barra = page.getByTestId('barra-pedido')
      await expect(barra).toContainText('2 artículos · 0,5 kg')
      await expect(barra).toContainText(usd(total))
      await expect(barra).toContainText(bs(total))
      await captura(page, `${ancho}-05-barra`)

      // Pedido en 1 pantalla.
      await barra.getByRole('button', { name: 'Ver pedido' }).click()
      const pedido = page.getByRole('dialog', { name: 'Tu pedido' })
      await expect(pedido).toBeVisible()
      await expect(pedido.getByTestId('pedido-total')).toContainText(usd(total))
      await expect(pedido.getByTestId('pedido-total')).toContainText(bs(total))
      await expect(pedido.getByText(/Tasa BCV 100,00 · \d{2}\/\d{2}\/\d{4}/)).toBeVisible()
      const nombre = `ZZG Cliente ${ancho} ${Date.now()}`
      // F3: de entrada solo el resumen; los datos se despliegan con "Hacer pedido" (misma pantalla).
      await pedido.getByTestId('hacer-pedido').click()
      await pedido.getByLabel(/^Nombre/).fill(nombre)
      await pedido.getByLabel(/^WhatsApp/).fill(telefono())
      await pedido.getByRole('radio', { name: 'Retiro en tienda' }).click()
      await pedido.getByRole('radiogroup', { name: 'Forma de pago' }).getByRole('radio', { name: 'Bolívares' }).click()
      await pedido.getByRole('radio', { name: 'Pago móvil' }).click()
      await captura(page, `${ancho}-06-pedido`)
      await pedido.getByRole('button', { name: 'Enviar pedido por WhatsApp' }).scrollIntoViewIfNeeded()
      await captura(page, `${ancho}-06b-pedido-final`)
      await pedido.getByRole('button', { name: 'Enviar pedido por WhatsApp' }).click()

      // Recibido: número REAL del servidor, persistente; nunca "¡Gracias por tu compra!".
      const recibido = page.getByTestId('pedido-recibido')
      await expect(recibido).toContainText('recibido · pendiente de pago')
      await expect(page.getByText('¡Gracias por tu compra!')).toHaveCount(0)
      const numero = (await page.getByTestId('pedido-numero').textContent())!.trim()
      const [orderId, numDb, totalUsd, totalBs] = sql(
        `SELECT id, order_number, total_usd, total_bs FROM orders WHERE business_id=${bid} AND client_name='${nombre}'`).split('\t')
      expect(numDb).toBe(numero)
      expect([Number(totalUsd), Number(totalBs)]).toEqual([total, total * 100])
      const items = sql(`SELECT p.name, oi.quantity FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id=${orderId} ORDER BY p.name`)
        .split('\n').map(l => l.split('\t'))
      expect(items).toEqual([['ZZG Queso Blanco Duro', '0.500'], ['ZZG Refresco Cola 2 L', '2.000']])

      // WhatsApp: el mismo formato de Bs que la pantalla.
      const wa = await whatsappAbierto(page)
      expect(wa).toHaveLength(1)
      const mensaje = decodeURIComponent(new URL(wa[0]).searchParams.get('text') ?? '')
      expect(mensaje).toContain(numero)
      expect(mensaje).toContain(bs(total))
      expect(mensaje).toContain('0,5 kg')
      await captura(page, `${ancho}-07-recibido`)

      // Vuelve de WhatsApp (recarga): la tarjeta sigue con el mismo número.
      await page.reload()
      await expect(page.getByTestId('pedido-numero')).toHaveText(numero)
      await expect(page.getByTestId('barra-pedido')).toHaveCount(0)
    })

    test('enlaces y botones: v2 tiene al menos los mismos que el diseño actual', async ({ page }) => {
      v2(bid, false)
      try {
        await page.goto(HOME)
        await expect(page.getByRole('button', { name: 'Ver todas las categorías' })).toBeVisible() // diseño actual
        const v1 = await tocables(page)
        v2(bid, true)
        await page.goto(HOME)
        await expect(page.getByRole('navigation', { name: 'Categorías' })).toBeVisible()
        const nuevo = await tocables(page)
        console.log(`tocables ${ancho}px: actual=${v1} · 360=${nuevo}`)
        expect(nuevo).toBeGreaterThanOrEqual(v1)
      } finally {
        v2(bid, true)
      }
    })
  })
}

test.describe('computador 1280px', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('tarjeta A en AdaptiveGrid y panel lateral con el mismo pedido', async ({ page }) => {
    test.setTimeout(120_000)
    bid = await sembrar()
    await preparar(page)
    await page.goto(HOME)
    const panel = page.getByRole('region', { name: 'Tu pedido' })
    await expect(panel).toContainText('Tu pedido está vacío')
    await captura(page, '1280-01-portada')
    await page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'ZZG Víveres' }).click()
    await captura(page, '1280-02-seccion')
    await fila(page, 'ZZG Harina PAN 1 kg').scrollIntoViewIfNeeded()
    await captura(page, '1280-03-agotado')
    await page.getByRole('button', { name: 'Agregar 0,5 kg de ZZG Jamón de Pierna' }).click()
    await expect(panel.getByRole('group', { name: 'Cantidad de ZZG Jamón de Pierna' }).locator('output')).toHaveText('0,5 kg')
    await captura(page, '1280-04-kg')
    await page.getByRole('button', { name: 'Agregar ZZG Agua Mineral 1,5 L' }).first().click()
    const total = 0.5 * 9.5 + 0.9
    await expect(panel.getByTestId('pedido-total')).toContainText(usd(total))
    await expect(panel.getByTestId('pedido-total')).toContainText(bs(total))
    await expect(page.getByTestId('barra-pedido')).toHaveCount(0)
    await captura(page, '1280-05-barra-y-panel')
    const nombre = `ZZG Cliente 1280 ${Date.now()}`
    // F3: de entrada solo el resumen; los datos se despliegan con "Hacer pedido" (misma pantalla).
    await panel.getByTestId('hacer-pedido').click()
    await panel.getByLabel(/^Nombre/).fill(nombre)
    await panel.getByLabel(/^WhatsApp/).fill(telefono())
    await panel.getByRole('radiogroup', { name: 'Forma de pago' }).getByRole('radio', { name: 'Bolívares' }).click()
    await panel.getByRole('radio', { name: 'Pago móvil' }).click()
    await captura(page, '1280-06-pedido')
    await panel.getByRole('button', { name: 'Enviar pedido por WhatsApp' }).click()
    await expect(page.getByTestId('pedido-recibido')).toContainText('pendiente de pago')
    const numero = (await page.getByTestId('pedido-numero').textContent())!.trim()
    expect(sql(`SELECT order_number FROM orders WHERE business_id=${bid} AND client_name='${nombre}'`)).toBe(numero)
    await captura(page, '1280-07-recibido')
  })

  test('última fila incompleta centrada (AdaptiveGrid), sin huérfanos pegados a un lado', async ({ page }) => {
    await page.goto(HOME)
    const seccion = page.getByRole('region', { name: /^ZZG Víveres/ })
    const cajas = await seccion.getByRole('article').evaluateAll(els => els.map(e => e.getBoundingClientRect()).map(r => ({ x: r.x, w: r.width, y: r.y })))
    const grid = await seccion.locator(':scope > div').boundingBox()
    const filas = new Map<number, Array<{ x: number; w: number }>>()
    for (const c of cajas) filas.set(Math.round(c.y), [...(filas.get(Math.round(c.y)) ?? []), c])
    for (const fila of Array.from(filas.values())) {
      const izq = Math.min(...fila.map(c => c.x)) - grid!.x
      const der = grid!.x + grid!.width - Math.max(...fila.map(c => c.x + c.w))
      expect(Math.abs(izq - der)).toBeLessThan(2)
    }
  })
})

test.describe('interruptor apagado', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('catalogo_v2 apagado → el catálogo de siempre; encendido → el 360', async ({ page }) => {
    v2(bid, false)
    try {
      await page.goto(HOME)
      await expect(page.getByRole('button', { name: 'Ver todas las categorías' })).toBeVisible()
      await expect(page.getByTestId('barra-pedido')).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: 'Categorías' })).toHaveCount(0)
    } finally {
      v2(bid, true)
    }
    await page.goto(HOME)
    await expect(page.getByRole('navigation', { name: 'Categorías' })).toBeVisible()
  })
})
