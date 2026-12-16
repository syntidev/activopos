// Capturas antes/después del catálogo 360 · fase 3 (solo negocios ZZ: zzg-f3-marca y zzg-f3-simple; nunca 33, 55 ni 87).
// Uso: node scripts/capturas-360-f3.mjs <baseURL> <carpeta-salida>
// Por ancho (390, 768, 1280, 1568): portada, una categoría, carrito con 1 y con 3 productos, pedido desplegado; y la portada
// del negocio sin portada ni logo. Sirve para main (antes) y para la rama (después): solo usa roles y textos comunes.
import { mkdirSync } from 'fs'
import path from 'path'
import { chromium } from 'playwright'

const [base = 'http://localhost:3001', out = '.doc/generico-360/v2-f3/despues'] = process.argv.slice(2)
mkdirSync(out, { recursive: true })
const ANCHOS = [[390, 844], [768, 1024], [1280, 800], [1568, 900]]
const PRODUCTOS = ['ZZF Acetaminofén 500 mg', 'ZZF Cerveza Polar 355 ml', 'ZZF Lápiz Mongol']

const browser = await chromium.launch()
for (const [w, h] of ANCHOS) {
  const movil = w < 1024
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, isMobile: w < 640, hasTouch: w < 640, locale: 'es-VE' })
  const page = await ctx.newPage()
  page.on('popup', p => p.close())
  const foto = async (n, completa = false) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(out, `${w}-${n}.png`), fullPage: completa }) }

  await page.goto(`${base}/catalogo/zzg-f3-marca`, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })
  await foto('01-portada')
  await page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'ZZF Papelería' }).click()
  await page.waitForTimeout(900)
  await foto('02-categoria')
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.getByRole('button', { name: `Agregar ${PRODUCTOS[0]}` }).first().click()
  await page.waitForTimeout(300)
  await foto('03-carrito-1')
  for (const p of PRODUCTOS.slice(1)) await page.getByRole('button', { name: `Agregar ${p}` }).first().click()
  await page.evaluate(() => window.scrollTo(0, 0))
  await foto('04-carrito-3')
  if (movil) {
    const ver = page.getByTestId('barra-pedido').getByRole('button', { name: 'Ver pedido' })
    await ver.click()
  }
  await foto('05-pedido')
  const hacer = page.getByTestId('hacer-pedido')
  if (await hacer.count()) { await hacer.first().click(); await page.waitForTimeout(600) }
  await foto('06-pedido-desplegado')

  await page.goto(`${base}/catalogo/zzg-f3-simple`, { waitUntil: 'networkidle' })
  await foto('07-simple-portada')
  await page.getByRole('button', { name: `Agregar ${PRODUCTOS[0]}` }).first().click()
  if (movil) await page.getByTestId('barra-pedido').getByRole('button', { name: 'Ver pedido' }).click()
  const hacer2 = page.getByTestId('hacer-pedido')
  if (await hacer2.count()) { await hacer2.first().click(); await page.waitForTimeout(600) }
  await foto('08-simple-pedido')
  await ctx.close()
}
await browser.close()
console.log('capturas en', out)
