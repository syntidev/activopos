import { test, type Browser, type Page } from '@playwright/test'
import { expect } from './helpers/expect'
import { sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'
import { servirStorage } from './helpers/storage-publico'
import { login } from './helpers/restaurante-kds'
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'
import ruta from '../src/data/ruta-vdv-2027.json'

/**
 * La Ruta (L1c): scroll = pedalear. Dos pasadas contra el mismo servidor temporal (TEST_DB):
 *   sin EVENTO_200K_ANTESALA   → ruta pública, progreso, estaciones, barra de puntos, movimiento reducido
 *   con EVENTO_200K_ANTESALA=1 → la ruta solo existe con enlace de vista previa
 */
const BID = ensureOwnBusinessA({ guardarEnv: false }).businessId
const ENCENDIDA = process.env.EVENTO_200K_ANTESALA === '1'
const DIR = '.doc/evento-200k/capturas/L1c'
const ANCHOS = [[390, 844], [768, 1024], [1280, 900]] as const
const REFERENCIAL = /ejemplo/i.test(ruta.creador)

// numero, nombre, km, lugar, servicios, cuántas marcas (la primera es la principal)
const PUNTOS: [number, string, number, string, string[], number][] = [
  [1, 'ZZ Pampatar', 28, 'Pampatar', ['agua', 'gel', 'mecanica'], 10], // mosaico de 9: 5 + "+4"
  [2, 'ZZ Porlamar', 55, 'Porlamar', ['agua', 'isotonico'], 0],
  [3, 'ZZ La Asunción', 82, 'La Asunción', ['agua', 'fruta', 'medico'], 1],
  [4, 'ZZ Playa El Agua', 110, 'Playa El Agua', ['agua', 'isotonico', 'fruta', 'gel'], 5], // mosaico de 4 (2+2)
  [5, 'ZZ Juangriego', 138, 'Juangriego', ['agua', 'bano'], 0],
  [6, 'ZZ Macanao', 165, 'San Francisco de Macanao', ['agua', 'isotonico', 'fruta', 'mecanica', 'medico'], 6], // mosaico de 5 (3+2), principal oscuro
  [7, 'ZZ Boca de Pozo', 190, 'Boca de Pozo', ['agua', 'fruta'], 7], // mosaico de 6 (3+3)
]

const CARPETA_LOGOS = path.join(__dirname, '..', 'storage', 'tenants', String(BID), 'evento')
const nombreLogo = (i: number): string => `zz-ruta-logo-${i}.webp`
/** Logos de prueba: 1 = blanco sobre transparente (como el de Gatorade), 2 = oscuro sobre transparente, el resto = caja de color opaca de proporciones distintas. */
async function sembrarLogos(): Promise<void> {
  fs.mkdirSync(CARPETA_LOGOS, { recursive: true })
  const lienzo = (w: number, h: number, fondo: string, trazo: string, textoFondo: boolean) => Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${textoFondo ? `<rect width="${w}" height="${h}" fill="${fondo}"/>` : ''}<rect x="${w * 0.1}" y="${h * 0.3}" width="${w * 0.8}" height="${h * 0.4}" rx="8" fill="${trazo}"/></svg>`)
  const modelos: Array<[number, number, string, string, boolean]> = [
    [400, 160, '#000000', '#ffffff', false], // blanco sobre transparente
    [400, 160, '#000000', '#1a1a1a', false], // oscuro sobre transparente
    [300, 300, '#d4a017', '#ffffff', true],  // cuadrado opaco
    [600, 120, '#0a5c36', '#ffffff', true],  // muy ancho opaco
    [200, 260, '#b3261e', '#ffffff', true],  // alto opaco
  ]
  for (let i = 0; i < 10; i++) {
    const [w, h, fondo, trazo, opaco] = modelos[Math.min(i, modelos.length - 1)]
    await sharp(lienzo(w, h, fondo, trazo, opaco)).webp().toFile(path.join(CARPETA_LOGOS, nombreLogo(i)))
  }
}

let slug = ''
let eventoId = 0
let antes: string[] = []

test.describe.configure({ mode: 'serial', timeout: 180_000 })

const fijarTema = (tema: 'clasico' | 'vdv2027'): void => { sql(`UPDATE eventos SET tema='${tema}' WHERE id=${eventoId}`) }

let quitarStorage: () => void = () => {}
test.beforeAll(() => { quitarStorage = servirStorage() })
test.afterAll(() => { quitarStorage() })

test.beforeAll(async () => {
  test.setTimeout(120_000)
  await sembrarLogos()
  slug = sql(`SELECT catalog_slug FROM businesses WHERE id=${BID}`)
  antes = sql(`SELECT CONCAT_WS('|', catalog_active, IFNULL(HEX(phone),''), evento_enabled) FROM businesses WHERE id=${BID}`).split('|')
  sql(`UPDATE businesses SET catalog_active=1, phone='0414-0000000', evento_enabled=1 WHERE id=${BID}`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,tema,cifras,updated_at) VALUES (${BID},'${slug}','ZZ Gran Fondo',2027,'2027-09-08','vdv2027','{"kilometros":200}',NOW(3))`)
  eventoId = Number(sql(`SELECT id FROM eventos WHERE business_id=${BID}`))
  for (let i = 1; i <= 10; i++) {
    sql(`INSERT INTO patrocinios (business_id,evento_id,empresa,contacto_nombre,telefono,estado,modalidad,precio_usd,publicado_organizador,publicado_hasta,logo_path,updated_at) VALUES (${BID},${eventoId},'ZZ Marca ${i}','A','04140000000','activo','temporada',100,1,'2099-01-01','/storage/tenants/${BID}/evento/${nombreLogo(i - 1)}',NOW(3))`)
  }
  const ids = sql(`SELECT GROUP_CONCAT(id ORDER BY id) FROM patrocinios WHERE evento_id=${eventoId}`).split(',').map(Number)
  for (const [numero, nombre, km, lugar, servicios, marcas] of PUNTOS) {
    sql(`INSERT INTO evento_puntos (business_id,evento_id,numero,nombre,km,lugar,servicios,visible,orden,updated_at) VALUES (${BID},${eventoId},${numero},'${nombre}',${km},'${lugar}','${JSON.stringify(servicios)}',1,${numero},NOW(3))`)
    const punto = Number(sql(`SELECT id FROM evento_puntos WHERE evento_id=${eventoId} AND numero=${numero}`))
    for (let k = 0; k < marcas; k++) {
      // El punto 6 presenta una marca de logo oscuro (índice 1): cubre la otra rama de la regla de fondo.
      const marca = ids[numero === 6 ? (k + 1) % 10 : k]
      sql(`INSERT INTO evento_punto_marcas (punto_id,patrocinio_id,business_id,principal,orden) VALUES (${punto},${marca},${BID},${k === 0 ? 1 : 0},${k + 1})`)
    }
  }
})

test.afterAll(() => {
  fs.rmSync(CARPETA_LOGOS, { recursive: true, force: true })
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
  // El evento scroll sale en el cuadro siguiente y Pedaleo pinta en su rAF: se esperan cuadros, no milisegundos.
  await page.evaluate(() => new Promise<void>(res => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => res())))))
  // La tarjeta entra con transición: se espera a que terminen las finitas antes de medir o capturar.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(x => Number.isFinite(x.effect?.getComputedTiming().endTime as number))
    .map(x => x.finished.catch(() => undefined))))
}
/** El salto de la barra es suave: el km coincide al entrar en la meseta, antes de parar. Se espera a que el scroll esté quieto. */
const scrollQuieto = (page: Page): Promise<unknown> => page.waitForFunction(() => new Promise<boolean>(res => {
  let previo = window.scrollY
  let iguales = 0
  const paso = (): void => {
    if (window.scrollY !== previo) { res(false); return }
    previo = window.scrollY
    if (++iguales >= 12) res(true)
    else requestAnimationFrame(paso)
  }
  requestAnimationFrame(paso)
}), undefined, { timeout: 15_000 })
/** scrollY donde la estación n está "frenada" (tarjeta fija, km constante): su inicio de tramo fijo + 30% del tramo. */
const retenida = (page: Page, n: number): Promise<number> => page.evaluate(num => {
  const sec = document.getElementById(`estacion-${num}`) as HTMLElement
  const t = sec.querySelector('[data-fijo]') as HTMLElement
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
        const cab = await page.locator('header').boundingBox()
        expect(caja!.y, `${nombre} bajo el encabezado`).toBeGreaterThanOrEqual(cab!.y + cab!.height - 1)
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
    await expect(uno.getByTestId('estacion-marcas').getByRole('img', { name: 'ZZ Marca 1' })).toBeVisible()
    await expect(uno.locator('[aria-label$="marcas más"]')).toHaveText('+4')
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

  test('logos nunca recortados, mosaico sin huérfanos y encabezado sólido (390 y 1280)', async ({ page }) => {
    fijarTema('vdv2027')
    for (const [w, h] of [[390, 844], [1280, 800]] as const) {
      await page.setViewportSize({ width: w, height: h })
      await abrir(page)
      // F1: fondo del encabezado opaco y sin desenfoque
      const cab = await page.locator('header').evaluate(e => { const c = getComputedStyle(e); return { fondo: c.backgroundColor, blur: c.backdropFilter } })
      expect(cab.fondo, `encabezado ${w}`).not.toMatch(/rgba\(.*,\s*0?\.\d+\)/)
      expect(cab.blur === 'none' || cab.blur === '').toBe(true)
      for (const [n, esperadas, colsPrimeraFila] of [[1, 6, 3], [4, 4, w < 720 ? 2 : 4], [6, 5, 3], [7, 6, 3]] as const) {
        await scrollA(page, await retenida(page, n))
        await page.waitForTimeout(1500) // que termine la cascada de entrada de la tarjeta
        const est = page.locator(`#estacion-${n}`)
        // F3: ninguna imagen de logo con object-fit: cover y todas dentro de su casilla
        const imgs = await est.locator('[data-testid="estacion-marcas"] img').evaluateAll(l => l.map(i => {
          const r = i.getBoundingClientRect(); const p = (i.closest('li') ?? i.parentElement!).getBoundingClientRect()
          return { fit: getComputedStyle(i).objectFit, cls: i.className.slice(-14), caja: [r.left,r.top,r.right,r.bottom,p.left,p.top,p.right,p.bottom].map(Math.round).join(), dentro: r.left >= p.left - 0.5 && r.right <= p.right + 0.5 && r.top >= p.top - 0.5 && r.bottom <= p.bottom + 0.5 }
        }))
        expect(imgs.length).toBeGreaterThan(0)
        for (const i of imgs) { expect(i.fit).toBe('contain'); expect(i.dentro, `punto ${n} a ${w}: ${i.cls} img/casilla ${i.caja}`).toBe(true) }
        // Sin huérfanos: la última fila nunca queda con una sola casilla (salvo 1 casilla en total) y las filas se centran
        const filas = await est.locator('ul[data-n] li').evaluateAll(l => {
          const por = new Map<number, number>(); for (const li of l) { const y = Math.round(li.getBoundingClientRect().top); por.set(y, (por.get(y) ?? 0) + 1) }
          return [...por.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1])
        })
        expect(filas.reduce((a, b) => a + b, 0), `casillas punto ${n}`).toBeGreaterThanOrEqual(esperadas)
        expect(filas[0], `primera fila punto ${n} a ${w}`).toBe(colsPrimeraFila)
        expect(filas[filas.length - 1], `última fila punto ${n} a ${w}`).toBeGreaterThan(1)
      }
      // Capturas de revisión: apertura, las 7 estaciones y el cierre
      await scrollA(page, 0); await page.screenshot({ path: `.doc/evento-200k/capturas/L1c-fix/apertura-${w}.png` })
      for (const [n] of PUNTOS) { await scrollA(page, await retenida(page, n)); await page.waitForTimeout(1400); await page.screenshot({ path: `.doc/evento-200k/capturas/L1c-fix/estacion${n}-${w}.png` }) }
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })); await page.waitForTimeout(1200); await page.screenshot({ path: `.doc/evento-200k/capturas/L1c-fix/cierre-${w}.png` })
      // F4: principal ≥ 2× la casilla de la grilla, y fondo con contraste ≥ 3:1 con su logo (blanco → bloque oscuro)
      await scrollA(page, await retenida(page, 1))
      // El tono lo pone el cliente al cargar el logo (perezoso): se espera antes de medir.
      await expect(page.locator('#estacion-1 [data-testid="logo-principal"]')).toHaveAttribute('data-tono', 'claro')
      const medidas = await page.locator('#estacion-1').evaluate(e => {
        const g = e.querySelector('[data-testid="logo-principal"] img')!.getBoundingClientRect()
        const m = e.querySelector('ul[data-n] li img')!.getBoundingClientRect()
        const b = e.querySelector('[data-testid="logo-principal"]') as HTMLElement
        return { grande: g.width * g.height, chico: m.width * m.height, tono: b.dataset.tono ?? '', fondo: getComputedStyle(b).backgroundColor }
      })
      expect(medidas.grande).toBeGreaterThanOrEqual(medidas.chico * 2)
      expect(medidas.tono).toBe('claro') // logo blanco → fondo oscuro de marca
      const lum = (c: string): number => { const [r, g, b] = c.match(/\d+/g)!.map(Number).map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const L = lum(medidas.fondo)
      expect((1.05) / (L + 0.05), 'contraste logo blanco sobre bloque').toBeGreaterThanOrEqual(3)
      await scrollA(page, await retenida(page, 6)) // principal oscuro → fondo blanco
      await expect(page.locator('#estacion-6 [data-testid="logo-principal"]')).toHaveAttribute('data-tono', 'oscuro') // el logo carga perezoso: se espera a medirlo
    }
  })

  test('meta luminosa: fondo claro, ≤ 60 piezas, celebración una sola vez y destellos espaciados', async ({ page }) => {
    fijarTema('vdv2027')
    await page.setViewportSize({ width: 390, height: 844 })
    await abrir(page)
    const meta = page.getByTestId('ruta-meta')
    await expect(meta).toHaveAttribute('data-fiesta', 'espera') // sin disparar hasta entrar
    expect(await meta.locator('[class*="pieza"]').count()).toBeLessThanOrEqual(60)
    await meta.scrollIntoViewIfNeeded()
    await expect(meta).toHaveAttribute('data-fiesta', 'va')
    // fondo = papel (token --v200-papel), nunca oliva ni vino: se compara contra un sondeo con el mismo token
    const esPapel = await meta.evaluate(e => {
      const sonda = document.createElement('i')
      sonda.style.backgroundColor = 'var(--v200-papel)'
      e.appendChild(sonda)
      const igual = getComputedStyle(sonda).backgroundColor === getComputedStyle(e).backgroundColor
      sonda.remove()
      return igual
    })
    expect(esPapel).toBe(true)
    // WCAG 2.3.1: cada destello dura ≤ 150 ms y entre uno y el siguiente pasan ≥ 0,34 s (≤ 3 por segundo)
    const flashes = await meta.locator('[class*="flash"]:not([class*="flashes"])').evaluateAll(els => els.map(e => { const c = getComputedStyle(e); return { dur: parseFloat(c.animationDuration) * 1000, ret: parseFloat(c.animationDelay) * 1000 } }))
    expect(flashes.length).toBeGreaterThanOrEqual(2)
    expect(flashes.length).toBeLessThanOrEqual(3)
    for (const fl of flashes) expect(fl.dur).toBeLessThanOrEqual(150)
    const t = flashes.map(fl => fl.ret).sort((x, y) => x - y)
    for (let i = 1; i < t.length; i++) expect(t[i] - t[i - 1]).toBeGreaterThanOrEqual(340)
    // una sola vez: salir y volver no la reinicia
    await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
    await page.waitForTimeout(200)
    await meta.scrollIntoViewIfNeeded()
    await expect(meta).toHaveAttribute('data-fiesta', 'va')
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
        await scrollQuieto(page)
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
    for (const clave of ['salida', 'meta']) await expect(page.locator(`[data-marca="${clave}"]`).first()).toBeVisible()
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

  test('el ciclista mira en el sentido del trazo: inicio, extremo de Macanao y regreso; gira con 200 ms y sin transición con movimiento reducido', async ({ page, browser }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    fijarTema('vdv2027')
    await abrir(page)
    const sentido = (): Promise<string | null> => page.locator('[data-giro]').getAttribute('data-sentido')
    // Rumbo esperado: dx del trazo entre L y L+24 (mismo criterio de la ventana, solo donde el desvío supera de sobra el umbral de 8).
    const rumbo = (): Promise<{ f: number; dx: number; x: number; largo: number }> => page.evaluate(() => {
      const t = document.querySelector('[data-trazo]') as SVGPathElement
      const f = 1 - parseFloat(t.style.strokeDashoffset)
      const largo = t.getTotalLength()
      const desde = Math.min(f * largo, Math.max(0, largo - 24))
      const a = t.getPointAtLength(desde); const b = t.getPointAtLength(desde + 24)
      return { f, dx: b.x - a.x, x: t.getPointAtLength(f * largo).x, largo }
    })
    const inicio = await rumbo()
    expect(inicio.largo).toBeGreaterThan(100)
    expect(inicio.dx).toBeLessThan(-16)
    expect(await sentido()).toBe('izq') // la salida (Pampatar, al este) arranca hacia la izquierda: voltea de entrada

    const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
    const vistos = new Set<string>()
    const muestras: Array<{ f: number; s: string }> = []
    for (let i = 0; i <= 80; i++) {
      await scrollA(page, Math.round((total * i) / 80))
      const r = await rumbo()
      const s = (await sentido()) ?? ''
      if (Math.abs(r.dx) > 16) expect(s, `f=${r.f.toFixed(3)} dx=${r.dx.toFixed(1)}`).toBe(r.dx > 0 ? 'der' : 'izq')
      vistos.add(s)
      muestras.push({ f: r.f, s })
    }
    expect(vistos).toEqual(new Set(['der', 'izq']))
    // Extremo oeste del trazo (Macanao): antes del giro mira a la izquierda; de regreso, a la derecha.
    const fOeste = await page.evaluate(() => {
      const t = document.querySelector('[data-trazo]') as SVGPathElement
      const largo = t.getTotalLength(); let fMin = 0; let xMin = Infinity
      for (let i = 0; i <= 2000; i++) { const x = t.getPointAtLength((i / 2000) * largo).x; if (x < xMin) { xMin = x; fMin = i / 2000 } }
      return fMin
    })
    expect(muestras.some(m => m.f > fOeste - 0.12 && m.f < fOeste - 0.01 && m.s === 'izq'), 'llegando a Macanao').toBe(true)
    expect(muestras.some(m => m.f > fOeste + 0.01 && m.f < fOeste + 0.12 && m.s === 'der'), 'de regreso de Macanao').toBe(true)

    // Giro: scaleX(-1) con transición de 200 ms.
    const giro = await page.locator('[data-giro]').evaluate(e => { const c = getComputedStyle(e); return { dur: c.transitionDuration, prop: c.transitionProperty } })
    expect(giro.dur).toBe('0.2s')
    expect(giro.prop).toBe('transform')
    await scrollA(page, 0)
    expect(await sentido()).toBe('izq')

    // Movimiento reducido: sin transición al voltear.
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 } })
    const quieta = await ctx.newPage()
    await quieta.goto(`/evento/${slug}/ruta`, { waitUntil: 'networkidle' })
    expect(parseFloat(await quieta.locator('[data-giro]').evaluate(e => getComputedStyle(e).transitionDuration))).toBeLessThan(0.001) // 0s o el 0.00001s global
    await ctx.close()
  })

  for (const [w, h] of [[390, 844], [1280, 900]] as const) {
    test(`tramo final: la bici recorre el trazo hasta la meta, contador = total y sin compresión a ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h })
      fijarTema('vdv2027')
      await abrir(page)
      const f = (): Promise<number> => page.locator('[data-trazo]').evaluate(e => 1 - parseFloat((e as SVGPathElement).style.strokeDashoffset))
      // y en que la sección de la meta asoma por abajo (aún no visible)
      const yMeta = (): Promise<number> => page.evaluate(() => Math.floor((document.querySelector('[data-meta]') as HTMLElement).getBoundingClientRect().top + scrollY - innerHeight))

      await scrollA(page, await retenida(page, 7))
      const f7 = await f()
      expect(await kmMostrado(page)).toBe(190)
      // Entre la última parada y la meta el escenario sigue visible y la bici avanza.
      await expect(page.getByTestId('ruta-escenario')).toBeInViewport()
      const ym = await yMeta()
      await scrollA(page, ym - 2)
      expect(await page.locator('[data-meta]').evaluate(e => e.getBoundingClientRect().top)).toBeGreaterThan(h) // la meta aún no asoma
      const fAntes = await f()
      expect(fAntes - f7, 'recorre ≥ 90 % de lo que falta antes de la meta').toBeGreaterThanOrEqual(0.9 * (1 - f7))
      // Al llegar a la meta: contador = total y bici a ≤ 2 % del final del trazo.
      await scrollA(page, ym + 1)
      expect(await kmMostrado(page)).toBe(200)
      expect(1 - (await f())).toBeLessThanOrEqual(0.02)
      const dist = await page.evaluate(() => {
        const t = document.querySelector('[data-trazo]') as SVGPathElement
        const fin = t.getPointAtLength(t.getTotalLength())
        const [, x, y] = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(document.querySelector('[data-ciclista]')!.getAttribute('transform')!)!.map(Number) as number[]
        return { d: Math.hypot(x - fin.x, y - fin.y), largo: t.getTotalLength() }
      })
      expect(dist.d / dist.largo).toBeLessThanOrEqual(0.02)

      // Sin compresión: scroll por km del tramo final ≥ 0,6 × el del traslado más largo entre paradas.
      const porKm = await page.evaluate(() => {
        const secs = Array.from(document.querySelectorAll<HTMLElement>('[data-estacion]'))
        const info = secs.map(sec => {
          const t = sec.querySelector('[data-fijo]') as HTMLElement
          const fijo = parseFloat(getComputedStyle(t).top)
          const top = sec.getBoundingClientRect().top + scrollY
          return { km: Number(sec.dataset.km), ini: top - fijo, fin: top + sec.offsetHeight - t.offsetHeight - fijo }
        })
        const entre = info.slice(1).map((p, i) => (p.ini - info[i].fin) / (p.km - info[i].km))
        const meta = Math.floor((document.querySelector('[data-meta]') as HTMLElement).getBoundingClientRect().top + scrollY - innerHeight)
        const ult = info[info.length - 1]
        return { entre: Math.max(...entre), final: (meta - ult.fin) / (200 - ult.km) }
      })
      expect(porKm.final, `final ${porKm.final.toFixed(1)} px/km vs entre paradas ${porKm.entre.toFixed(1)}`).toBeGreaterThanOrEqual(0.6 * porKm.entre)
    })
  }

  test('salida y meta marcadas en el mapa y en el perfil, sin número; la meta no es un punto', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    fijarTema('vdv2027')
    await abrir(page)
    for (const [clave, texto] of [['salida', 'Salida'], ['meta', 'Meta']] as const) {
      const marcas = page.locator(`[data-testid="ruta-escenario"] [data-marca="${clave}"]`)
      await expect(marcas, `${clave} en mapa y perfil`).toHaveCount(2)
      for (const t of await marcas.locator('text').allTextContents()) { expect(t).toContain(texto); expect(t).not.toMatch(/\d/) }
    }
    await expect(page.locator('[data-parada-mapa]')).toHaveCount(PUNTOS.length)
    await expect(page.getByTestId('ruta-nav').locator('a')).toHaveCount(PUNTOS.length)
    await expect(page.getByTestId('ruta-rumbo')).toContainText('Rumbo a la meta')
  })

  test('nombres de salida y meta del panel: se leen en el mapa y el perfil; vacíos, "Salida" y "Meta" a secas', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    fijarTema('vdv2027')
    sql(`UPDATE eventos SET salida_nombre='ZZ Pampatar Sur', meta_nombre='ZZ El Valle' WHERE id=${eventoId}`)
    try {
      await abrir(page)
      const marcas = (clave: string) => page.locator(`[data-testid="ruta-escenario"] [data-marca="${clave}"] text`)
      for (const t of await marcas('meta').allTextContents()) expect(t).toBe('Meta · ZZ El Valle')
      for (const t of await marcas('salida').allTextContents()) expect(t).toBe('Salida · ZZ Pampatar Sur')
      await expect(page.getByTestId('ruta-rumbo')).toContainText('Rumbo a la meta · ZZ El Valle')
    } finally {
      sql(`UPDATE eventos SET salida_nombre=NULL, meta_nombre=NULL WHERE id=${eventoId}`)
    }
    await abrir(page)
    for (const t of await page.locator('[data-testid="ruta-escenario"] [data-marca="meta"] text').allTextContents()) expect(t).toBe('Meta')
    await expect(page.getByTestId('ruta-rumbo')).toHaveText(/Rumbo a la meta$/)
  })

  test('con 6 puntos visibles la barra muestra 6 números', async ({ page }) => {
    fijarTema('vdv2027')
    sql(`UPDATE evento_puntos SET visible=0 WHERE evento_id=${eventoId} AND numero=7`)
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await abrir(page)
      const enlaces = page.getByTestId('ruta-nav').locator('a')
      await expect(enlaces).toHaveCount(6)
      expect(await enlaces.allInnerTexts()).toEqual(['1', '2', '3', '4', '5', '6'])
      await expect(page.locator('[data-parada-mapa]')).toHaveCount(6)
      await expect(page.locator('[data-marca="meta"]').first()).toBeAttached() // la meta es una marca, no un punto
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
