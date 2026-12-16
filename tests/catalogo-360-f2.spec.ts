import fs from 'fs'
import path from 'path'
import { test, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, HOME, bs, expect, preparar, productId, sembrar, telefono, usd, v2, whatsappAbierto } from './helpers/catalogo-360'

/**
 * Catálogo 360 · fase 2: ficha (/p/[id]) y listado (/productos) con el diseño nuevo, detrás del mismo interruptor
 * (settings.catalogo_v2). Negocio ZZ propio (scripts/seed-catalogo-360-zz.sql); nunca 33, 55 ni 87.
 * Capturas reales en .doc/generico-360/v2-f2/ con CAPTURAS=1.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/catalogo-360-f2.spec.ts
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })

const OUT = path.join(__dirname, '..', '.doc', 'generico-360', 'v2-f2')
const CAPTURAS = process.env.CAPTURAS === '1'
let bid = 0
const ficha = (nombre: string): string => `${HOME}/p/${productId(bid, nombre)}`
const LISTADO = `${HOME}/productos`

test.beforeAll(async () => {
  bid = await sembrar()
  fs.mkdirSync(OUT, { recursive: true })
})

async function captura(page: Page, nombre: string, completa = false): Promise<void> {
  if (!CAPTURAS) return
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(OUT, `${nombre}.png`), fullPage: completa })
}

/** Enlaces y botones visibles y usables (mismo criterio que catalogo-360.spec). */
const tocables = (page: Page): Promise<number> => page.evaluate(() =>
  Array.from(document.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')).filter(el => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'
  }).length)

for (const [ancho, alto] of [[390, 844], [360, 780]] as const) {
  test.describe(`teléfono ${ancho}px`, () => {
    test.use({ viewport: { width: ancho, height: alto }, isMobile: true, hasTouch: true })

    test('portada → ficha → 0,5 kg → volver → barra → listado → agregar → pedido en 1 pantalla → N.º persistente', async ({ page }) => {
      test.setTimeout(180_000)
      bid = await sembrar()
      await preparar(page)
      await page.goto(HOME)

      // Portada → ficha del queso (por peso).
      await page.getByRole('region', { name: /^ZZG Charcutería/ }).getByRole('link', { name: 'ZZG Queso Blanco Duro' }).click()
      await expect(page).toHaveURL(new RegExp(`/p/${productId(bid, 'ZZG Queso Blanco Duro')}$`))
      await expect(page.getByRole('heading', { level: 1, name: 'ZZG Queso Blanco Duro' })).toBeVisible()
      await expect(page.getByTestId('ficha-precio')).toContainText('$6.00/kg')
      await expect(page.getByTestId('ficha-precio')).toContainText('Bs. 600,00/kg')
      // Nada del carrito anterior: ni "Agregar al carrito" ni "Comprar ahora".
      await expect(page.getByRole('button', { name: /Agregar al carrito|Comprar ahora/ })).toHaveCount(0)
      const compra = page.getByTestId('ficha-compra')
      await expect(compra.getByTestId('ficha-qty')).toHaveText('0,5 kg')
      // Barra fija abajo en teléfono (patrón Tenda): pegada al borde inferior de la pantalla.
      const caja = (await compra.boundingBox())!
      expect(Math.round(caja.y + caja.height)).toBe(alto)
      await captura(page, `${ancho}-01-ficha-kg`)
      await compra.getByRole('button', { name: /^Agregar/ }).click()
      await expect(page.getByTestId('ficha-agregado')).toContainText('Agregado: 0,5 kg')
      await expect(page.getByTestId('encabezado-pedido')).toContainText('0,5 kg')
      await captura(page, `${ancho}-02-ficha-agregado`)

      // Volver → portada con la barra y el total correcto (0,5 × 6 = 3).
      await page.getByRole('link', { name: 'Volver' }).click()
      await expect(page).toHaveURL(new RegExp(`${HOME}$`))
      const barra = page.getByTestId('barra-pedido')
      await expect(barra).toContainText('0,5 kg')
      await expect(barra).toContainText(usd(3))
      await expect(barra).toContainText(bs(3))

      // Portada → listado (pie, lib/catalog/nav.ts) → agregar refresco.
      await page.getByRole('contentinfo').getByRole('link', { name: 'Tienda' }).click()
      await expect(page).toHaveURL(new RegExp(`${LISTADO}$`))
      await expect(page.getByRole('heading', { level: 1, name: /Todos los productos/ })).toBeVisible()
      await expect(barra).toContainText('0,5 kg')
      await page.getByRole('button', { name: 'Agregar ZZG Refresco Cola 2 L' }).click()
      const total = 0.5 * 6 + 2.1
      await expect(barra).toContainText('1 artículo · 0,5 kg')
      await expect(barra).toContainText(usd(total))
      await expect(barra).toContainText(bs(total))

      // Recargar el listado: el carrito sigue (mismo estado al navegar y al recargar).
      await page.reload()
      await expect(barra).toContainText(usd(total))

      // Pedido en 1 pantalla.
      await barra.getByRole('button', { name: 'Ver pedido' }).click()
      const pedido = page.getByRole('dialog', { name: 'Tu pedido' })
      await expect(pedido.getByTestId('pedido-total')).toContainText(usd(total))
      const nombre = `ZZG Cliente F2 ${ancho} ${Date.now()}`
      // F3: de entrada solo el resumen; los datos se despliegan con "Hacer pedido" (misma pantalla).
      await pedido.getByTestId('hacer-pedido').click()
      await pedido.getByLabel(/^Nombre/).fill(nombre)
      await pedido.getByLabel(/^WhatsApp/).fill(telefono())
      await pedido.getByRole('radio', { name: 'Retiro en tienda' }).click()
      await pedido.getByRole('radiogroup', { name: 'Forma de pago' }).getByRole('radio', { name: 'Bolívares' }).click()
      await pedido.getByRole('radio', { name: 'Pago móvil' }).click()
      await pedido.getByRole('button', { name: 'Enviar pedido por WhatsApp' }).click()

      const numero = (await page.getByTestId('pedido-numero').textContent())!.trim()
      const [orderId, numDb, totalUsd] = sql(`SELECT id, order_number, total_usd FROM orders WHERE business_id=${bid} AND client_name='${nombre}'`).split('\t')
      expect(numDb).toBe(numero)
      expect(Number(totalUsd)).toBeCloseTo(total, 2)
      const items = sql(`SELECT p.name, oi.quantity FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id=${orderId} ORDER BY p.name`)
        .split('\n').map(l => l.split('\t'))
      expect(items).toEqual([['ZZG Queso Blanco Duro', '0.500'], ['ZZG Refresco Cola 2 L', '1.000']])
      expect(await whatsappAbierto(page)).toHaveLength(1)
      await captura(page, `${ancho}-03-listado-recibido`)

      // N.º persistente: tras recargar el listado y al abrir una ficha (marco común).
      await page.reload()
      await expect(page.getByTestId('pedido-numero')).toHaveText(numero)
      await page.goto(ficha('ZZG Agua Mineral 1,5 L'))
      await expect(page.getByTestId('pedido-numero')).toHaveText(numero)
    })

    test('variantes: agotada visible y tachada, no se puede agregar; sin elegir avisa; producto agotado → Avísame', async ({ page }) => {
      await page.goto(ficha('ZZG Franela Algodón'))
      const s = page.getByRole('button', { name: 'Talla: S — agotado' })
      await expect(s).toBeVisible()
      await expect(s).toBeDisabled()
      expect(await s.evaluate(el => getComputedStyle(el).textDecorationLine)).toContain('line-through')
      const compra = page.getByTestId('ficha-compra')
      await compra.getByRole('button', { name: /^Agregar/ }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Elige talla' })).toBeVisible()
      // F3: el pedido del encabezado es fijo (todos los anchos); sin nada agregado no lleva contador.
      await expect(page.getByTestId('encabezado-pedido-cant')).toHaveCount(0)
      await captura(page, `${ancho}-04-ficha-variantes`)
      await page.getByRole('button', { name: 'Talla: M' }).click()
      await expect(page.getByRole('button', { name: 'Talla: M' })).toHaveAttribute('aria-pressed', 'true')
      await compra.getByRole('button', { name: /^Agregar/ }).click()
      await expect(page.getByTestId('ficha-agregado')).toContainText('Agregado: 1 unidad · M')
      await expect(page.getByTestId('encabezado-pedido')).toContainText('1')

      // Producto agotado: "Agotado hoy" + Avísame (WhatsApp); sin botón de agregar.
      await page.goto(ficha('ZZG Harina PAN 1 kg'))
      const agotado = page.getByTestId('ficha-compra')
      await expect(agotado.getByText('Agotado hoy')).toBeVisible()
      await expect(agotado.getByRole('link', { name: /Avísame/ })).toHaveAttribute('href', /wa\.me\/58?4121234567\?text=/)
      await expect(agotado.getByRole('button', { name: /^Agregar/ })).toHaveCount(0)
      await captura(page, `${ancho}-05-ficha-agotado`)

      // Sin foto: ícono neutro (nunca letra gigante). Bajo pedido: Consultar.
      await page.goto(ficha('ZZG Aceite Vatel 1 L'))
      await expect(page.getByRole('img', { name: 'ZZG Aceite Vatel 1 L (sin foto)' })).toBeVisible()
      await captura(page, `${ancho}-06-ficha-sin-foto`)
      await page.goto(ficha('ZZG Torta Tres Leches'))
      await expect(page.getByTestId('ficha-compra').getByRole('link', { name: /Consultar por WhatsApp/ })).toBeVisible()
    })

    test('galería: se desliza con el dedo; relacionados con tarjeta A', async ({ page }) => {
      await page.goto(ficha('ZZG Queso Blanco Duro'))
      const pista = page.locator('[aria-label="Fotos de ZZG Queso Blanco Duro"]')
      await expect(pista.locator('img')).toHaveCount(3)
      const primera = pista.locator('img').first()
      await expect(primera).toHaveAttribute('fetchpriority', 'high')
      await expect(primera).toHaveAttribute('srcset', /w=400.* 400w.*w=720.* 720w/)
      await pista.evaluate(el => el.scrollTo({ left: el.clientWidth, behavior: 'instant' as ScrollBehavior }))
      await expect.poll(() => pista.evaluate(el => Math.round(el.scrollLeft / el.clientWidth))).toBe(1)
      await captura(page, `${ancho}-07-ficha-galeria`)
      const rel = page.getByRole('region', { name: 'Productos relacionados' })
      await expect(rel.getByRole('article')).toHaveCount(2)
      await rel.scrollIntoViewIfNeeded()
      await captura(page, `${ancho}-08-ficha-relacionados`)
    })

    test('listado: búsqueda tolerante, categoría por URL y "no encontrado" con chips y Pregúntanos', async ({ page }) => {
      await page.goto(`${LISTADO}?buscar=QUESO`)
      await expect(page.getByRole('status').filter({ hasText: 'Resultados para “QUESO”' })).toBeVisible()
      await expect(page.getByRole('article')).toHaveCount(1)
      await expect(page.getByRole('article').getByRole('link', { name: 'ZZG Queso Blanco Duro' })).toBeVisible()
      await captura(page, `${ancho}-09-listado-resultados`)

      await page.goto(`${LISTADO}?categoria=${encodeURIComponent('ZZG Bebidas')}`)
      await expect(page.getByRole('heading', { level: 1, name: /ZZG Bebidas/ })).toBeVisible()
      await expect(page.getByRole('article')).toHaveCount(3)
      await expect(page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'ZZG Bebidas' })).toHaveAttribute('aria-current', 'true')
      await page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'Todo' }).click()
      await expect(page.getByRole('heading', { level: 1, name: /Todos los productos/ })).toBeVisible()
      await expect(page).not.toHaveURL(/categoria=/)
      // Orden del listado anterior: precio de menor a mayor (agotados y "consultar" al final), reflejado en la URL.
      await page.getByRole('radio', { name: 'Precio: menor a mayor' }).click()
      await expect(page.getByRole('article').first().getByRole('heading')).toHaveText('ZZG Agua Mineral 1,5 L')
      await expect(page).toHaveURL(/orden=precio-asc/)

      await page.goto(`${LISTADO}?buscar=zzqxw`)
      const vacio = page.getByTestId('catalog-no-results')
      await expect(vacio).toContainText('No encontramos “zzqxw”')
      await expect(vacio.getByRole('link', { name: '¿No lo ves? Pregúntanos' })).toHaveAttribute('href', /wa\.me\//)
      await captura(page, `${ancho}-10-listado-vacio`)
      await vacio.getByRole('button', { name: /^ZZG Víveres/ }).click()
      await expect(page.getByRole('heading', { level: 1, name: /ZZG Víveres/ })).toBeVisible()
      await expect(page).toHaveURL(/categoria=ZZG(\+|%20)V%C3%ADveres/)

      // Lupa de la ficha → listado con la búsqueda a pantalla completa.
      await page.goto(ficha('ZZG Queso Blanco Duro'))
      await page.getByRole('button', { name: 'Buscar productos' }).click()
      await expect(page).toHaveURL(new RegExp(`${LISTADO}$`))
      await expect(page.getByTestId('catalog-search-overlay')).toBeVisible()
    })

    test('enlaces y botones: ficha y listado v2 tienen al menos los mismos que el diseño actual', async ({ page }) => {
      const urls = { ficha: ficha('ZZG Queso Blanco Duro'), listado: LISTADO }
      const v1: Record<string, number> = {}
      v2(bid, false)
      try {
        for (const [k, u] of Object.entries(urls)) {
          await page.goto(u)
          await page.waitForLoadState('networkidle')
          v1[k] = await tocables(page)
        }
      } finally {
        v2(bid, true)
      }
      for (const [k, u] of Object.entries(urls)) {
        await page.goto(u)
        await page.waitForLoadState('networkidle')
        const nuevo = await tocables(page)
        console.log(`tocables ${k} ${ancho}px: actual=${v1[k]} · 360=${nuevo}`)
        expect(nuevo).toBeGreaterThanOrEqual(v1[k])
      }
    })
  })
}

test.describe('computador 1280px', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('ficha: miniaturas, compra en la columna y pedido en el panel lateral; listado con tarjeta A', async ({ page }) => {
    test.setTimeout(120_000)
    bid = await sembrar()
    await preparar(page)
    await page.goto(ficha('ZZG Queso Blanco Duro'))
    const minis = page.getByRole('group', { name: 'Fotos del producto' })
    await expect(minis.getByRole('button')).toHaveCount(3)
    await minis.getByRole('button', { name: 'Ver foto 2' }).click()
    await expect(minis.getByRole('button', { name: 'Ver foto 2' })).toHaveAttribute('aria-pressed', 'true')
    const compra = page.getByTestId('ficha-compra')
    expect(await compra.evaluate(el => getComputedStyle(el).position)).toBe('static')
    await captura(page, '1280-01-ficha-con-foto')
    await compra.getByRole('button', { name: /^Agregar/ }).click()
    const panel = page.getByRole('region', { name: 'Tu pedido' })
    await expect(panel.getByRole('group', { name: 'Cantidad de ZZG Queso Blanco Duro' }).locator('output')).toHaveText('0,5 kg')
    await expect(panel.getByTestId('pedido-total')).toContainText(usd(3))
    await captura(page, '1280-02-ficha-kg-panel')

    await page.goto(ficha('ZZG Franela Algodón'))
    await expect(page.getByRole('button', { name: 'Talla: S — agotado' })).toBeDisabled()
    await captura(page, '1280-03-ficha-variantes')
    await page.goto(ficha('ZZG Harina PAN 1 kg'))
    await expect(page.getByTestId('ficha-compra').getByText('Agotado hoy')).toBeVisible()
    await captura(page, '1280-04-ficha-agotado')
    await page.goto(ficha('ZZG Aceite Vatel 1 L'))
    await captura(page, '1280-05-ficha-sin-foto')

    // Listado: tarjeta A (F3: foto en marco cuadrado) en AdaptiveGrid, el mismo pedido en el panel.
    await page.goto(LISTADO)
    const foto = await page.getByRole('article').first().locator('div').first().boundingBox()
    expect(Math.abs(foto!.height / foto!.width - 1)).toBeLessThan(0.02)
    await expect(panel.getByTestId('pedido-total')).toContainText(usd(3))
    await captura(page, '1280-06-listado-resultados')
    await page.goto(`${LISTADO}?buscar=zzqxw`)
    await expect(page.getByTestId('catalog-no-results')).toBeVisible()
    await captura(page, '1280-07-listado-vacio')
  })
})

test.describe('interruptor apagado', () => {
  test.use({ viewport: { width: 390, height: 844 } })
  test('catalogo_v2 apagado → ficha y listado de siempre; encendido → 360', async ({ page }) => {
    v2(bid, false)
    try {
      await page.goto(ficha('ZZG Queso Blanco Duro'))
      await expect(page.getByRole('button', { name: 'Agregar al carrito' })).toBeVisible()
      await expect(page.getByTestId('ficha-compra')).toHaveCount(0)
      await page.goto(LISTADO)
      await expect(page.getByTestId('franja-tasa')).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1, name: /Todos los productos/ })).toHaveCount(0)
    } finally {
      v2(bid, true)
    }
    await page.goto(ficha('ZZG Queso Blanco Duro'))
    await expect(page.getByTestId('ficha-compra')).toBeVisible()
    await page.goto(LISTADO)
    await expect(page.getByTestId('franja-tasa')).toBeVisible()
  })
})
