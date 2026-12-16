// Capturas antes/después del catálogo 360 · fase 4 (solo el negocio ZZ 'zzg-f4-multi'; nunca 33, 55 ni 87).
// Uso: node scripts/capturas-360-f4.mjs <baseURL> <carpeta-salida>
// Recorrido completo por ancho (360, 390, 430, 768, 1280, 1568): portada, categoría, búsqueda, ficha, pedido vacío,
// 1 y 3 productos, pedido desplegado, enviado y error de red; más recortes de los puntos de Carlos (encabezado, chips,
// fila con stepper, final de la página con la barra). Solo roles y textos comunes: sirve para main (antes) y para la rama.
import { mkdirSync } from 'fs'
import path from 'path'
import { chromium } from 'playwright'

const [base = 'http://localhost:3001', out = '.doc/generico-360/v2-f4/despues'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const TODOS = [[360, 780], [390, 844], [430, 932], [768, 1024], [1280, 800], [1568, 900]]
// SOLO=360,390 limita los anchos (repetir una corrida sin rehacer todo).
const ANCHOS = process.env.SOLO ? TODOS.filter(([w]) => process.env.SOLO.split(',').includes(String(w))) : TODOS
const SLUG = 'zzg-f4-multi'
const P1 = 'ZZ4 Acetaminofén 500mg'
const OTROS = ['ZZ4 Refresco 2 L', 'ZZ4 Cuaderno 100 hojas']

const browser = await chromium.launch()
for (const [w, h] of ANCHOS) {
  const movil = w < 1024
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: w < 640, hasTouch: w < 640, locale: 'es-VE' })
  const page = await ctx.newPage()
  page.on('popup', p => p.close().catch(() => {}))
  const foto = async (n, opts = {}) => { await page.waitForTimeout(450); await page.screenshot({ path: path.join(out, `${w}-${n}.png`), ...opts }) }
  const agregar = n => page.getByRole('button', { name: `Agregar ${n}` }).first().click()
  const abrirPedido = async () => {
    if (movil) await page.getByTestId('barra-pedido').getByRole('button', { name: 'Ver pedido' }).click()
  }

  await page.goto(`${base}/catalogo/${SLUG}`, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })
  await foto('01-portada')
  await foto('01b-portada-completa', { fullPage: true })
  await foto('01c-encabezado', { clip: { x: 0, y: 0, width: w, height: 64 } })

  const chips = page.getByRole('navigation', { name: 'Categorías' })
  await chips.getByRole('link', { name: 'ZZ4 Papelería' }).click()
  await page.waitForTimeout(1000)
  await foto('02-categoria')

  // Búsqueda: lupa (teléfono) o barra (computador).
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  if (movil) {
    await page.getByRole('banner').getByRole('button', { name: 'Buscar productos' }).click()
    await page.keyboard.type('ibupro')
  } else {
    const caja = page.getByRole('banner').getByRole('searchbox').or(page.getByRole('banner').getByRole('textbox')).first()
    await caja.fill('ibupro')
  }
  await page.waitForTimeout(800)
  await foto('03-busqueda')
  await page.keyboard.press('Escape')
  await page.goto(`${base}/catalogo/${SLUG}`, { waitUntil: 'networkidle' })

  // Pedido vacío: la bolsa del encabezado (teléfono: abre el pedido; computador: el panel lateral ya está a la vista).
  if (movil) {
    await page.getByRole('banner').getByTestId('encabezado-pedido').click()
    await foto('04-pedido-vacio')
    await page.getByRole('button', { name: 'Cerrar pedido' }).click().catch(() => page.keyboard.press('Escape'))
  } else await foto('04-pedido-vacio')

  await agregar(P1)
  await page.waitForTimeout(300)
  await foto('05-carrito-1')
  await foto('05b-encabezado-1', { clip: { x: 0, y: 0, width: w, height: 64 } })
  for (const p of OTROS) await agregar(p)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await foto('06-carrito-3')
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
  await foto('06b-final-con-barra')
  // Mitad de la página: el título de la siguiente sección y la barra.
  await page.getByRole('heading', { name: /ZZ4 Ferretería/ }).evaluate(el => {
    window.scrollBy({ top: el.getBoundingClientRect().top - (window.innerHeight - 110), behavior: 'instant' })
  })
  await foto('06c-seccion-con-barra')

  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await abrirPedido()
  await foto('07-pedido')
  const hacer = page.getByTestId('hacer-pedido')
  if (await hacer.count()) { await hacer.first().click(); await page.waitForTimeout(600) }
  await foto('08-pedido-desplegado')

  const pedido = movil ? page.getByRole('dialog', { name: 'Tu pedido' }) : page.getByRole('region', { name: 'Tu pedido' })
  await pedido.getByTestId('checkout-name').fill('ZZ Cliente Prueba')
  await pedido.getByTestId('checkout-phone').fill('04121112233')
  // Error de red: el envío falla sin tocar la base.
  await page.route('**/order**', r => (r.request().method() === 'POST' ? r.abort('failed') : r.continue()))
  await pedido.getByTestId('checkout-submit').click()
  await page.waitForTimeout(900)
  await foto('09-error-red')
  await page.unroute('**/order**')
  await pedido.getByTestId('checkout-submit').click()
  await page.waitForTimeout(1500)
  await foto('10-enviado')

  // Ficha del primer producto.
  await page.goto(`${base}/catalogo/${SLUG}`, { waitUntil: 'networkidle' })
  await page.getByRole('link', { name: P1, exact: true }).first().click()
  await page.waitForLoadState('networkidle')
  await foto('11-ficha')
  await ctx.close()
}
await browser.close()
console.log('capturas en', out)
