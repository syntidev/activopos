import { test, expect, type Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { sql } from './alta-helpers'
import { zzbId } from './helpers/own-business-carta'

/**
 * "Solo consulta" (catalog_visibility = on_request) en el catálogo premium.
 * SOLO tenant de pruebas 217 y SOLO en base temporal (modifica dos productos):
 * TEST_DB=activopos_hero_tmp con el servidor apuntando a la misma.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3105'
const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
const HOME = '/catalogo-premium/zzb-pruebas'
// Dos productos del negocio propio (antes los ids 6684/6685 fijos de la PC de Carlos): los dos primeros por id.
const [CONSULTA, VISIBLE] = sql(`SELECT id FROM products WHERE business_id=${BIZ} ORDER BY id LIMIT 2`).split('\n').map(Number)
const OUT = path.join(__dirname, '..', '.doc', 'consultar-ficha')
const NOMBRE = 'ZZB Reloj Consulta 42 mm'

const TAMANOS = [
  { nombre: '375', width: 375, height: 812 },
  { nombre: '1280', width: 1280, height: 800 },
]

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

test.beforeAll(() => {
  if (!process.env.TEST_DB || process.env.TEST_DB === 'activopos') throw new Error('Solo en base temporal: define TEST_DB')
  fs.mkdirSync(OUT, { recursive: true })
  sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${BIZ}`)
  sql(`UPDATE products SET name='${NOMBRE}', price_per_unit_usd=499, catalog_visibility='on_request', has_variants=1 WHERE id=${CONSULTA} AND business_id=${BIZ}`)
  sql(`UPDATE products SET name='ZZB Casco Visible', has_variants=1, catalog_visibility='visible' WHERE id=${VISIBLE} AND business_id=${BIZ}`)
  sql(`DELETE FROM product_variants WHERE product_id IN (${CONSULTA},${VISIBLE})`)
  sql(`INSERT INTO product_variants (product_id,tipo,valor,stock) VALUES
    (${CONSULTA},'color','Negro',0),(${CONSULTA},'color','Blanco',3),(${VISIBLE},'color','Rojo',5)`)
  sql(`DELETE FROM landing_sections WHERE business_id=${BIZ}`)
  sql(`INSERT INTO landing_sections (business_id,type,\`order\`,visible,config,updated_at) VALUES
    (${BIZ},'product_list',0,1,'{"modo":"manual","product_ids":[${CONSULTA},${VISIBLE}],"titulo":"ZZB Lista"}',NOW())`)
})

async function capturar(page: Page, url: string, nombre: string, listo: () => Promise<void>): Promise<void> {
  for (const t of TAMANOS) {
    await page.setViewportSize({ width: t.width, height: t.height })
    await page.goto(url)
    await listo()
    await page.screenshot({ path: path.join(OUT, `${nombre}-${t.nombre}.png`) })
  }
}

test('ficha on_request: sin precio ni carrito, WhatsApp con nombre y variante', async ({ page }) => {
  await capturar(page, `${HOME}/p/${CONSULTA}`, 'ficha-consulta', () => expect(page.getByRole('heading', { level: 1, name: NOMBRE })).toBeVisible())

  for (const nombre of ['Agregar al carrito', 'Comprar ahora', 'Aumentar cantidad']) {
    await expect(page.getByRole('button', { name: nombre })).toHaveCount(0)
  }
  const info = page.locator('h1').locator('..')
  await expect(info).not.toContainText(/\$|Bs\.|Disponible|Agotado|vas a pagar/)
  await expect(page.getByText('Te confirmamos disponibilidad y precio por WhatsApp.')).toBeVisible()

  const boton = page.getByRole('link', { name: 'Pedir información por WhatsApp' })
  const mensaje = async (): Promise<string> => new URL((await boton.getAttribute('href')) ?? '').searchParams.get('text') ?? ''
  await expect.poll(mensaje).toContain(`información sobre disponibilidad y precio de: ${NOMBRE}.`)
  // Una variante sin existencias se puede elegir igual: solo identifica el color.
  await info.getByRole('button', { name: 'Negro', exact: false }).click()
  await expect.poll(mensaje).toContain(`${NOMBRE} - Negro.`)

  // El precio (499) no viaja al navegador ni a los datos de buscadores.
  const jsonLd = await page.locator('script[type="application/ld+json"]').allTextContents()
  expect(jsonLd.join('')).toContain('"Product"')
  expect(jsonLd.join('')).not.toContain('offers')
  expect(await page.content()).not.toMatch(/\b499(\.00)?\b/)
})

test('ficha visible: igual que siempre', async ({ page }) => {
  await capturar(page, `${HOME}/p/${VISIBLE}`, 'ficha-visible', () => expect(page.getByRole('heading', { level: 1, name: 'ZZB Casco Visible' })).toBeVisible())
  await expect(page.getByRole('button', { name: 'Agregar al carrito' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Comprar ahora' })).toBeVisible()
  const info = page.locator('h1').locator('..')
  await expect(info.getByRole('status')).toHaveText('Disponible')
  await expect(info).toContainText('$')
  await expect(page.getByRole('link', { name: 'Pedir información por WhatsApp' })).toHaveCount(0)
})

test('tarjeta de lista de landing: insignia "Consultar" y sin botón de agregar', async ({ page }) => {
  const tarjeta = page.locator('article', { hasText: NOMBRE }).first()
  await capturar(page, HOME, 'tarjeta', () => tarjeta.scrollIntoViewIfNeeded())
  await expect(tarjeta.getByText('Consultar', { exact: true })).toBeVisible()
  await expect(tarjeta.getByText('Consultar precio')).toBeVisible()
  await expect(tarjeta.getByRole('button')).toHaveCount(0)
  await expect(page.locator('article', { hasText: 'ZZB Casco Visible' }).first().getByRole('button')).toHaveCount(1)
  await tarjeta.screenshot({ path: path.join(OUT, 'tarjeta-insignia.png') })
})

// ── Cierre: el precio no viaja, el carrito guardado se limpia y el botón queda a la vista en teléfono ──

const CIERRE = path.join(OUT, 'cierre')
const CARRITO = 'activopos_cart_zzb-pruebas'
/** Precios irrepetibles: si aparecen en cualquier respuesta, se filtraron. */
const SECRETOS = /4987[.,]?31|3912[.,]?47|77[.,]19/

test('cierre: ninguna página ni la API pública llevan el precio de un on_request', async ({ page, request }) => {
  fs.mkdirSync(CIERRE, { recursive: true })
  sql(`UPDATE products SET price_per_unit_usd=4987.31, wholesale_price_usd=3912.47, sort_order=-1 WHERE id=${CONSULTA} AND business_id=${BIZ}`)
  sql(`UPDATE product_variants SET precio_extra=77.19 WHERE product_id=${CONSULTA}`)
  // Cartelera activa con el producto dentro (la grilla 1+4 pide 5 productos).
  sql(`UPDATE collections SET is_cartelera_activa=0 WHERE business_id=${BIZ}`)
  sql(`INSERT IGNORE INTO collections (id,business_id,slug,name,is_cartelera_activa) VALUES (990217,${BIZ},'zzb-cartelera','ZZB Cartelera',1)`)
  sql(`UPDATE collections SET is_cartelera_activa=1 WHERE id=990217 AND business_id=${BIZ}`)
  sql(`INSERT IGNORE INTO product_collections (product_id,collection_id)
    SELECT id, 990217 FROM products WHERE business_id=${BIZ} AND id IN (${CONSULTA},${VISIBLE},6686,6687,6688)`)

  const urls = [HOME, `${HOME}/productos`, `${HOME}/p/${CONSULTA}`, `${HOME}/p/${VISIBLE}`, '/api/catalog/zzb-pruebas']
  for (const url of urls) {
    const res = await request.get(url)
    expect(res.status(), url).toBe(200)
    const body = await res.text()
    expect(body, url).toContain(NOMBRE)
    expect(body.match(SECRETOS)?.[0], url).toBeUndefined()
  }

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(HOME)
  await expect(page.getByText('ZZB Cartelera').first()).toBeVisible()
  await page.screenshot({ path: path.join(CIERRE, 'portada-1280.png') })
})

test('cierre: el carrito guardado saca lo que pasó a "Solo consulta" y avisa', async ({ page }) => {
  const linea = (id: number, name: string) => ({ product_id: id, name, qty: 1, price_usd: 10, image_url: null })
  const guardado = JSON.stringify([linea(CONSULTA, NOMBRE), linea(VISIBLE, 'ZZB Casco Visible')])
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(HOME)
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [CARRITO, guardado])
  await page.reload()

  await page.getByRole('button', { name: 'Carrito — 2 productos' }).click()
  const carrito = page.getByRole('dialog', { name: 'Mi Pedido' })
  await expect(carrito.getByRole('alert')).toContainText(`Quitamos ${NOMBRE} del carrito: ahora se consulta por WhatsApp.`)
  await expect(carrito.getByRole('link', { name: 'Consultar por WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\d+\?text=/)
  await expect(carrito.getByText('ZZB Casco Visible')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Carrito — 1 producto' })).toHaveCount(1)
  await expect.poll(async () => (await carrito.boundingBox())!.x + (await carrito.boundingBox())!.width).toBeLessThanOrEqual(375)
  await page.screenshot({ path: path.join(CIERRE, 'carrito-375.png'), animations: 'disabled' })

  // Cambia mientras el carrito está abierto: al pasar al checkout se saca antes de pedir datos.
  sql(`UPDATE products SET catalog_visibility='hidden' WHERE id=${VISIBLE} AND business_id=${BIZ}`)
  await carrito.getByRole('button', { name: /Finalizar por WhatsApp|Continuar con el pedido/ }).click()
  await expect(carrito.getByRole('alert')).toContainText('Quitamos ZZB Casco Visible del carrito')
  await expect(carrito.getByText('Tu carrito está vacío.')).toBeVisible()
  sql(`UPDATE products SET catalog_visibility='visible' WHERE id=${VISIBLE} AND business_id=${BIZ}`)
})

test('cierre: a 375 el botón de la ficha on_request se ve completo sin desplazar', async ({ page }) => {
  for (const height of [812, 667]) {
    await page.setViewportSize({ width: 375, height })
    await page.goto(`${HOME}/p/${CONSULTA}`)
    const boton = page.getByRole('link', { name: 'Pedir información por WhatsApp' })
    const barra = page.getByRole('navigation', { name: 'Navegación móvil' })
    await expect(boton).toBeInViewport({ ratio: 1 })
    await expect.poll(async () => {
      const [b, n] = [await boton.boundingBox(), await barra.boundingBox()]
      return b && n ? n.y - (b.y + b.height) : -1
    }).toBeGreaterThanOrEqual(0)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    // El botón fijo no se monta sobre el nombre ni sobre los colores.
    const arriba = (await boton.boundingBox())!.y
    for (const tapable of [page.getByRole('heading', { level: 1 }), page.getByRole('button', { name: 'Negro', exact: false })]) {
      const c = (await tapable.boundingBox())!
      expect(c.y + c.height).toBeLessThanOrEqual(arriba)
    }
    await page.screenshot({ path: path.join(CIERRE, `ficha-375x${height}.png`) })
  }
  // Y al final de la página el botón no tapa el pie.
  await page.mouse.wheel(0, 20000)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  await page.waitForTimeout(600)
  await page.screenshot({ path: path.join(CIERRE, 'ficha-375-final.png') })
})
