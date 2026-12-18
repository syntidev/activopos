import { test, expect, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { zzbAdminId, zzbId } from './helpers/own-business-carta'

/**
 * Portada premium: tarjetas de deporte con foto, Marcas y encabezados. SOLO negocio de pruebas 217,
 * contra una base temporal (TEST_DB=activopos_deportes_tmp) y el servidor apuntando a la misma:
 * el spec reescribe descripciones y fotos de los productos del 217.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3105'
const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
const ADMIN_ID = zzbAdminId() // admin de zzb-pruebas (antes el 162 fijo)
const HOME = '/catalogo-premium/zzb-pruebas'
const OUT = path.join(__dirname, '..', '.doc', 'portada-deportes')
const STORAGE = path.join(__dirname, '..', 'storage', 'tenants', String(BIZ), 'zzdep')
const URL_BASE = `/storage/tenants/${BIZ}/zzdep`
const ANCHOS = [375, 768, 1024, 1280]
const SPORTS = ['running', 'ciclismo', 'natacion', 'triatlon', 'outdoor']

sharp.cache(false)
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

async function sesion(page: Page, role = 'admin'): Promise<void> {
  const token = await new SignJWT({ userId: ADMIN_ID, businessId: BIZ, role, name: 'Admin pruebas' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  // En producción /storage lo sirve nginx; `next start` no ve archivos creados después de arrancar.
  await page.route('**/storage/tenants/**', route => {
    const archivo = path.join(__dirname, '..', ...new URL(route.request().url()).pathname.split('/').filter(Boolean))
    return fs.existsSync(archivo) ? route.fulfill({ body: fs.readFileSync(archivo), contentType: 'image/webp' }) : route.fulfill({ status: 404 })
  })
}

async function imagen(nombre: string, w: number, h: number, fondo: string, forma: string): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${fondo}"/>${forma}</svg>`
  await sharp(Buffer.from(svg)).webp().toFile(path.join(STORAGE, `${nombre}.webp`))
  return `${URL_BASE}/${nombre}.webp`
}

const escena = (nombre: string, color: string): Promise<string> =>
  imagen(nombre, 900, 1200, color, '<circle cx="450" cy="440" r="250" fill="#f2c14e"/><path d="M0 900 L300 640 L520 860 L720 700 L900 880 L900 1200 L0 1200Z" fill="#14213d"/>')

const logo = (nombre: string, w: number, h: number, fondo: string, tinta: string, texto: string): Promise<string> =>
  imagen(nombre, w, h, fondo, `<text x="50%" y="62%" text-anchor="middle" font-family="Arial" font-weight="700" font-size="${Math.min(h * 0.45, w / texto.length * 1.4)}" fill="${tinta}">${texto}</text>`)

/** Las tarjetas de la portada, en orden. */
const tarjetas = (page: Page) => page.getByRole('region', { name: '¿Qué practicas?' }).getByRole('link')
const tarjeta = (page: Page, nombre: string) => tarjetas(page).filter({ hasText: nombre })

async function sinDesborde(page: Page): Promise<void> {
  const sobra = await page.evaluate(() => Array.from(document.querySelectorAll('html, body, body > div, main'))
    .map(el => el.scrollWidth - el.clientWidth).filter(d => d > 0))
  expect(sobra).toEqual([])
}

async function abrir(page: Page): Promise<void> {
  await page.goto(HOME)
  await expect(tarjeta(page, 'Running')).toBeVisible()
}

test.beforeAll(async () => {
  if (!process.env.TEST_DB?.endsWith('_tmp')) throw new Error('Este spec solo corre contra una base temporal (TEST_DB=..._tmp)')
  fs.mkdirSync(OUT, { recursive: true })
  fs.mkdirSync(STORAGE, { recursive: true })

  const [running, rotada, ciclismoAuto, ciclismoPropia, tri, out, oculta] = await Promise.all([
    escena('running', '#8d2f23'), escena('otra', '#555555'), escena('ciclismo-auto', '#2f6b3a'),
    escena('ciclismo-propia', '#274c77'), escena('triatlon', '#5a3d7a'), escena('outdoor', '#6b5b2e'), escena('nautica', '#000000'),
  ])

  sql(`UPDATE businesses SET catalog_template='premium', catalog_active=1, active=1, subscription_active=1, subscription_expires_at=NULL,
       catalog_deportes_fotos=JSON_OBJECT('ciclismo','${ciclismoPropia}') WHERE id=${BIZ}`)
  sql(`UPDATE products SET description=NULL, images=NULL, is_featured=0, active=1, available_in_pos=1, catalog_visibility='visible' WHERE business_id=${BIZ}`)

  const ids = sql(`SELECT id FROM products WHERE business_id=${BIZ} ORDER BY id LIMIT 12`).split('\n').map(Number)
  const poner = (i: number, deportes: string, fotos: string[], extra = ''): void => {
    sql(`UPDATE products SET description='Producto de prueba.\\nDeportes: ${deportes}', images='${JSON.stringify(fotos)}'${extra} WHERE id=${ids[i]} AND business_id=${BIZ}`)
  }
  poner(0, 'Running', [running], ', is_featured=1')
  poner(1, 'Running', [rotada, rotada])           // más fotos, pero no es destacado: no debe ganar
  poner(2, 'Ciclismo', [ciclismoAuto], ', is_featured=1')
  poner(3, 'Natación', [])                        // sin ninguna foto: color de marca
  poner(4, 'Triatlón', [tri], `, catalog_visibility='on_request'`)
  poner(5, 'Outdoor', [out], ', is_featured=1')
  poner(6, 'Náutica', [oculta], `, catalog_visibility='hidden'`)
  poner(7, 'Ciclismo, Running', [])
  poner(8, 'Ciclismo', [])
  // Un deporte solo sale con 3 productos o más: se completan tres y Ecuestre queda por debajo.
  poner(9, 'Natación, Triatlón, Outdoor', [])
  poner(10, 'Natación, Triatlón, Outdoor', [])
  poner(11, 'Ecuestre', [])

  sql(`DELETE FROM brands WHERE business_id=${BIZ}`)
  const marcas: [string, string | null][] = [
    ['Garmin',  await logo('m-garmin', 800, 220, '#ffffff', '#000000', 'GARMIN')],
    ['KASK',    await logo('m-kask', 900, 260, '#ffffff', '#111111', 'KASK')],
    ['Safetti', await logo('m-safetti', 500, 500, '#111111', '#ffffff', 'SAFETTI')],
    ['Oakley',  await logo('m-oakley', 600, 300, '#ffffff', '#c1121f', 'OAKLEY')],
    ['Shimano', await logo('m-shimano', 700, 200, '#ffffff', '#1d4ed8', 'SHIMANO')],
    ['Zafeti',  null],
    ['Maxxis',  await logo('m-maxxis', 400, 400, '#f97316', '#ffffff', 'MAXXIS')],
    ['Giro',    await logo('m-giro', 300, 500, '#ffffff', '#000000', 'GIRO')],
  ]
  marcas.forEach(([nombre, img], i) => {
    sql(`INSERT INTO brands (business_id, name, image_url, search_term, \`order\`, visible, created_at)
         VALUES (${BIZ}, '${nombre}', ${img ? `'${img}'` : 'NULL'}, '${nombre}', ${i}, 1, NOW())`)
  })
})

test.afterAll(() => {
  // Windows: el servidor puede tener un archivo abierto un instante; las sobras no importan.
  try { fs.rmSync(STORAGE, { recursive: true, force: true, maxRetries: 5 }) } catch { /* se borra a mano */ }
})

test('solo salen los deportes con productos visibles, en orden fijo y con su contador', async ({ page }) => {
  await sesion(page)
  await abrir(page)
  await expect(tarjetas(page).locator('span > span:first-child')).toHaveText(['Running', 'Ciclismo', 'Natación', 'Triatlón', 'Outdoor'])
  await expect(tarjeta(page, 'Náutica')).toHaveCount(0)
  await expect(tarjeta(page, 'Running')).toContainText('3 productos')
  await expect(tarjeta(page, 'Outdoor')).toContainText('3 productos')
  await expect(tarjeta(page, 'Ecuestre')).toHaveCount(0)
})

test('cada tarjeta navega a /productos?deporte= con el filtro aplicado', async ({ page }) => {
  await sesion(page)
  for (const slug of SPORTS) {
    await abrir(page)
    await tarjetas(page).and(page.locator(`[href$="deporte=${slug}"]`)).click()
    await expect(page).toHaveURL(new RegExp(`/productos\\?deporte=${slug}`))
    await expect(page.getByRole('group', { name: '¿Qué practicas?' }).locator('button[aria-pressed="true"]')).toHaveCount(1)
  }
})

test('foto: propia > automática > color de marca', async ({ page }) => {
  await sesion(page)
  await abrir(page)
  await expect(tarjeta(page, 'Ciclismo').locator('img')).toHaveAttribute('src', `${URL_BASE}/ciclismo-propia.webp`)
  await expect(tarjeta(page, 'Running').locator('img')).toHaveAttribute('src', `${URL_BASE}/running.webp`)
  await expect(tarjeta(page, 'Natación').locator('img')).toHaveCount(0)
  expect(await tarjeta(page, 'Natación').evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  // La variante chica se generó junto al original.
  const srcset = await tarjeta(page, 'Running').locator('img').getAttribute('srcset')
  expect(srcset).toContain('_w480.webp 480w')
  expect(fs.existsSync(path.join(STORAGE, 'running_w480.webp'))).toBe(true)

  // Al quitar la propia vuelve la automática, y no se toca ningún otro ajuste.
  const antes = sql(`SELECT IFNULL(settings,'') FROM businesses WHERE id=${BIZ}`)
  const res = await page.request.patch('/api/config/catalog/deportes-fotos', { data: { deporte: 'ciclismo', image_url: null } })
  expect(res.status(), await res.text()).toBe(200)
  await abrir(page)
  await expect(tarjeta(page, 'Ciclismo').locator('img')).toHaveAttribute('src', `${URL_BASE}/ciclismo-auto.webp`)
  expect(sql(`SELECT IFNULL(settings,'') FROM businesses WHERE id=${BIZ}`)).toBe(antes)
})

test('guardar la foto de un deporte exige sesión admin y rutas propias', async ({ page }) => {
  const data = { deporte: 'running', image_url: `${URL_BASE}/otra.webp` }
  const api = '/api/config/catalog/deportes-fotos'
  // Sin sesión el middleware corta antes que la API (igual que en todo /api protegido): redirige a /login.
  const anonimo = await page.request.patch(api, { data, maxRedirects: 0 })
  expect(anonimo.status()).toBe(307)
  expect(anonimo.headers().location).toContain('/login')
  await sesion(page, 'cashier')
  expect((await page.request.patch(api, { data })).status()).toBe(403)
  await sesion(page)
  expect((await page.request.patch(api, { data: { ...data, image_url: '/storage/tenants/33/landing/x.webp' } })).status()).toBe(400)
  expect((await page.request.patch(api, { data: { ...data, image_url: 'https://externa.test/x.webp' } })).status()).toBe(400)
  expect((await page.request.patch(api, { data: { ...data, business_id: 33 } })).status()).toBe(400)
  expect(sql(`SELECT JSON_CONTAINS_PATH(IFNULL(catalog_deportes_fotos,'{}'),'one','$.running') FROM businesses WHERE id=${BIZ}`)).toBe('0')
})

test('dos guardados a la vez no se pisan; fuera de premium no hay fotos por deporte', async ({ page }) => {
  await sesion(page)
  const api = '/api/config/catalog/deportes-fotos'
  const image_url = `${URL_BASE}/otra.webp`
  const slugs = ['running', 'outdoor', 'triatlon']
  const guardar = (url: string | null) => Promise.all(slugs.map(deporte => page.request.patch(api, { data: { deporte, image_url: url } })))
  const guardadas = () => sql(`SELECT JSON_CONTAINS_PATH(catalog_deportes_fotos,'all','$.running','$.outdoor','$.triatlon') FROM businesses WHERE id=${BIZ}`)

  for (const r of await guardar(image_url)) expect(r.status()).toBe(200)
  expect(guardadas()).toBe('1')
  for (const r of await guardar(null)) expect(r.status()).toBe(200)
  expect(sql(`SELECT JSON_CONTAINS_PATH(catalog_deportes_fotos,'one','$.running','$.outdoor','$.triatlon') FROM businesses WHERE id=${BIZ}`)).toBe('0')

  sql(`UPDATE businesses SET catalog_template='generic' WHERE id=${BIZ}`)
  try {
    expect((await (await page.request.get(api)).json()).deportes).toEqual([])
    expect((await page.request.patch(api, { data: { deporte: 'running', image_url } })).status()).toBe(403)
  } finally {
    sql(`UPDATE businesses SET catalog_template='premium' WHERE id=${BIZ}`)
  }
})

test('el formulario sube una foto y la portada la usa', async ({ page }) => {
  await sesion(page)
  await page.goto('/configuracion')
  await page.getByRole('button', { name: 'Landing', exact: true }).click()
  const titulo = page.getByRole('heading', { name: /Fotos de ¿Qué practicas/ })
  await expect(titulo).toBeVisible()
  const archivo = path.join(STORAGE, 'subida.jpg')
  await sharp(path.join(STORAGE, 'otra.webp')).jpeg().toFile(archivo)
  const [selector] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: /Subir imagen: Natación/ }).click(),
  ])
  await selector.setFiles(archivo)
  await expect(page.getByRole('button', { name: /Quitar imagen: Natación/ })).toBeVisible()
  const guardada = sql(`SELECT JSON_UNQUOTE(JSON_EXTRACT(catalog_deportes_fotos,'$.natacion')) FROM businesses WHERE id=${BIZ}`)
  expect(guardada).toContain(`/storage/tenants/${BIZ}/landing/`)
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 2000 })
    await titulo.scrollIntoViewIfNeeded()
    await sinDesborde(page)
    await titulo.locator('..').screenshot({ path: path.join(OUT, `formulario-${width}.png`), animations: 'disabled' })
  }
  await abrir(page)
  await expect(tarjeta(page, 'Natación').locator('img')).toHaveAttribute('src', guardada)
})

test('sin desborde horizontal; columnas por tamaño y logos del mismo tamaño', async ({ page }) => {
  // Para las capturas: Natación vuelve a quedar sin ninguna foto (color de marca).
  sql(`UPDATE businesses SET catalog_deportes_fotos=JSON_REMOVE(catalog_deportes_fotos,'$.natacion') WHERE id=${BIZ}`)
  await sesion(page)
  for (const width of ANCHOS) {
    await page.setViewportSize({ width, height: 2400 })
    await abrir(page)
    await page.waitForFunction(() => Array.from(document.images)
      // Solo las que están a la vista: las de más allá del borde son lazy y es correcto que no bajen.
      .filter(i => i.src.includes('/zzdep/') && i.getBoundingClientRect().left < innerWidth && i.getBoundingClientRect().top < innerHeight)
      .every(i => i.complete && i.naturalWidth > 0))
    await sinDesborde(page)

    const primera = await tarjetas(page).first().boundingBox()
    expect(primera!.width / primera!.height).toBeCloseTo(3 / 4, 1)
    if (width < 1024) {
      // Teléfono: dos enteras y media; tableta: tres y media.
      const cortada = await tarjetas(page).nth(width < 768 ? 2 : 3).boundingBox()
      const asoma = (width - cortada!.x) / cortada!.width
      expect(asoma, String(width)).toBeGreaterThan(0.3)
      expect(asoma, String(width)).toBeLessThan(0.7)
    } else {
      const cuarta = await tarjetas(page).nth(3).boundingBox()
      expect(cuarta!.x + cuarta!.width, String(width)).toBeLessThanOrEqual(width)
      expect((await tarjetas(page).nth(4).boundingBox())!.x, String(width)).toBeGreaterThanOrEqual(width - 32)
    }

    const circulos = await page.locator('#marcas a > span:first-child').evaluateAll(els => els.map(el => {
      const r = el.getBoundingClientRect()
      return `${Math.round(r.width)}x${Math.round(r.height)}`
    }))
    expect(new Set(circulos).size, circulos.join()).toBe(1)

    // La fila de productos alinea con el título.
    const titulo = await page.getByRole('heading', { name: 'Productos Destacados' }).boundingBox()
    const card = await page.locator('[data-section="featured"] [class*="shelfCard"]').first().boundingBox()
    expect(Math.abs(card!.x - titulo!.x), String(width)).toBeLessThanOrEqual(1)

    await page.screenshot({ path: path.join(OUT, `portada-${width}.png`), animations: 'disabled' })
  }
})

test('escritorio: el carrusel se maneja con teclado y flechas', async ({ page }) => {
  await sesion(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await abrir(page)
  const pista = tarjetas(page).first().locator('..')
  const desplazado = (): Promise<number> => pista.evaluate(el => el.scrollLeft)
  const siguiente = page.getByRole('button', { name: 'Ver más deportes' })
  const anterior = page.getByRole('button', { name: 'Ver deportes anteriores' })
  await expect(anterior).toBeDisabled()

  await tarjetas(page).first().focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect.poll(desplazado).toBeGreaterThan(0)

  await pista.evaluate(el => el.scrollTo({ left: 0, behavior: 'instant' }))
  await tarjetas(page).first().focus()
  for (let i = 0; i < SPORTS.length - 1; i++) await page.keyboard.press('Tab')
  await expect(tarjetas(page).last()).toBeFocused()
  await expect(tarjetas(page).last()).toBeInViewport({ ratio: 0.9 })

  await expect(anterior).toBeEnabled()
  await anterior.click()
  await expect.poll(desplazado).toBe(0)
  await siguiente.click()
  await expect.poll(desplazado).toBeGreaterThan(0)

  // Al llegar al final con teclado el foco se queda en la flecha.
  await siguiente.focus()
  await expect.poll(async () => { await page.keyboard.press('Enter'); return siguiente.getAttribute('aria-disabled') }).toBe('true')
  await expect(siguiente).toBeFocused()
})
