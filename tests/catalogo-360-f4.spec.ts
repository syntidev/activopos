import { test, type Locator, type Page } from '@playwright/test'
import { BASE, expect } from './helpers/catalogo-360'
import { SLUG_MULTI, TASA_F4, sembrarF4 } from './helpers/catalogo-360-f4'

/**
 * Catálogo estándar 360 · fase 4 (impeccable): lo que Carlos vio en multi-demo (iPhone, 2026-12-16) convertido en reglas
 * medibles — contador de la bolsa limpio, un solo acceso con montos en teléfono, nombre del negocio en una línea, la barra
 * no tapa el final, un patrón de precio, el control no le roba ancho al nombre y chips con desvanecido.
 * Negocio ZZ propio 'zzg-f4-multi' (scripts/seed-catalogo-360-f4-zz.sql); nunca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/catalogo-360-f4.spec.ts
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })

const HOME = `/catalogo/${SLUG_MULTI}`
const usd = (n: number): string => `$${n.toFixed(2)}`
const bs = (n: number): string => `Bs. ${(n * TASA_F4).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

test.beforeAll(async () => { await sembrarF4() })

type Caja = { x: number; y: number; width: number; height: number }
const caja = async (l: Locator): Promise<Caja> => {
  const b = await l.boundingBox()
  expect(b, 'el elemento tiene caja').not.toBeNull()
  return b as Caja
}
const dentro = (a: Caja, b: Caja): boolean =>
  a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5
const cruzan = (a: Caja, b: Caja): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const articulo = (page: Page, nombre: string): Locator =>
  page.getByRole('article').filter({ has: page.getByRole('link', { name: nombre, exact: true }) })
const agregar = (page: Page, nombre: string): Promise<void> =>
  articulo(page, nombre).getByRole('button', { name: new RegExp(`^Agregar (0,5 kg de )?${nombre}$`) }).click()

async function limpio(page: Page): Promise<void> {
  await page.goto(HOME)
  await page.evaluate(() => { try { localStorage.clear() } catch { /* sin almacenamiento */ } })
  await page.reload()
  await expect(page.getByRole('article').first()).toBeVisible()
}

for (const [ancho, alto] of [[360, 780], [390, 844], [430, 932], [768, 1024], [1280, 800], [1568, 900]] as const) {
  const telefonoUi = ancho < 1024
  test.describe(`${ancho}px`, () => {
    test.use({ viewport: { width: ancho, height: alto }, isMobile: ancho < 640, hasTouch: ancho < 640 })

    test('bolsa: el contador queda dentro del botón, no tapa el ícono y tiene contraste AA', async ({ page }) => {
      await limpio(page)
      const btn = page.getByRole('banner').getByTestId('encabezado-pedido')
      await expect(page.getByTestId('encabezado-pedido-cant')).toHaveCount(0)
      await agregar(page, 'ZZ4 Acetaminofén 500mg')
      await agregar(page, 'ZZ4 Refresco 2 L')
      const cant = page.getByTestId('encabezado-pedido-cant')
      await expect(cant).toHaveText('2')
      const [b, i, c] = [await caja(btn), await caja(page.getByTestId('encabezado-pedido-icono')), await caja(cant)]
      expect(dentro(c, b), 'el contador no se sale del botón').toBe(true)
      expect(cruzan(c, i), 'el contador no se monta sobre la bolsa').toBe(false)
      expect(b.height).toBeGreaterThanOrEqual(44)
      expect(b.width).toBeGreaterThanOrEqual(44)
      // Grilla de 4 px y contraste del número sobre su pastilla.
      expect(c.height % 4).toBe(0)
      const ratio = await cant.evaluate(el => {
        const rgb = (s: string): number[] => (s.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number)
        const lum = (s: string): number => {
          const [r, g, b] = rgb(s).map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 })
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const st = getComputedStyle(el)
        const [l1, l2] = [lum(st.color), lum(st.backgroundColor)].sort((a, z) => z - a)
        return (l1 + 0.05) / (l2 + 0.05)
      })
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    })

    test('un solo acceso con montos en teléfono; el nombre del negocio en una línea', async ({ page }) => {
      await limpio(page)
      await agregar(page, 'ZZ4 Acetaminofén 500mg')
      const enc = page.getByRole('banner')
      const montos = enc.getByTestId('encabezado-pedido-montos')
      if (telefonoUi) {
        await expect(montos).toBeHidden()
        const barra = page.getByTestId('barra-pedido')
        await expect(barra).toContainText(usd(3.5))
        await expect(barra).toContainText(bs(3.5))
        // Ningún otro elemento a la vista repite el total.
        const visibles = await page.getByText(bs(3.5), { exact: true }).evaluateAll(els => els.filter(el => {
          const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden'
        }).length)
        expect(visibles - (await page.getByRole('article').getByText(bs(3.5), { exact: true }).count())).toBe(1)
      } else {
        await expect(montos).toBeVisible()
        await expect(montos).toContainText(usd(3.5))
        await expect(montos).toContainText(bs(3.5))
      }
      const nombre = enc.getByText('ZZ Abasto Multi Demo', { exact: true })
      const lineas = await nombre.evaluate(el => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
      expect(lineas).toBe(1)
      await expect(nombre).toHaveCSS('white-space', 'nowrap')
      await expect(nombre).toHaveCSS('text-overflow', 'ellipsis')
    })

    test('la barra no tapa el final de la página (última fila y pie)', async ({ page }) => {
      test.skip(!telefonoUi, 'la barra inferior solo existe por debajo de 1024 px')
      await limpio(page)
      await agregar(page, 'ZZ4 Acetaminofén 500mg')
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
      await page.waitForTimeout(300)
      const barra = await caja(page.getByTestId('barra-pedido'))
      const ultima = await caja(page.getByRole('article').last())
      expect(ultima.y + ultima.height, 'la última fila termina por encima de la barra').toBeLessThanOrEqual(barra.y)
      const pie = await page.getByRole('contentinfo').evaluate(el => {
        const hijos = [...el.querySelectorAll('a, button, p, span')].filter(h => h.getBoundingClientRect().height > 0)
        return Math.max(...hijos.map(h => h.getBoundingClientRect().bottom))
      })
      expect(pie, 'el último texto del pie queda por encima de la barra').toBeLessThanOrEqual(barra.y)
    })

    test('precio: el mismo patrón en todas las filas ($ arriba protagonista, Bs abajo)', async ({ page }) => {
      await limpio(page)
      await agregar(page, 'ZZ4 Acetaminofén 500mg')
      await agregar(page, 'ZZ4 Queso blanco duro')
      const filas = await page.getByTestId('precio-fila').evaluateAll(els => els.map(el => {
        const u = el.children[0] as HTMLElement
        const b = el.children[1] as HTMLElement
        const ru = u.getBoundingClientRect(); const rb = b.getBoundingClientRect()
        return {
          texto: el.textContent ?? '', dos: rb.top >= ru.bottom - 1, izq: Math.abs(ru.left - rb.left) < 1,
          usdPx: parseFloat(getComputedStyle(u).fontSize), bsPx: parseFloat(getComputedStyle(b).fontSize),
          usdPeso: Number(getComputedStyle(u).fontWeight), bsPeso: Number(getComputedStyle(b).fontWeight),
          tapado: (() => {
            const art = el.closest('article')!
            const ctrl = art.querySelector('[class*="control"]')?.getBoundingClientRect()
            return !!ctrl && ctrl.width > 0 && rb.right > ctrl.left + 0.5 && rb.bottom > ctrl.top && rb.top < ctrl.bottom
          })(),
        }
      }))
      expect(filas.length).toBeGreaterThanOrEqual(12)
      for (const f of filas) {
        expect(f.dos, `${f.texto}: $ y Bs en dos líneas`).toBe(true)
        expect(f.izq, `${f.texto}: alineados a la izquierda`).toBe(true)
        expect(f.usdPx).toBeGreaterThan(f.bsPx)
        expect(f.bsPx).toBeGreaterThanOrEqual(14)
        expect(f.bsPeso).toBeGreaterThanOrEqual(600)
        expect(f.usdPeso).toBeGreaterThanOrEqual(f.bsPeso)
        expect(f.tapado, `${f.texto}: el Bs no queda debajo del control`).toBe(false)
      }
      expect(new Set(filas.map(f => `${f.usdPx}/${f.bsPx}`)).size).toBe(1)
    })

    test('el nombre ocupa el mismo ancho con "+" y con el paso "− N +"', async ({ page }) => {
      await limpio(page)
      const nombre = (n: string): Locator => articulo(page, n).getByRole('heading')
      const antes = await caja(nombre('ZZ4 Acetaminofén 500mg'))
      const vecina = await caja(nombre('ZZ4 Ibuprofeno 400mg x 10'))
      await agregar(page, 'ZZ4 Acetaminofén 500mg')
      await expect(articulo(page, 'ZZ4 Acetaminofén 500mg').getByRole('group', { name: /Cantidad/ })).toBeVisible()
      const despues = await caja(nombre('ZZ4 Acetaminofén 500mg'))
      expect(Math.abs(despues.width - antes.width)).toBeLessThan(1)
      expect(Math.abs(despues.height - antes.height)).toBeLessThan(1)
      expect(Math.abs(despues.width - vecina.width), 'misma anchura que la fila con "+"').toBeLessThan(1)
      // Por peso: el paso más ancho ("− 0,5 kg +") tampoco quita ancho al nombre.
      const queso = await caja(nombre('ZZ4 Queso blanco duro'))
      await agregar(page, 'ZZ4 Queso blanco duro')
      await expect(articulo(page, 'ZZ4 Queso blanco duro').getByRole('group', { name: /Cantidad/ })).toBeVisible()
      expect(Math.abs((await caja(nombre('ZZ4 Queso blanco duro'))).width - queso.width)).toBeLessThan(1)
    })

    test('chips de categoría: desvanecido donde sigue la pista y la activa a la vista', async ({ page }) => {
      await limpio(page)
      const pista = page.getByTestId('pestanas-pista')
      const mascara = await pista.evaluate(el => getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage)
      expect(mascara).toContain('linear-gradient')
      const desborda = await pista.evaluate(el => el.scrollWidth > el.clientWidth + 1)
      if (desborda) {
        await expect(pista).toHaveAttribute('data-mas-der', '')
        await expect(pista).not.toHaveAttribute('data-mas-izq', '')
      } else {
        await expect(pista).not.toHaveAttribute('data-mas-der', '')
      }
      // Al final de la página la última sección (corta) queda activa y entera a la vista.
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
      const activa = pista.getByRole('link', { name: 'ZZ4 Limpieza' })
      await expect(activa).toHaveAttribute('aria-current', 'true')
      await expect.poll(async () => {
        const [p, a] = [await caja(pista), await caja(activa)]
        return a.x >= p.x - 0.5 && a.x + a.width <= p.x + p.width + 0.5
      }, { message: 'la categoría activa queda entera a la vista' }).toBe(true)
      if (desborda) await expect(pista).toHaveAttribute('data-mas-izq', '')
      // De vuelta arriba (portada): ninguna categoría queda marcada como activa.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      await expect(pista.locator('[aria-current="true"]')).toHaveCount(0)
      // Con prefers-reduced-motion el catálogo no anima el desplazamiento (globals.css pone smooth en html).
      await page.emulateMedia({ reducedMotion: 'reduce' })
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('auto')
    })

    test('toques de 44 px en encabezado, filas y chips', async ({ page }) => {
      await limpio(page)
      await agregar(page, 'ZZ4 Acetaminofén 500mg')
      const chicos = await page.evaluate(() => {
        const sel = 'header button, header a, article button, article a[href^="https://wa.me"], nav[aria-label="Categorías"] a'
        return [...document.querySelectorAll<HTMLElement>(sel)].filter(el => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && r.height > 0 && (r.width < 43.5 || r.height < 43.5)
        }).map(el => el.getAttribute('aria-label') ?? el.textContent)
      })
      expect(chicos).toEqual([])
    })
  })
}
