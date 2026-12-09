import { test, expect, type Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { sql } from './alta-helpers'

/**
 * "Solo consulta" (catalog_visibility = on_request) en el catálogo premium.
 * SOLO tenant de pruebas 217 y SOLO en base temporal (modifica dos productos):
 * TEST_DB=activopos_hero_tmp con el servidor apuntando a la misma.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3105'
const BIZ = 217
const HOME = '/catalogo-premium/zzb-pruebas'
const CONSULTA = 6684
const VISIBLE = 6685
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
