import { test, expect, type APIResponse } from '@playwright/test'
import { sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'

/**
 * 404 con la marca de la tienda (catálogo premium, negocio propio ZZ A):
 *  - producto inexistente / oculto → HTTP 404 real + noindex, con encabezado y pie del tenant, "Este producto ya no está disponible",
 *    buscador, 6 sugeridos (primero la categoría del producto si se conoce), "Ir a la tienda" y WhatsApp;
 *  - en el dominio propio (CUSTOM_DOMAINS con premium.zza.test=zza-pruebas:premium en el servidor Y en este proceso) una ruta vieja
 *    (/categoria/x, /p/<id> inexistente) muestra esa misma 404, no la de ActivoPOS;
 *  - activopos.com (sin dominio propio) conserva la 404 de ActivoPOS.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const HOST = 'premium.zza.test'
const MAPEADO = (process.env.CUSTOM_DOMAINS ?? '').includes(`${HOST}=zza-pruebas:premium`)
const CABECERA = { 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https' }
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 90_000 })

let bid = 0
let slug = ''
let previo = { plantilla: '', telefono: '', color: '', nombre: '' }
let ocultoId = 0
const q = (query: string): string => sql(query.replace(/@BID/g, String(bid)))
const NOMBRE = 'ZZ Tienda Pruebas 404'
const COLOR = '#1F7A4D'

const noindex = (res: APIResponse, html: string): boolean => /noindex/i.test(html) || /noindex/i.test(res.headers()['x-robots-tag'] ?? '')

test.beforeAll(() => {
  const b = ensureOwnBusinessA()
  bid = b.businessId; slug = b.slug
  previo = {
    plantilla: q('SELECT catalog_template FROM businesses WHERE id=@BID'), telefono: q('SELECT COALESCE(phone,\'\') FROM businesses WHERE id=@BID'),
    color: q('SELECT COALESCE(theme_color,\'\') FROM businesses WHERE id=@BID'), nombre: q('SELECT name FROM businesses WHERE id=@BID'),
  }
  q("DELETE FROM products WHERE business_id=@BID AND name LIKE 'ZZ4 %'")
  q("DELETE FROM categories WHERE business_id=@BID AND name LIKE 'ZZ4 %'")
  q(`UPDATE businesses SET catalog_template='premium', catalog_active=1, phone='584141234567', theme_color='${COLOR}', name='${NOMBRE}' WHERE id=@BID`)
  q("INSERT INTO categories (business_id,name,sort_order,active) VALUES (@BID,'ZZ4 Bicis',1,1),(@BID,'ZZ4 Cascos',2,1)")
  const bicis = Number(q("SELECT id FROM categories WHERE business_id=@BID AND name='ZZ4 Bicis'"))
  const cascos = Number(q("SELECT id FROM categories WHERE business_id=@BID AND name='ZZ4 Cascos'"))
  const fila = (nombre: string, cat: number, vis: string, destacado: number): string =>
    `(@BID,'${nombre}',${cat},'[]',10,'unit','simple',1,1,1,'${vis}',1,'in_stock',${destacado},NOW(3))`
  // 3 cascos (uno oculto = "el producto que ya no está") + 7 bicis: los sugeridos de un casco oculto arrancan por cascos.
  q(`INSERT INTO products (business_id,name,category_id,images,price_per_unit_usd,sale_mode,product_type,active,available_in_pos,show_in_catalog,catalog_visibility,is_available,availability,is_featured,updated_at) VALUES
     ${[fila('ZZ4 Casco oculto', cascos, 'hidden', 0), fila('ZZ4 Casco A', cascos, 'visible', 0), fila('ZZ4 Casco B', cascos, 'visible', 0),
        ...[1, 2, 3, 4, 5, 6, 7].map(n => fila(`ZZ4 Bici ${n}`, bicis, 'visible', 1))].join(',')}`)
  ocultoId = Number(q("SELECT id FROM products WHERE business_id=@BID AND name='ZZ4 Casco oculto'"))
})

test.afterAll(() => {
  q("DELETE FROM products WHERE business_id=@BID AND name LIKE 'ZZ4 %'")
  q("DELETE FROM categories WHERE business_id=@BID AND name LIKE 'ZZ4 %'")
  q(`UPDATE businesses SET catalog_template='${previo.plantilla}', phone=NULLIF('${previo.telefono}',''), theme_color=NULLIF('${previo.color}',''), name='${previo.nombre.replace(/'/g, "''")}' WHERE id=@BID`)
})

test('producto inexistente: 404 real, noindex y con la marca de la tienda', async ({ page, request }) => {
  const url = `/catalogo-premium/${slug}/p/99999999`
  const res = await request.get(url)
  expect(res.status()).toBe(404)
  expect(noindex(res, await res.text())).toBe(true)

  await page.goto(url)
  await expect(page).toHaveTitle(`Producto no encontrado | ${NOMBRE}`)  // termina en el negocio, no en "| ActivoPOS"
  const tienda = page.getByTestId('tienda-404')
  await expect(tienda.getByRole('heading', { level: 1, name: 'Este producto ya no está disponible' })).toBeVisible()
  await expect(tienda.locator('header')).toContainText(NOMBRE)               // encabezado del tenant
  await expect(tienda.locator('footer')).toContainText(NOMBRE)               // pie del tenant
  await expect(page.getByText('cerró su caja')).toHaveCount(0)               // no es la 404 de ActivoPOS
  expect(await tienda.evaluate(e => getComputedStyle(e).getPropertyValue('--biz-color').trim().toLowerCase())).toBe(COLOR.toLowerCase())
})

test('ruta inexistente de la tienda (/categoria/x, /otra/cosa): 404 con título del negocio', async ({ page, request }) => {
  for (const [ruta, titulo] of [['categoria/x', 'Categoría no encontrada'], ['otra/cosa', 'Página no encontrada'], ['no-existe', 'Página no encontrada']]) {
    const url = `/catalogo-premium/${slug}/${ruta}`
    expect((await request.get(url)).status(), url).toBe(404)
    await page.goto(url)
    await expect(page, url).toHaveTitle(`${titulo} | ${NOMBRE}`)
    await expect(page.getByTestId('tienda-404'), url).toBeVisible()
  }
})

test('buscador, sugeridos, Ir a la tienda y WhatsApp', async ({ page }) => {
  await page.goto(`/catalogo-premium/${slug}/p/99999999`)
  const buscador = page.getByRole('search')
  await expect(buscador.locator('input[name="buscar"]')).toBeVisible()
  await expect(buscador).toHaveAttribute('action', new RegExp(`/catalogo-premium/${slug}/productos$`))
  await expect(page.getByTestId('tienda-404-sugeridos').locator('article')).toHaveCount(6)
  await expect(page.getByTestId('tienda-404-ir')).toHaveAttribute('href', `/catalogo-premium/${slug}`)
  await expect(page.getByTestId('tienda-404-whatsapp')).toHaveAttribute('href', /^https:\/\/wa\.me\/584141234567\?text=/)

  await buscador.locator('input[name="buscar"]').fill('casco')
  await buscador.locator('input[name="buscar"]').press('Enter')
  await expect(page).toHaveURL(new RegExp(`/catalogo-premium/${slug}/productos\\?buscar=casco`))
})

test('producto oculto que existe: 404 y los sugeridos arrancan por su categoría', async ({ page, request }) => {
  const url = `/catalogo-premium/${slug}/p/${ocultoId}`
  expect((await request.get(url)).status()).toBe(404)
  await page.goto(url)
  const tarjetas = page.getByTestId('tienda-404-sugeridos').locator('article')
  await expect(tarjetas).toHaveCount(6)
  const nombres = (await tarjetas.allInnerTexts()).map(t => t.replace(/\s+/g, ' '))
  // Los dos cascos visibles van primero (misma categoría); el oculto nunca se sugiere.
  expect(nombres.slice(0, 2).join('|')).toMatch(/ZZ4 Casco/)
  expect(nombres.join('|')).not.toContain('Casco oculto')
  await expect(page.getByRole('heading', { level: 2, name: 'Más de esta categoría' })).toBeVisible()
})

test('dominio propio: ruta vieja y producto inexistente muestran la 404 de la tienda', async ({ browser }) => {
  test.skip(!MAPEADO, `sin CUSTOM_DOMAINS="${HOST}=zza-pruebas:premium" en el servidor y en este proceso`)
  const ctx = await browser.newContext({ baseURL: BASE, extraHTTPHeaders: CABECERA })
  const page = await ctx.newPage()
  for (const ruta of ['/categoria/ruedas-viejas', '/p/99999999', `/p/${ocultoId}`]) {
    const res = await page.goto(ruta)
    expect(res?.status(), ruta).toBe(404)
    const tienda = page.getByTestId('tienda-404')
    await expect(tienda.getByRole('heading', { level: 1, name: 'Este producto ya no está disponible' }), ruta).toBeVisible()
    await expect(tienda.locator('header'), ruta).toContainText(NOMBRE)
    await expect(page.getByText('cerró su caja'), ruta).toHaveCount(0)
    await expect(page, ruta).toHaveTitle(new RegExp(`^(Página|Categoría|Producto) no encontrad[ao] \\| ${NOMBRE}$`))   // negocio del dominio, no ActivoPOS
    await expect(page.locator('meta[name="robots"][content*="noindex"]').first(), ruta).toHaveCount(1)
    await expect(tienda.getByTestId('tienda-404-ir'), ruta).toHaveAttribute('href', '/')   // dominio propio: ruta limpia
  }
  await ctx.close()
})

test('activopos.com (sin dominio propio): la 404 de ActivoPOS no cambia', async ({ request }) => {
  const res = await request.get('/ruta-que-no-existe-zz')
  expect(res.status()).toBe(404)
  const html = await res.text()
  expect(html).toContain('cerró su caja')
  expect(html).not.toContain('Este producto ya no está disponible')
  expect(html).toContain('<title>Página no encontrada | ActivoPOS</title>')
})
