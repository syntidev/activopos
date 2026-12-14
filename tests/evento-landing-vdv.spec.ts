import { test, type Browser, type Page } from '@playwright/test'
import { expect } from './helpers/expect'
import { sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'
import { servirStorage } from './helpers/storage-publico'
import { login } from './helpers/restaurante-kds'

/**
 * Landing 200K VDV 2027 (L1). Dos pasadas contra el mismo servidor temporal (TEST_DB):
 *   sin EVENTO_200K_ANTESALA   → landing pública, tema 'clasico' intacto
 *   con EVENTO_200K_ANTESALA=1 → telón para el público, landing solo con enlace de vista previa
 */
const BID = ensureOwnBusinessA({ guardarEnv: false }).businessId
const ENCENDIDA = process.env.EVENTO_200K_ANTESALA === '1'
const DIR = '.doc/evento-200k/capturas/L1'
const ANCHOS = [[390, 844], [768, 1024], [1280, 900]] as const
const ORDEN = ['seccion-portada', 'seccion-kit', 'escena', 'cifras', 'seccion-hidratacion', 'seccion-marca']
const VENTA = /comprar|reservar|cupo|precio|\$/i

let slug = ''
let eventoId = 0
let antes: string[] = []

test.describe.configure({ mode: 'serial', timeout: 120_000 })

const fijarTema = (tema: 'clasico' | 'vdv2027'): void => { sql(`UPDATE eventos SET tema='${tema}' WHERE id=${eventoId}`) }

let quitarStorage: () => void = () => {}
test.beforeAll(() => { quitarStorage = servirStorage() })
test.afterAll(() => { quitarStorage() })

test.beforeAll(() => {
  slug = sql(`SELECT catalog_slug FROM businesses WHERE id=${BID}`)
  antes = sql(`SELECT CONCAT_WS('|', catalog_active, IFNULL(HEX(phone),''), evento_enabled) FROM businesses WHERE id=${BID}`).split('|')
  sql(`UPDATE businesses SET catalog_active=1, phone='0414-0000000', evento_enabled=1 WHERE id=${BID}`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,tema,cifras,updated_at) VALUES (${BID},'${slug}','ZZ Gran Fondo',2027,'2027-09-08','vdv2027','{"kilometros":200}',NOW(3))`)
  eventoId = Number(sql(`SELECT id FROM eventos WHERE business_id=${BID}`))
  // 3 puntos: con 10 marcas (principal + 8 + "+N"), sin marcas y con una sola.
  for (let i = 1; i <= 10; i++) {
    sql(`INSERT INTO patrocinios (business_id,evento_id,empresa,contacto_nombre,telefono,estado,modalidad,precio_usd,publicado_organizador,publicado_hasta,updated_at) VALUES (${BID},${eventoId},'ZZ Marca ${i}','A','04140000000','activo','temporada',100,1,'2099-01-01',NOW(3))`)
  }
  sql(`INSERT INTO evento_puntos (business_id,evento_id,numero,nombre,km,lugar,servicios,visible,orden,updated_at) VALUES (${BID},${eventoId},1,'ZZ Con marcas',40,'Pampatar','["agua","gel"]',1,1,NOW(3)),(${BID},${eventoId},2,'ZZ Sin marcas',90,'La Asunción','["agua"]',1,2,NOW(3)),(${BID},${eventoId},3,'ZZ Una marca',150,'Juangriego','["medico"]',1,3,NOW(3))`)
  const p1 = sql(`SELECT id FROM evento_puntos WHERE evento_id=${eventoId} AND numero=1`)
  const p3 = sql(`SELECT id FROM evento_puntos WHERE evento_id=${eventoId} AND numero=3`)
  sql(`INSERT INTO evento_punto_marcas (punto_id,patrocinio_id,business_id,principal,orden) SELECT ${p1}, id, ${BID}, id=(SELECT MIN(id) FROM patrocinios WHERE evento_id=${eventoId}), id FROM patrocinios WHERE evento_id=${eventoId}`)
  sql(`INSERT INTO evento_punto_marcas (punto_id,patrocinio_id,business_id,principal,orden) SELECT ${p3}, MIN(id), ${BID}, 1, 1 FROM patrocinios WHERE evento_id=${eventoId}`)
})

test.afterAll(() => {
  const [catalog, phone = '', habilitado] = antes
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=${habilitado}, catalog_active=${catalog}, phone=${phone ? `CONVERT(UNHEX('${phone}') USING utf8mb4)` : 'NULL'} WHERE id=${BID}`)
})

const abrir = async (page: Page, query = ''): Promise<void> => {
  await page.goto(`/evento/${slug}${query}`, { waitUntil: 'networkidle' })
}

test.describe('landing pública (antesala apagada)', () => {
  test.skip(ENCENDIDA, 'pasada con antesala encendida')
  test.use({ storageState: { cookies: [], origins: [] } })

  for (const [w, h] of ANCHOS) {
    test(`secciones en orden, sin desborde y capturas a ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h })
      fijarTema('vdv2027')
      await abrir(page)
      const ids = await page.locator('[data-testid^="seccion-"], [data-testid="escena"], [data-testid="cifras"]').evaluateAll(els => els.map(e => e.getAttribute('data-testid')))
      expect(ids).toEqual(ORDEN)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await expect(page.getByTestId('platform-credit')).toBeVisible()
      await expect(page.getByTestId('cta-organizador')).toHaveAttribute('href', /wa\.me/)
      await expect(page.getByTestId('muy-pronto').first()).toBeVisible()
      await page.screenshot({ path: `${DIR}/landing-${w}-completa.png`, fullPage: true })
    })
  }

  // L1c: la sección de hidratación es un ADELANTO (perfil + botón). Las tarjetas y marcas viven en /ruta (tests/evento-ruta.spec.ts).
  test('adelanto de hidratación: un punto por cada uno de la API pública, "Recorrido referencial" y botón a La Ruta', async ({ page, request }) => {
    fijarTema('vdv2027')
    const api = await (await request.get(`/api/public/evento/${slug}/puntos`)).json() as { ok: boolean; puntos: { nombre: string }[] }
    expect(api.ok).toBe(true)
    await abrir(page)
    const seccion = page.getByTestId('seccion-hidratacion')
    await expect(seccion.locator('[data-perfil-punto]')).toHaveCount(api.puntos.length)
    await expect(page.getByTestId('estacion-ruta')).toHaveCount(0)
    await expect(page.getByTestId('punto-hidratacion')).toHaveCount(0)
    await expect(seccion.getByTestId('ruta-referencial-adelanto')).toHaveText('Recorrido referencial')
    expect((await seccion.innerText()).match(VENTA)).toBeNull()
    const cta = seccion.getByTestId('cta-ruta')
    await expect(cta).toHaveAttribute('href', `/evento/${slug}/ruta`)
    await cta.click()
    await expect(page).toHaveURL(new RegExp(`/evento/${slug}/ruta$`))
    await expect(page.getByTestId('ruta-vdv')).toBeVisible()
  })

  // C1.1: un solo llamado a reservar a la vez; la barra inferior no tapa contenido.
  test('barra inferior: aparece tras el hero, se va con la sección del kit y nunca coincide con el botón del encabezado', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    fijarTema('vdv2027')
    await abrir(page)
    const barra = page.getByTestId('barra-reservar')
    const btnCab = page.getByTestId('cta-encabezado')
    const irA = async (sel: string, extra = 0): Promise<void> => {
      await page.evaluate(([s, d]) => window.scrollTo({ top: (document.querySelector(s as string) as HTMLElement).getBoundingClientRect().top + scrollY + (d as number), behavior: 'instant' }), [sel, extra])
      await page.waitForTimeout(500)
    }
    await expect(barra).not.toBeInViewport() // en el hero: solo el botón del encabezado
    await expect(btnCab).toBeVisible()
    await irA('#kit'); await expect(barra).not.toBeInViewport() // el kit trae su propio botón
    await irA('#patro')
    await expect(barra).toBeInViewport()
    await expect(btnCab).toBeHidden() // visibility: hidden mientras la barra está
    // Al final del documento la barra no tapa el último elemento (el crédito)
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
    await page.waitForTimeout(500)
    const [credito, caja] = await Promise.all([page.getByTestId('platform-credit').boundingBox(), barra.boundingBox()])
    expect(credito!.y + credito!.height, 'crédito por encima de la barra').toBeLessThanOrEqual(caja!.y + 1)
    // Cifras centradas, máx. 3 por fila y sin huérfano
    await irA('[data-testid=cifras]', -100)
    const filas = await page.locator('[data-testid="cifras"] > div').evaluateAll(l => { const m = new Map<number, number>(); for (const e of l) { const y = Math.round(e.getBoundingClientRect().top); m.set(y, (m.get(y) ?? 0) + 1) } return [...m.values()] })
    expect(filas.every(n => n > 1), `filas de cifras ${filas}`).toBe(true) // sin huérfano (con 5 cifras: 3+2)
    expect(filas[0]).toBeLessThanOrEqual(3)
  })

  test('movimiento reducido: la brisa queda quieta y no hay revelación', async ({ browser }) => {
    fijarTema('vdv2027')
    const ctx = await browser.newContext({ reducedMotion: 'reduce' })
    const page = await ctx.newPage()
    await abrir(page)
    const nombres = await page.getByTestId('escena').locator('g, path').evaluateAll(els => els.map(e => getComputedStyle(e).animationName))
    expect(nombres.every(n => n === 'none')).toBe(true)
    await expect(page.getByTestId('revelacion')).toBeHidden()
    await ctx.close()
  })

  test('revelación: aparece, un toque la salta y no vuelve a salir', async ({ page }) => {
    fijarTema('vdv2027')
    await abrir(page)
    await expect(page.getByTestId('revelacion')).toBeVisible()
    await page.getByTestId('revelacion').click()
    await expect(page.getByTestId('revelacion')).toBeHidden()
    await page.reload({ waitUntil: 'networkidle' })
    await expect(page.getByTestId('revelacion')).toBeHidden()
  })

  test("tema 'clasico' sigue como antes", async ({ page }) => {
    fijarTema('clasico')
    await abrir(page)
    await expect(page.getByTestId('landing-vdv')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Reserva tu kit' })).toBeVisible()
  })
})

test.describe('vista previa (antesala encendida)', () => {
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

  test('sin enlace telón; con enlace landing + franja + noindex; alterado o revocado vuelve el telón', async ({ browser, baseURL }) => {
    const base = baseURL ?? 'http://localhost:3000'
    fijarTema('clasico')
    const publico = await browser.newContext({ baseURL: base })
    const page = await publico.newPage()
    await abrir(page)
    await expect(page.getByTestId('landing-vdv')).toHaveCount(0)

    const query = await crear(browser, base)
    for (const [w, h] of [[390, 844], [1280, 900]] as const) {
      await page.setViewportSize({ width: w, height: h })
      await abrir(page, query)
      await expect(page.getByTestId('landing-vdv')).toBeVisible()
      await expect(page.getByTestId('franja-vista-previa')).toContainText('VISTA PREVIA · el público ve el telón')
      await expect(page.getByTestId('revelacion')).toHaveCount(0)
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
      await page.screenshot({ path: `${DIR}/vista-previa-${w}.png` })
    }

    await abrir(page, `${query.slice(0, -2)}zz`)
    await expect(page.getByTestId('landing-vdv')).toHaveCount(0)

    const admin = await browser.newContext({ baseURL: base })
    await login(admin, BID, 'admin')
    expect((await admin.request.delete(`/api/evento/${eventoId}/vista-previa`)).ok()).toBe(true)
    await admin.close()
    await abrir(page, query)
    await expect(page.getByTestId('landing-vdv')).toHaveCount(0)
    await publico.close()
  })

  test('vista previa con 0 patrocinantes y 0 puntos visibles: landing completa, sin franjas ni hidratación', async ({ browser, baseURL }) => {
    const base = baseURL ?? 'http://localhost:3000'
    fijarTema('clasico')
    sql(`DELETE FROM patrocinios WHERE evento_id=${eventoId}`)
    sql(`DELETE FROM evento_puntos WHERE evento_id=${eventoId}`)
    // Un punto oculto no cuenta: 0 visibles.
    sql(`INSERT INTO evento_puntos (business_id,evento_id,numero,nombre,km,lugar,servicios,visible,orden,updated_at) VALUES (${BID},${eventoId},1,'ZZ Oculto',50,'Nadie','[]',0,1,NOW(3))`)
    const query = await crear(browser, base)
    const publico = await browser.newContext({ baseURL: base })
    const page = await publico.newPage()
    const errores: string[] = []
    page.on('pageerror', e => errores.push(e.message))
    for (const [w, h] of [[390, 844], [1280, 900]] as const) {
      await page.setViewportSize({ width: w, height: h })
      await abrir(page, query)
      await expect(page.getByTestId('landing-vdv')).toBeVisible()
      await expect(page.getByTestId('franja-vista-previa')).toBeVisible()
      for (const ausente of ['seccion-hidratacion', 'franja-oficial', 'seccion-aliados', 'franja-pie', 'punto-hidratacion']) {
        await expect(page.getByTestId(ausente), ausente).toHaveCount(0)
      }
      await expect(page.getByTestId('seccion-portada')).toBeVisible()
      await expect(page.getByTestId('seccion-kit')).toBeVisible()
      await expect(page.getByTestId('seccion-marca')).toBeVisible()
      await expect(page.getByTestId('cifras')).not.toContainText('hidrataci')
      await expect(page.getByText('ZZ Oculto')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: `${DIR}/vista-previa-vacia-${w}.png`, fullPage: true })
    }
    expect(errores).toEqual([])
    await publico.close()
  })
})
