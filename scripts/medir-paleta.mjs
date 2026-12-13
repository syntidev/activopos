// Mide la proporción de vino y de oscuro por pantalla en el sitio del evento (paleta del maillot 200K).
// Uso: node scripts/medir-paleta.mjs [--base http://localhost:3109] [--slug zzb-pruebas] [--out carpeta-de-capturas]
// Recorre portada, La Ruta, /patrocinantes y /kit a 390 y 1280, con un salto de scroll de medio alto de pantalla.
// vino   = tono rojo (h < 15° o > 345°), s > 0,45 y v entre 0,25 y 0,75
// oscuro = v < 0,25
// campo oscuro = píxeles con v < 0,30 que caen dentro de una ventana 40×40 totalmente oscura (no cuenta texto ni líneas). Meta: ≤ 3 %.
// fondo = luminosidad media (V de HSV) de cada pantalla sin imágenes de producto ni logos. Meta: ≥ 0,90 (≥ 0,85 en la última, la del pie).
// fondo gris = % de píxeles con v < 0,80 dentro de una ventana 16×16 totalmente gris (no cuenta texto ni líneas ni imágenes). Meta: ≤ 15 %.
// --reducido emula prefers-reduced-motion (confeti ya asentado).
import { chromium } from '@playwright/test'
import sharp from 'sharp'
import fs from 'node:fs'

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d }
const BASE = arg('base', 'http://localhost:3109')
const SLUG = arg('slug', 'zzb-pruebas')
const OUT = arg('out', '')
const META_VINO = 6
const META_CAMPO = 3
const VENTANA = 40
const META_V = 0.9
const META_V_PIE = 0.85
const META_GRIS = 15
const VENTANA_GRIS = 16
const UMBRAL_GRIS = 0.8
const TODAS = process.argv.includes('--todas')
const REDUCIDO = process.argv.includes('--reducido')
const PAGINAS = [['portada', ''], ['ruta', '/ruta'], ['patrocinantes', '/patrocinantes'], ['kit', '/kit']]
const ANCHOS = [[390, 844], [1280, 800]]

/** % de píxeles que pertenecen a un campo oscuro: la unión de todas las ventanas VENTANA×VENTANA donde todo es v < 0,30. */
async function campoOscuro(png, umbral = 0.3, VENTANA = 40, excluir = null) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h, channels: c } = info
  const ancho = w + 1
  const suma = new Int32Array(ancho * (h + 1)) // imagen integral de la máscara oscura
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * c
    const oscuro = Math.max(data[i], data[i + 1], data[i + 2]) / 255 < umbral && !(excluir && excluir[y * w + x]) ? 1 : 0
    suma[(y + 1) * ancho + x + 1] = oscuro + suma[y * ancho + x + 1] + suma[(y + 1) * ancho + x] - suma[y * ancho + x]
  }
  const a2 = w + 2
  const dif = new Int32Array(a2 * (h + 2)) // diferencias 2D: une las ventanas sin recorrerlas una a una
  for (let y = 0; y + VENTANA <= h; y++) for (let x = 0; x + VENTANA <= w; x++) {
    const llena = suma[(y + VENTANA) * ancho + x + VENTANA] - suma[y * ancho + x + VENTANA] - suma[(y + VENTANA) * ancho + x] + suma[y * ancho + x]
    if (llena !== VENTANA * VENTANA) continue
    dif[y * a2 + x]++; dif[y * a2 + x + VENTANA]--; dif[(y + VENTANA) * a2 + x]--; dif[(y + VENTANA) * a2 + x + VENTANA]++
  }
  let cubierto = 0
  const col = new Int32Array(w + 1)
  for (let y = 0; y < h; y++) {
    let fila = 0
    for (let x = 0; x < w; x++) { fila += dif[y * a2 + x]; col[x] += fila; if (col[x] > 0) cubierto++ }
  }
  return (cubierto / (w * h)) * 100
}

/** Máscara (1 = excluido) con los rectángulos CSS de imágenes de producto y logos. */
function mascara(w, h, rects) {
  const m = new Uint8Array(w * h)
  for (const [x0, y0, x1, y1] of rects) {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x1)); x++) m[y * w + x] = 1
  }
  return m
}

/** Luminosidad media (V de HSV) de lo que no es imagen ni logo. */
async function vMedia(png, excluir) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  let suma = 0, n = 0
  for (let p = 0; p < info.width * info.height; p++) {
    if (excluir[p]) continue
    const i = p * info.channels
    suma += Math.max(data[i], data[i + 1], data[i + 2]) / 255; n++
  }
  return n ? suma / n : 1
}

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
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: REDUCIDO ? 'reduce' : 'no-preference' })
  for (const [nombre, ruta] of PAGINAS) {
    const page = await ctx.newPage()
    await page.goto(`${BASE}/evento/${SLUG}${ruta}`, { waitUntil: 'networkidle' })
    await page.waitForTimeout(4500) // el telón de la antesala termina de abrirse
    await page.addStyleTag({ content: 'html{scroll-behavior:auto!important}' })
    const alto = await page.evaluate(() => document.documentElement.scrollHeight)
    const medidas = []
    const campos = []
    const vsMedia = []
    const grises = []
    let esperoMeta = REDUCIDO
    let k = 0
    for (let y = 0; y < alto - h / 2; y += Math.round(h / 2)) {
      await page.evaluate(v => window.scrollTo({ top: v, behavior: 'instant' }), y)
      await page.waitForTimeout(220)
      // la celebración de la meta dura ~2,5 s: se mide con el confeti ya asentado
      if (!esperoMeta && await page.evaluate(vh => { const m = document.querySelector('[data-meta]'); return !!m && m.getBoundingClientRect().top < vh * 0.7 }, h)) { await page.waitForTimeout(3200); esperoMeta = true }
      const png = await page.screenshot()
      medidas.push(await medir(png))
      campos.push(await campoOscuro(png))
      const rects = await page.evaluate(() => [...document.querySelectorAll('img, video, canvas, [role="img"], [data-tono]')].map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }))
      const excl = mascara(w, h, rects)
      vsMedia.push(await vMedia(png, excl))
      grises.push(await campoOscuro(png, UMBRAL_GRIS, VENTANA_GRIS, excl))
      if (OUT && (TODAS || k % 2 === 0)) fs.writeFileSync(`${OUT}/${nombre}-${w}-${String(k).padStart(2, '0')}.png`, png)
      k++
    }
    if (TODAS) console.log(nombre, w, 'V por pantalla:', vsMedia.map(v => v.toFixed(2)).join(' '))
    const vs = medidas.map(m => m[0]), os = medidas.map(m => m[1])
    const prom = a => a.reduce((x, y) => x + y, 0) / a.length
    filas.push({ pagina: nombre, ancho: w, pantallas: medidas.length, vinoProm: prom(vs), vinoMax: Math.max(...vs), oscuroProm: prom(os), oscuroMax: Math.max(...os), peor: campos.indexOf(Math.max(...campos)), campoProm: prom(campos), campoMax: Math.max(...campos), vMin: Math.min(...vsMedia.slice(0, -1).concat(vsMedia.length > 1 ? [] : vsMedia)), vPie: vsMedia[vsMedia.length - 1], vProm: prom(vsMedia), grisMax: Math.max(...grises) })
    await page.close()
  }
  await ctx.close()
}
await browser.close()
const f = x => x.toFixed(1).padStart(5)
console.log('pagina          ancho  pant  vino prom  vino max  oscuro prom  oscuro max  campo prom  campo max  (pantalla)  V media  V min  V pie  gris max')
for (const r of filas) console.log(`${r.pagina.padEnd(15)} ${String(r.ancho).padStart(5)} ${String(r.pantallas).padStart(5)}  ${f(r.vinoProm)}%    ${f(r.vinoMax)}%     ${f(r.oscuroProm)}%      ${f(r.oscuroMax)}%      ${f(r.campoProm)}%     ${f(r.campoMax)}%  #${r.peor}   ${r.vProm.toFixed(2)}    ${r.vMin.toFixed(2)}   ${r.vPie.toFixed(2)}   ${f(r.grisMax)}%`)
const falla = filas.filter(r => r.vinoMax > META_VINO || r.campoMax > META_CAMPO || r.vMin < META_V || r.vPie < META_V_PIE || r.grisMax > META_GRIS)
console.log(falla.length ? `\nFALLA: vino > ${META_VINO}%, campo oscuro > ${META_CAMPO}%, V < ${META_V} (pie ${META_V_PIE}) o gris > ${META_GRIS}% en ${falla.map(r => `${r.pagina}@${r.ancho}`).join(', ')}` : `\nOK: vino ≤ ${META_VINO}%, campo oscuro ≤ ${META_CAMPO}%, V ≥ ${META_V} (pie ${META_V_PIE}) y gris ≤ ${META_GRIS}% en todas las pantallas`)
process.exit(falla.length ? 1 : 0)
