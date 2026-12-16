import { test, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, bs, expect, preparar, telefono, usd, whatsappAbierto } from './helpers/catalogo-360'
import { FOTOS_TRANSPARENTES, SLUG_MARCA, SLUG_SIMPLE, sembrarF3 } from './helpers/catalogo-360-f3'

/**
 * Catálogo estándar 360 · fase 3 (pulido tras la revisión de Carlos): pedido en el encabezado, un solo tratamiento de foto,
 * sin avisos internos al cliente, pedido plegado hasta "Hacer pedido", portada entera (o cabecera simple), ancho de contenido
 * e identidad del negocio. Negocios ZZ propios (scripts/seed-catalogo-360-f3-zz.sql); nunca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/catalogo-360-f3.spec.ts
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })

const MARCA = `/catalogo/${SLUG_MARCA}`
const SIMPLE = `/catalogo/${SLUG_SIMPLE}`
let ids = { marca: 0, simple: 0 }

test.beforeAll(async () => { ids = await sembrarF3() })

const articulo = (page: Page, nombre: string) => page.getByRole('article').filter({ has: page.getByRole('link', { name: nombre, exact: true }) })
const agregar = (page: Page, nombre: string) => articulo(page, nombre).getByRole('button', { name: `Agregar ${nombre}` }).first().click()

/** Ningún texto de configuración interna del negocio a la vista del cliente. */
async function sinTextosInternos(page: Page): Promise<void> {
  await expect(page.getByText(/configurad|Configuración|aún no tiene WhatsApp/i)).toHaveCount(0)
}

for (const [ancho, alto] of [[390, 844], [768, 1024], [1280, 800], [1568, 900]] as const) {
  const telefonoUi = ancho < 1024
  test.describe(`${ancho}px`, () => {
    test.use({ viewport: { width: ancho, height: alto }, isMobile: ancho < 640, hasTouch: ancho < 640 })

    test('encabezado: pedido fijo con contador = carrito real ($ y Bs) que abre o lleva al pedido', async ({ page }) => {
      await page.goto(MARCA)
      const enc = page.getByRole('banner')
      const btn = enc.getByTestId('encabezado-pedido')
      await expect(btn).toBeVisible()
      await expect(enc.getByTestId('encabezado-pedido-cant')).toHaveCount(0)
      // Logo del negocio (no iniciales) y nombre en la display del sistema.
      await expect(enc.locator('img[src*="logo.png"]')).toBeVisible()
      expect(await enc.getByText('ZZ F Bodegón La Marca').evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/fraunces/i)

      await agregar(page, 'ZZF Acetaminofén 500 mg')
      await agregar(page, 'ZZF Cerveza Polar 355 ml')
      await agregar(page, 'ZZF Lápiz Mongol')
      await articulo(page, 'ZZF Lápiz Mongol').getByRole('button', { name: /^Agregar uno más/ }).click()
      const total = 2.4 + 1.1 + 0.35 * 2
      await expect(enc.getByTestId('encabezado-pedido-cant')).toHaveText('4')
      // F4: los montos van en la bolsa solo en computador; en teléfono el acceso con montos es la barra inferior.
      const conMontos = telefonoUi ? page.getByTestId('barra-pedido') : btn
      await expect(conMontos).toContainText(usd(total))
      await expect(conMontos).toContainText(bs(total))
      // El contador es la suma del carrito guardado (no un número aparte).
      const suma = await page.evaluate(() => {
        const k = Object.keys(localStorage).find(x => /cart/i.test(x))
        const arr = k ? JSON.parse(localStorage.getItem(k) ?? '[]') as Array<{ qty: number }> : []
        return (Array.isArray(arr) ? arr : []).reduce((a, i) => a + i.qty, 0)
      })
      expect(suma).toBe(4)

      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await btn.click()
      if (telefonoUi) {
        await expect(page.getByRole('dialog', { name: 'Tu pedido' })).toBeVisible()
      } else {
        const panel = page.getByRole('region', { name: 'Tu pedido' })
        await expect(panel).toBeFocused()
        await expect(panel).toBeInViewport()
      }
    })

    test('pedido: primero el resumen; "Hacer pedido" despliega los datos en la misma pantalla', async ({ page }) => {
      await page.goto(MARCA)
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await agregar(page, 'ZZF Curitas x 20')
      if (telefonoUi) await page.getByTestId('barra-pedido').getByRole('button', { name: 'Ver pedido' }).click()
      const pedido = telefonoUi ? page.getByRole('dialog', { name: 'Tu pedido' }) : page.getByRole('region', { name: 'Tu pedido' })
      await expect(pedido.getByTestId('pedido-total')).toContainText(usd(1.25))
      await expect(pedido.getByTestId('pedido-total')).toContainText(bs(1.25))
      await expect(pedido.getByLabel(/^Nombre/)).toHaveCount(0)
      await expect(pedido.getByRole('button', { name: /Enviar pedido/ })).toHaveCount(0)
      await pedido.getByTestId('hacer-pedido').click()
      await expect(pedido.getByLabel(/^Nombre/)).toBeVisible()
      await expect(pedido.getByRole('button', { name: 'Enviar pedido por WhatsApp' })).toBeVisible()
      // Botón principal con el color del negocio (nada de verde fijo).
      const fondo = await pedido.getByRole('button', { name: 'Enviar pedido por WhatsApp' }).evaluate(el => getComputedStyle(el).backgroundColor)
      expect(fondo).not.toBe('rgb(19, 122, 67)')
      await sinTextosInternos(page)
    })

    test('fotos: marco cuadrado, cover por defecto; PNG transparente en contain sin fondo gris', async ({ page }) => {
      await page.goto(MARCA)
      const fotos = page.getByRole('article').locator('img')
      await expect(fotos.first()).toBeVisible()
      for (const img of await fotos.all()) await img.scrollIntoViewIfNeeded()
      await page.waitForTimeout(300)
      const datos = await fotos.evaluateAll(els => els.map(el => {
        const img = el as HTMLImageElement
        const marco = img.parentElement!
        const r = marco.getBoundingClientRect()
        return {
          src: img.currentSrc || img.src, ajuste: getComputedStyle(img).objectFit, recorte: img.dataset.recorte ?? null,
          fondo: getComputedStyle(marco).backgroundColor, ancho: Math.round(r.width), alto: Math.round(r.height),
        }
      }))
      expect(datos.length).toBeGreaterThanOrEqual(10)
      for (const d of datos) {
        expect(Math.abs(d.ancho - d.alto), `marco cuadrado ${d.src}`).toBeLessThanOrEqual(1)
        const transparente = FOTOS_TRANSPARENTES.some(f => d.src.includes(f))
        if (transparente) {
          expect(d.recorte, d.src).toBe('si')
          expect(d.ajuste, d.src).toBe('contain')
          expect(d.fondo, d.src).toBe('rgb(255, 255, 255)')
        } else {
          expect(d.ajuste, d.src).toBe('cover')
        }
      }
    })

    test('portada entera (texto sin cortar) y ancho de contenido', async ({ page }) => {
      await page.goto(MARCA)
      const portada = page.getByTestId('portada')
      await expect(portada).toBeVisible()
      const p = await portada.getByRole('img', { name: /Portada de/ }).evaluate(el => {
        const img = el as HTMLImageElement
        return { ajuste: getComputedStyle(img).objectFit, nw: img.naturalWidth, nh: img.naturalHeight, w: img.clientWidth, h: img.clientHeight }
      })
      // contain = la imagen se ve completa; y la caja respeta su proporción real hasta el tope de alto.
      expect(p.ajuste).toBe('contain')
      expect(p.nw / p.nh).toBeCloseTo(1920 / 800, 1)
      const alturaEntera = p.w / (1920 / 800)
      if (alturaEntera <= p.h + 1) expect(Math.abs(p.h - alturaEntera)).toBeLessThanOrEqual(2)
      // Primer producto en el primer pantallazo del teléfono.
      if (ancho === 390) expect((await page.getByRole('article').first().boundingBox())!.y).toBeLessThan(alto)
      if (ancho >= 1280) {
        const cuerpo = await page.locator('main').evaluate(el => el.parentElement!.getBoundingClientRect().width)
        expect(cuerpo).toBeLessThanOrEqual(1320)
        expect(cuerpo).toBeGreaterThan(1180)
      }
      await sinTextosInternos(page)
    })

    test('sin portada ni logo ni WhatsApp: cabecera simple y pedido normal, sin alarmas', async ({ page }) => {
      await preparar(page)
      await page.goto(SIMPLE)
      await expect(page.getByTestId('portada')).toHaveCount(0)
      const cab = page.getByTestId('cabecera-simple')
      await expect(cab.getByRole('heading', { level: 1, name: 'ZZ F Abasto Simple' })).toBeVisible()
      await expect(cab).toContainText('Todos los días, 7:00 a 19:00')
      await sinTextosInternos(page)
      if (ancho !== 390) return
      await page.evaluate(() => localStorage.clear())
      await page.reload()
      await agregar(page, 'ZZF Cuaderno 100 hojas')
      await page.getByRole('banner').getByTestId('encabezado-pedido').click()
      const pedido = page.getByRole('dialog', { name: 'Tu pedido' })
      await pedido.getByTestId('hacer-pedido').click()
      await expect(pedido.getByTestId('pedido-contacto')).toHaveText('Te contactaremos al número que dejes.')
      await sinTextosInternos(page)
      const nombre = `ZZF Cliente simple ${Date.now()}`
      await pedido.getByLabel(/^Nombre/).fill(nombre)
      await pedido.getByLabel(/^WhatsApp/).fill(telefono())
      await pedido.getByRole('button', { name: 'Enviar pedido', exact: true }).click()
      const numero = (await page.getByTestId('pedido-numero').textContent())!.trim()
      expect(sql(`SELECT order_number FROM orders WHERE business_id=${ids.simple} AND client_name='${nombre}'`)).toBe(numero)
      expect(await whatsappAbierto(page)).toHaveLength(0)
    })
  })
}
