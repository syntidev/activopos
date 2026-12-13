// Mide la proporción de vino y de oscuro por pantalla en el sitio del evento (paleta del maillot 200K).
// Uso: node scripts/medir-paleta.mjs [--base http://localhost:3109] [--slug zzb-pruebas] [--out carpeta-de-capturas]
// Recorre portada, La Ruta, /patrocinantes y /kit a 390 y 1280, con un salto de scroll de medio alto de pantalla.
// vino   = tono rojo (h < 15° o > 345°), s > 0,45 y v entre 0,25 y 0,75
// oscuro = v < 0,25
import { chromium } from '@playwright/test'
import sharp from 'sharp'
import fs from 'node:fs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3109')
const SLUG = arg('slug', 'zzb-pruebas')
const OUT = arg('out', '')
const META_VINO = 6
const PAGINAS = [['portada', ''], ['ruta', '/ruta'], ['patrocinantes', '/patrocinantes'], ['kit', '/kit']]
const ANCHOS = [[390, 844], [1280, 800]]

/** % de píxeles vino y oscuros de un PNG. */
async function medir(png) {
  const { data, info } = await sharp(png).resize({ width: 200 }).raw().toBuffer({ resolveWithObject: true })
  let vino = 0, oscuro = 0
  const n = info.width * info.height
  for (let i = 0; i < n; i++) {
    const r = data[i * info.channels] / 255, g = data[i * info.channels + 1] / 255, b = data[i * info.channels + 2] / 255
    const v = Math.max(r, g, b), d = v - Math.min(r, g, b)
    const s = v === 0 ? 0 : d / v
    let h = 0
    if (d > 0) h = v === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : v === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60
    if (v < 0.25) oscuro++
    else if ((h < 15 || h > 345) && s > 0.45 && v <= 0.75) vino++
  }
  return [(vino / n) * 100, (oscuro / n) * 100]
}

const browser = await chromium.launch()
const filas = []
if (OUT) fs.mkdirSync(OUT, { recursive: true })
for (const [w, h] of ANCHOS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } })
  for (const [nombre, ruta] of PAGINAS) {
    const page = await ctx.newPage()
    await page.goto(`${BASE}/evento/${SLUG}${ruta}`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(4500) // el telón de la antesala termina de abrirse
    await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' })
    const alto = await page.evaluate(() => document.documentElement.scrollHeight)
    const medidas = []
    let k = 0
    for (let y = 0; y < alto - h / 2; y += Math.round(h / 2)) {
      await page.evaluate(v => window.scrollTo({ top: v, behavior: 'instant' }), y)
      await page.waitForTimeout(220)
      const png = await page.screenshot()
      medidas.push(await medir(png))
      if (OUT && k % 2 === 0) fs.writeFileSync(`${OUT}/${nombre}-${w}-${String(k).padStart(2, '0')}.png`, png)
      k++
    }
    const vs = medidas.map(m => m[0]), os = medidas.map(m => m[1])
    const prom = a => a.reduce((x, y) => x + y, 0) / a.length
    filas.push({ pagina: nombre, ancho: w, pantallas: medidas.length, vinoProm: prom(vs), vinoMax: Math.max(...vs), oscuroProm: prom(os), oscuroMax: Math.max(...os) })
    await page.close()
  }
  await ctx.close()
}
await browser.close()
const f = x => x.toFixed(1).padStart(5)
console.log('pagina          ancho  pant  vino prom  vino max  oscuro prom  oscuro max')
for (const r of filas) console.log(`${r.pagina.padEnd(15)} ${String(r.ancho).padStart(5)} ${String(r.pantallas).padStart(5)}  ${f(r.vinoProm)}%    ${f(r.vinoMax)}%     ${f(r.oscuroProm)}%      ${f(r.oscuroMax)}%`)
const falla = filas.filter(r => r.vinoMax > META_VINO)
console.log(falla.length ? `\nFALLA: vino > ${META_VINO}% en ${falla.map(r => `${r.pagina}@${r.ancho}`).join(', ')}` : `\nOK: vino ≤ ${META_VINO}% en todas las pantallas`)
process.exit(falla.length ? 1 : 0)
