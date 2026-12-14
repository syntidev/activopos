import { test, type Page } from '@playwright/test'
import { expect } from './helpers/expect'
import { sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'

/**
 * Antesala "Se levanta el telón" (L0b 200K). El servidor y la prueba van con LAS MISMAS variables:
 *   EVENTO_200K_ANTESALA / EVENTO_200K_REVELACION. Se corre tres veces: encendida con fecha futura,
 *   encendida con fecha vencida y apagada. TEST_DB = la base temporal del servidor.
 */
const BID = ensureOwnBusinessA({ guardarEnv: false }).businessId
const ENCENDIDA = process.env.EVENTO_200K_ANTESALA === '1'
const FECHA = Date.parse(process.env.EVENTO_200K_REVELACION ?? '')
const CON_CUENTA = FECHA > Date.now()
const DIR = '.doc/evento-200k/capturas/L0b'
/** Nada del maillot puede salir a la red: ni archivos, ni los componentes del kit. */
const MAILLOT = /maillot|boceto|\.pdf|kit-200k|\/uploads\//i

let slug = ''
let antes: string[] = []

// Página pública: sin sesión (el config trae una guardada que aquí no hace falta).
test.use({ storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

test.beforeAll(() => {
  slug = sql(`SELECT catalog_slug FROM businesses WHERE id=${BID}`)
  antes = sql(`SELECT CONCAT_WS('|', catalog_active, IFNULL(HEX(phone),''), IFNULL(HEX(kit200k_config),'')) FROM businesses WHERE id=${BID}`).split('|')
  const config = JSON.stringify({ nombre_evento: 'ZZ Gran Fondo', fecha_texto: '8 de septiembre', badge_hero: '', seo_title: '', seo_description: '', activo: true, mostrar_en_header: true })
  sql(`UPDATE businesses SET catalog_active=1, phone='0414-0000000', kit200k_config='${config}', evento_enabled=1 WHERE id=${BID}`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (${BID},'${slug}','ZZ Gran Fondo',2027,'2027-09-08',NOW(3))`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZ Antesala Kit'`)
  sql(`INSERT INTO products (business_id,name,images,price_per_unit_usd,sale_mode,product_type,active,updated_at) VALUES (${BID},'ZZ Antesala Kit','[]',50,'unit','combo',1,NOW(3))`)
})

test.afterAll(() => {
  const [catalog, phone = '', config = ''] = antes
  // CONVERT: MySQL no acepta texto binario en una columna JSON (MariaDB sí).
  const valor = (hex: string): string => (hex.trim() ? `CONVERT(UNHEX('${hex.trim()}') USING utf8mb4)` : 'NULL')
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZ Antesala Kit'`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0, catalog_active=${catalog}, phone=${valor(phone)}, kit200k_config=${valor(config)} WHERE id=${BID}`)
})

const pedidos = (page: Page): string[] => {
  const urls: string[] = []
  page.on('request', r => urls.push(r.url()))
  return urls
}

/** Espera a que terminen las entradas escalonadas (1,2 s de retraso + 1 s). */
const asentar = (page: Page) => page.waitForTimeout(2600)

test.describe('antesala encendida', () => {
  test.skip(!ENCENDIDA, 'el servidor va sin EVENTO_200K_ANTESALA')

  for (const [ancho, alto] of [[390, 844], [1440, 900], [375, 667], [320, 568], [768, 1024], [1024, 768], [1280, 800], [740, 360], [844, 390]]) {
    test(`telón, 200K, ${CON_CUENTA ? 'cuenta regresiva' : '"Muy pronto"'} y 3 botones a ${ancho}×${alto}`, async ({ page }) => {
      const red = pedidos(page)
      await page.setViewportSize({ width: ancho, height: alto })
      await page.goto(`/evento/${slug}`, { waitUntil: 'networkidle' })
      await asentar(page)

      await expect(page.locator('[data-telon]')).toHaveCount(2)
      await expect(page.getByRole('heading', { level: 1, name: '200K' })).toBeVisible()
      if (CON_CUENTA) {
        const reloj = page.getByRole('timer')
        await expect(reloj).toContainText('días', { ignoreCase: true })
        const primero = await reloj.innerText()
        await expect.poll(() => reloj.innerText(), { timeout: 3000 }).not.toBe(primero)
      } else {
        await expect(page.getByText('Muy pronto', { exact: true })).toBeVisible()
        await expect(page.getByRole('timer')).toHaveCount(0)
      }

      const avisar = page.getByRole('link', { name: 'Avísame cuando se revele' })
      const reservar = page.getByRole('link', { name: 'Reserva tu cupo' })
      const patrocinar = page.getByRole('link', { name: 'Sé patrocinante fundador' })
      await expect(avisar).toHaveAttribute('href', /^https:\/\/wa\.me\/584140000000\?text=Hola%2C%20av/)
      await expect(patrocinar).toHaveAttribute('href', `https://wa.me/584140000000?text=${encodeURIComponent('Quiero ser patrocinante fundador del 200K VDV 2027')}`)
      await expect(reservar).toHaveAttribute('href', `/evento/${slug}/kit`)

      // Nada se pisa ni se sale: texto bajo la bambalina, botones sobre el pie, sin desborde lateral.
      const cajas = await Promise.all([page.getByText('OnBike Margarita presenta'), avisar, reservar, page.locator('p', { has: patrocinar })].map(l => l.boundingBox()))
      const [presenta, a, r, pie] = cajas.map(c => c!)
      expect(presenta.y, 'arriba').toBeGreaterThanOrEqual(alto * 0.08)
      expect(Math.max(a.y + a.height, r.y + r.height), 'botones sobre el pie').toBeLessThanOrEqual(pie.y)
      expect(a.height, 'área de toque').toBeGreaterThanOrEqual(44)
      expect(r.height, 'área de toque').toBeGreaterThanOrEqual(44)
      expect(pie.y + pie.height, 'pie dentro').toBeLessThanOrEqual(alto)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

      expect(red.filter(u => MAILLOT.test(u)), 'peticiones del maillot').toEqual([])
      await page.screenshot({ path: `${DIR}/antesala${CON_CUENTA ? '' : '-muy-pronto'}-${ancho}x${alto}.png` })
    })
  }

  test('tocar el telón: se asoma, no abre, "Todavía no… paciencia"', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/evento/${slug}`, { waitUntil: 'networkidle' })
    await asentar(page)
    await page.mouse.click(15, 420)
    await expect(page.getByRole('status')).toHaveText('Todavía no… paciencia')
    await page.waitForTimeout(450)
    await page.screenshot({ path: `${DIR}/toque-390x844.png` })
    await expect(page.getByRole('status')).toHaveText('', { timeout: 4000 })
    await expect(page.locator('[data-telon]')).toHaveCount(2)
    await expect(page).toHaveURL(new RegExp(`/evento/${slug}$`))
  })

  test('con la venta del kit pausada el telón sigue en pie', async ({ page }) => {
    const guardada = sql(`SELECT HEX(kit200k_config) FROM businesses WHERE id=${BID}`)
    sql(`UPDATE businesses SET kit200k_config=NULL WHERE id=${BID}`)
    expect((await page.goto(`/evento/${slug}`))?.status()).toBe(200)
    await expect(page.locator('[data-telon]')).toHaveCount(2)
    sql(`UPDATE businesses SET kit200k_config=CONVERT(UNHEX('${guardada}') USING utf8mb4) WHERE id=${BID}`)
  })

  test('con movimiento reducido: todo visible, sin polvo', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`/evento/${slug}`, { waitUntil: 'networkidle' })
    await expect(page.locator('canvas')).toBeHidden()
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('opacity', '1')
  })

  test('SEO y redes: título, noindex e imagen 1200×630 que carga', async ({ page, request }) => {
    await page.goto(`/evento/${slug}`)
    await expect(page).toHaveTitle('200K · Gran Fondo Virgen del Valle 2027 · Muy pronto')
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow')
    await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute('content', '1200')
    await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute('content', '630')
    const og = await page.locator('meta[property="og:image"]').getAttribute('content')
    expect(og).toMatch(/^https?:\/\/[^/]+\/_next\/static\/media\/og-antesala\./)
    const res = await request.get(new URL(og!).pathname)
    expect([res.status(), res.headers()['content-type']]).toEqual([200, 'image/jpeg'])
  })

  test('rendimiento: LCP < 2,5 s en teléfono de gama media con 4G', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await page.goto(`/evento/${slug}`, { waitUntil: 'load' })
    const lcp = await page.evaluate(() => new Promise<number>(listo => {
      let ultimo = 0
      new PerformanceObserver(l => { for (const e of l.getEntries()) ultimo = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
      setTimeout(() => listo(ultimo), 3500)
    }))
    console.log(`LCP ${Math.round(lcp)} ms`)
    expect(lcp).toBeGreaterThan(0)
    expect(lcp).toBeLessThan(2500)
  })
})

test.describe('antesala apagada', () => {
  test.skip(ENCENDIDA, 'el servidor va con EVENTO_200K_ANTESALA=1')

  test('sin la variable sale la portada normal', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/evento/${slug}`)
    await expect(page.getByRole('heading', { level: 1, name: 'ZZ Gran Fondo' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Reserva tu kit' })).toBeVisible()
    await expect(page.locator('[data-telon]')).toHaveCount(0)
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index, follow')
    await page.screenshot({ path: `${DIR}/apagada-390x844.png` })
  })
})
