import { test, expect, type Browser, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { ownBusinessId } from './helpers/own-business'
import { login } from './helpers/restaurante-kds'
import ruta from '../src/data/ruta-vdv-2027.json'

/**
 * La Ruta (L1c): scroll = pedalear. Dos pasadas contra el mismo servidor temporal (TEST_DB):
 *   sin EVENTO_200K_ANTESALA   → ruta pública, progreso, estaciones, barra de puntos, movimiento reducido
 *   con EVENTO_200K_ANTESALA=1 → la ruta solo existe con enlace de vista previa
 */
const BID = ownBusinessId()
const ENCENDIDA = process.env.EVENTO_200K_ANTESALA === '1'
const DIR = '.doc/evento-200k/capturas/L1c'
const ANCHOS = [[390, 844], [768, 1024], [1280, 900]] as const
const REFERENCIAL = /ejemplo/i.test(ruta.creador)

// numero, nombre, km, lugar, servicios, cuántas marcas (la primera es la principal)
const PUNTOS: [number, string, number, string, string[], number][] = [
  [1, 'ZZ Pampatar', 28, 'Pampatar', ['agua', 'gel', 'mecanica'], 10],
  [2, 'ZZ Porlamar', 55, 'Porlamar', ['agua', 'isotonico'], 0],
  [3, 'ZZ La Asunción', 82, 'La Asunción', ['agua', 'fruta', 'medico'], 1],
  [4, 'ZZ Playa El Agua', 110, 'Playa El Agua', ['agua', 'isotonico', 'fruta', 'gel'], 3],
  [5, 'ZZ Juangriego', 138, 'Juangriego', ['agua', 'bano'], 0],
  [6, 'ZZ Macanao', 165, 'San Francisco de Macanao', ['agua', 'isotonico', 'fruta', 'mecanica', 'medico'], 2],
  [7, 'ZZ Boca de Pozo', 190, 'Boca de Pozo', ['agua', 'fruta'], 5],
]

let slug = ''
let eventoId = 0
let antes: string[] = []

test.describe.configure({ mode: 'serial', timeout: 180_000 })

const fijarTema = (tema: 'clasico' | 'vdv2027'): void => { sql(`UPDATE eventos SET tema='${tema}' WHERE id=${eventoId}`) }

test.beforeAll(() => {
  slug = sql(`SELECT catalog_slug FROM businesses WHERE id=${BID}`)
  antes = sql(`SELECT CONCAT_WS('|', catalog_active, IFNULL(HEX(phone),''), evento_enabled) FROM businesses WHERE id=${BID}`).split('|')
  sql(`UPDATE businesses SET catalog_active=1, phone='0414-0000000', evento_enabled=1 WHERE id=${BID}`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,tema,cifras,updated_at) VALUES (${BID},'${slug}','ZZ Gran Fondo',2027,'2027-09-08','vdv2027','{"kilometros":200}',NOW(3))`)
  eventoId = Number(sql(`SELECT id FROM eventos WHERE business_id=${BID}`))
  for (let i = 1; i <= 10; i++) {
    sql(`INSERT INTO patrocinios (business_id,evento_id,empresa,contacto_nombre,telefono,estado,modalidad,precio_usd,publicado_organizador,publicado_hasta,updated_at) VALUES (${BID},${eventoId},'ZZ Marca ${i}','A','04140000000','activo','temporada',100,1,'2099-01-01',NOW(3))`)
  }
  const ids = sql(`SELECT GROUP_CONCAT(id ORDER BY id) FROM patrocinios WHERE evento_id=${eventoId}`).split(',').map(Number)
  for (const [numero, nombre, km, lugar, servicios, marcas] of PUNTOS) {
    sql(`INSERT INTO evento_puntos (business_id,evento_id,numero,nombre,km,lugar,servicios,visible,orden,updated_at) VALUES (${BID},${eventoId},${numero},'${nombre}',${km},'${lugar}','${JSON.stringify(servicios)}',1,${numero},NOW(3))`)
    const punto = Number(sql(`SELECT id FROM evento_puntos WHERE evento_id=${eventoId} AND numero=${numero}`))
    for (let k = 0; k < marcas; k++) {
      sql(`INSERT INTO evento_punto_marcas (punto_id,patrocinio_id,business_id,principal,orden) VALUES (${punto},${ids[k]},${BID},${k === 0 ? 1 : 0},${k + 1})`)
    }
  }
})

test.afterAll(() => {
  const [catalog, phone = '', habilitado] = antes
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=${habilitado}, catalog_active=${catalog}, phone=${phone ? `CONVERT(UNHEX('${phone}') USING utf8mb4)` : 'NULL'} WHERE id=${BID}`)
})

const abrir = async (page: Page, query = ''): Promise<void> => {
  await page.goto(`/evento/${slug}/ruta${query}`, { waitUntil: 'networkidle' })
  // Pedaleo marca #viaje con data-js al montar: sin él el recorrido aún no está vivo.
  await expect(page.locator('#viaje[data-js]')).toHaveCount(1)
}

const kmMostrado = (page: Page): Promise<number> => page.locator('[data-contador]').evaluate(e => Number(e.textContent))
const scrollA = async (page: Page, y: number): Promise<void> => {
  // globals.css pone scroll-behavior: smooth en <html>: aquí el salto debe ser instantáneo
  await page.evaluate(v => window.scrollTo({ top: v, behavior: 'instant' }), y)
  await page.waitForTimeout(160) // scroll → rAF de Pedaleo → pintado
}
/** scrollY donde la estación n está "frenada" (tarjeta fija, km constante): su inicio de tramo fijo + 30% del tramo. */
const retenida = (page: Page, n: number): Promise<number> => page.evaluate(num => {
  const sec = document.getElementById(`estacion-${num}`) as HTMLElement
  const t = sec.querySelector('[data-tarjeta]') as HTMLElement
  const fijo = parseFloat(getComputedStyle(t).top)
  const top = sec.getBoundingClientRect().top + window.scrollY
  const ini = top - fijo
  const fin = top + sec.offsetHeight - t.offsetHeight - fijo
  return Math.round(ini + (fin - ini) * 0.3)
}, n)

test.describe('La Ruta (antesala apagada)', () => {
  test.skip(ENCENDIDA, 'pasada con antesala encendida')
  test.use({ storageState: { cookies: [], origins: [] } })

  for (const [w, h] of ANCHOS) {
    test(`apertura, avance y estaciones sin desborde a ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h })
      fijarTema('vdv2027')
      const errores: string[] = []
      page.on('pageerror', e => errores.push(e.message))
      await abrir(page)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('200 km por Margarita')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await expect(page.getByTestId('platform-credit')).toBeAttached()
      if (REFERENCIAL) await expect(page.getByTestId('ruta-referencial')).toContainText('Recorrido referencial')
      else await expect(page.getByTestId('ruta-referencial')).toHaveCount(0)
      expect(await kmMostrado(page)).toBe(0)
      await page.screenshot({ path: `${DIR}/ruta-apertura-${w}.png` })

      // El progreso de la línea y el contador avanzan con el scroll y coinciden con el km de la estación frenada.
      const y3 = await retenida(page, 3)
      await scrollA(page, y3)
      expect(await kmMostrado(page)).toBe(82)
      const dash = await page.locator('[data-trazo]').evaluate(e => parseFloat((e as SVGPathElement).style.strokeDashoffset))
      expect(dash).toBeGreaterThan(0.58)
      expect(dash).toBeLessThan(0.6)
      await expect(page.locator('[data-parada-mapa="3"]')).toHaveAttribute('data-llegada', '')
      await expect(page.locator('[data-parada-mapa="4"]')).not.toHaveAttribute('data-llegada', '')
      await page.screenshot({ path: `${DIR}/ruta-estacion3-${w}.png` })

      // Cada estación frenada cabe entera en pantalla (nada cortado) y muestra su km exacto.
      for (const [numero, nombre, km] of PUNTOS) {
        await scrollA(page, await retenida(page, numero))
        expect(await kmMostrado(page), nombre).toBe(km)
        const caja = await page.locator(`#estacion-${numero} [data-tarjeta]`).boundingBox()
        expect(caja, nombre).not.toBeNull()
        expect(caja!.y, `${nombre} arriba`).toBeGreaterThanOrEqual(0)
        expect(caja!.y + caja!.height, `${nombre} abajo (${w}x${h})`).toBeLessThanOrEqual(h + 1)
      }
      expect(errores).toEqual([])
    })
  }

  test('el contador sube sin retroceder; las estaciones salen en orden por km y la meta cierra en 200', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    fijarTema('vdv2027')
    await abrir(page)
    const kms = await page.locator('[data-testid="estacion-ruta"]').evaluateAll(els => els.map(e => Number((e as HTMLElement).dataset.km)))
    expect(kms).toEqual(PUNTOS.map(p => p[2]))
    const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
    const muestras: number[] = []
    for (let i = 0; i <= 24; i++) { await scrollA(page, Math.round((total * i) / 24)); muestras.push(await kmMostrado(page)) }
    expect(muestras[0]).toBe(0)
    expect(muestras[muestras.length - 1]).toBe(200)
    for (let i = 1; i < muestras.length; i++) expect(muestras[i], `muestra ${i}`).toBeGreaterThanOrEqual(muestras[i - 1])
    expect(new Set(muestras).size).toBeGreaterThan(8)
    // Al final todas las estaciones se activaron y la meta es visible.
    expect(await page.locator('[data-estacion][data-activo]').count()).toBe(PUNTOS.length)
    await expect(page.getByTestId('ruta-meta')).toContainText('200 km · Lo lograste')
    await expect(page.getByTestId('ruta-meta').getByTestId('cta-meta')).toHaveAttribute('href', `/evento/${slug}/kit`)
    await page.screenshot({ path: `${DIR}/ruta-meta-390.png` })
  })

  test('marcas: principal + mosaico con "+N"; punto sin marcas queda completo y sin huecos', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    fijarTema('vdv2027')
    await abrir(page)
    await scrollA(page, await retenida(page, 1))
    const uno = page.locator('#estacion-1')
    await expect(uno.getByTestId('estacion-marcas')).toContainText('Presentado por')
    await expect(uno.getByTestId('estacion-marcas')).toContainText('ZZ Marca 1')
    await expect(uno.locator('li[aria-label$="marcas más"]')).toHaveText('+1')
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${DIR}/ruta-con-marcas-390.png` })

    for (const n of [2, 5]) {
      await scrollA(page, await retenida(page, n))
      const sin = page.locator(`#estacion-${n}`)
      await expect(sin.getByTestId('estacion-marcas')).toHaveCount(0)
      await expect(sin.getByRole('heading', { level: 2 })).toBeVisible()
      await expect(sin.getByRole('list', { name: 'Servicios del punto' })).toBeVisible()
      expect(await sin.locator('[data-tarjeta]').evaluate(e => e.getBoundingClientRect().height)).toBeGreaterThan(100)
      expect((await sin.innerText()).match(/comprar|reservar|cupo|precio|\$/i)).toBeNull()
    }
    await page.waitForTimeout(800)
    await page.screenshot({ path: `${DIR}/ruta-sin-marcas-390.png` })
  })

  test('barra de puntos: tocar uno salta a esa estación y la marca como actual', async ({ page }) => {
    for (const [w, h] of [[390, 844], [1280, 900]] as const) {
      await page.setViewportSize({ width: w, height: h })
      fijarTema('vdv2027')
      await abrir(page)
      const enlaces = page.getByTestId('ruta-nav').locator('a')
      await expect(enlaces).toHaveCount(PUNTOS.length)
      for (const n of [5, 2, 7]) {
        await enlaces.nth(n - 1).click()
        await expect.poll(() => kmMostrado(page), { message: `punto ${n} a ${w}`, timeout: 15_000 }).toBe(PUNTOS[n - 1][2])
        await expect(enlaces.nth(n - 1)).toHaveAttribute('aria-current', 'step')
        await expect(page.locator(`#estacion-${n}`).getByRole('heading', { level: 2 })).toBeInViewport()
      }
      // El enlace directo (#estacion-N) también aterriza en la estación.
      await page.goto('about:blank') // carga nueva: con solo cambiar el # el navegador no recarga
      await page.goto(`/evento/${slug}/ruta#estacion-4`, { waitUntil: 'networkidle' })
      await expect.poll(() => kmMostrado(page), { timeout: 15_000 }).toBe(110)
    }
  })

  test('movimiento reducido: lista estática con la ruta ya dibujada y sin animación atada al scroll', async ({ browser }) => {
    fijarTema('vdv2027')
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } })
    const page = await ctx.newPage()
    await page.goto(`/evento/${slug}/ruta`, { waitUntil: 'networkidle' })
    await expect(page.locator('#viaje')).not.toHaveAttribute('data-js', /.*/)
    const estilo = await page.evaluate(() => ({
      escenario: getComputedStyle(document.querySelector('[data-testid="ruta-escenario"]')!).position,
      tarjeta: getComputedStyle(document.querySelector('[data-tarjeta]')!).position,
      dash: parseFloat(getComputedStyle(document.querySelector('[data-trazo]')!).strokeDashoffset),
      brillo: getComputedStyle(document.querySelector('[data-tarjeta]')!).animationName,
    }))
    expect(estilo.escenario).toBe('relative')
    expect(estilo.tarjeta).toBe('static')
    expect(estilo.dash).toBe(0)
    expect(estilo.brillo).toBe('none')
    await expect(page.getByTestId('estacion-ruta')).toHaveCount(PUNTOS.length)
    for (const n of [1, 2, 7]) await expect(page.locator(`#estacion-${n} [data-tarjeta]`)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `${DIR}/ruta-movimiento-reducido-390.png`, fullPage: true })
    await ctx.close()
  })

  test('sin puntos visibles la ruta no se rompe: apertura y meta, sin barra de puntos', async ({ page }) => {
    fijarTema('vdv2027')
    sql(`UPDATE evento_puntos SET visible=0 WHERE evento_id=${eventoId}`)
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      const errores: string[] = []
      page.on('pageerror', e => errores.push(e.message))
      await abrir(page)
      await expect(page.getByTestId('estacion-ruta')).toHaveCount(0)
      await expect(page.getByTestId('ruta-nav')).toHaveCount(0)
      await scrollA(page, await page.evaluate(() => document.documentElement.scrollHeight))
      expect(await kmMostrado(page)).toBe(200)
      await expect(page.getByTestId('ruta-meta')).toBeVisible()
      expect(errores).toEqual([])
    } finally {
      sql(`UPDATE evento_puntos SET visible=1 WHERE evento_id=${eventoId}`)
    }
  })

  test('tema clásico: La Ruta no existe (404)', async ({ page }) => {
    fijarTema('clasico')
    const r = await page.goto(`/evento/${slug}/ruta`)
    expect(r?.status()).toBe(404)
    fijarTema('vdv2027')
  })
})

test.describe('La Ruta · vista previa (antesala encendida)', () => {
  test.skip(!ENCENDIDA, 'el servidor va sin EVENTO_200K_ANTESALA')
  test.use({ storageState: { cookies: [], origins: [] } })

  const crear = async (browser: Browser, baseURL: string): Promise<string> => {
    const ctx = await browser.newContext({ baseURL })
    await login(ctx, BID, 'admin')
    const r = await ctx.request.post(`/api/evento/${eventoId}/vista-previa`)
    expect(r.status()).toBe(201)
    const { url } = await r.json() as { url: string }
    await ctx.close()
    return new URL(url).search
  }

  test('sin enlace: 404; con enlace: ruta + franja + noindex; la landing lleva el token; alterado o revocado: 404', async ({ browser, baseURL }) => {
    const base = baseURL ?? 'http://localhost:3000'
    fijarTema('vdv2027')
    const publico = await browser.newContext({ baseURL: base, viewport: { width: 390, height: 844 } })
    const page = await publico.newPage()
    expect((await page.goto(`/evento/${slug}/ruta`))?.status()).toBe(404)

    const query = await crear(browser, base)
    await abrir(page, query)
    await expect(page.getByTestId('ruta-vdv')).toBeVisible()
    await expect(page.getByTestId('franja-vista-previa')).toContainText('VISTA PREVIA')
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
    expect(await kmMostrado(page)).toBe(0)

    // Landing en vista previa → botón a La Ruta con el mismo token.
    await page.goto(`/evento/${slug}${query}`, { waitUntil: 'networkidle' })
    const cta = page.getByTestId('cta-ruta')
    await expect(cta).toHaveAttribute('href', `/evento/${slug}/ruta${query}`)
    await cta.click()
    await expect(page.getByTestId('ruta-vdv')).toBeVisible()
    await page.screenshot({ path: `${DIR}/ruta-vista-previa-390.png` })

    expect((await page.goto(`/evento/${slug}/ruta${query.slice(0, -2)}zz`))?.status()).toBe(404)
    const admin = await browser.newContext({ baseURL: base })
    await login(admin, BID, 'admin')
    expect((await admin.request.delete(`/api/evento/${eventoId}/vista-previa`)).ok()).toBe(true)
    await admin.close()
    expect((await page.goto(`/evento/${slug}/ruta${query}`))?.status()).toBe(404)
    await publico.close()
  })
})
