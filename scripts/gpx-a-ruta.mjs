// Convierte un GPX del recorrido en el JSON estático que pinta "La Ruta" (la ruta es pública: no hay nada secreto).
// Uso: node scripts/gpx-a-ruta.mjs <entrada.gpx> <salida.json>
// Para cambiar el trazado oficial basta volver a correrlo con el GPX del organizador y versionar el JSON.
import { readFileSync, writeFileSync } from 'node:fs'

const [entrada, salida] = process.argv.slice(2)
if (!entrada || !salida) { console.error('Uso: node scripts/gpx-a-ruta.mjs <entrada.gpx> <salida.json>'); process.exit(1) }

const gpx = readFileSync(entrada, 'utf8')
const creador = /<gpx[^>]*\bcreator="([^"]*)"/.exec(gpx)?.[1] ?? ''
const pts = [...gpx.matchAll(/<trkpt\s+lat="([-\d.]+)"\s+lon="([-\d.]+)"\s*>(?:\s*<ele>([-\d.]+)<\/ele>)?/g)]
  .map(m => ({ lat: +m[1], lon: +m[2], ele: m[3] === undefined ? null : +m[3] }))
if (pts.length < 2) { console.error('El GPX no trae puntos de traza (<trkpt>).'); process.exit(1) }

const RAD = Math.PI / 180
const haversine = (a, b) => {
  const dLat = (b.lat - a.lat) * RAD, dLon = (b.lon - a.lon) * RAD
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h))
}
const acum = [0]
for (let i = 1; i < pts.length; i++) acum.push(acum[i - 1] + haversine(pts[i - 1], pts[i]))
const total = acum[acum.length - 1]

// Proyección plana (equirectangular) con el norte arriba.
const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length
const xs = pts.map(p => p.lon * Math.cos(lat0 * RAD))
const ys = pts.map(p => -p.lat)
const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
const escala = 1000 / Math.max(maxX - minX, maxY - minY)
const P = pts.map((_, i) => [(xs[i] - minX) * escala, (ys[i] - minY) * escala])

const distPS = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}
// Douglas–Peucker iterativo (sin recursión profunda): devuelve los índices que sobreviven.
function simplificar(eps) {
  const keep = new Uint8Array(P.length)
  keep[0] = keep[P.length - 1] = 1
  const pila = [[0, P.length - 1]]
  while (pila.length) {
    const [i, j] = pila.pop()
    let max = 0, k = -1
    for (let n = i + 1; n < j; n++) { const d = distPS(P[n], P[i], P[j]); if (d > max) { max = d; k = n } }
    if (k >= 0 && max > eps) { keep[k] = 1; pila.push([i, k], [k, j]) }
  }
  return [...keep].flatMap((v, i) => (v ? [i] : []))
}
const MAX = 400
// Menor tolerancia que deja ≤ MAX vértices (búsqueda binaria): la ruta conserva todo el detalle que cabe.
let idx = simplificar(0)
if (idx.length > MAX) {
  let lo = 0, hi = 50
  for (let n = 0; n < 30; n++) { const mid = (lo + hi) / 2; if (simplificar(mid).length > MAX) lo = mid; else hi = mid }
  idx = simplificar(hi)
}

const r1 = n => Math.round(n * 10) / 10
const r4 = n => Math.round(n * 1e4) / 1e4
const ancho = Math.ceil((maxX - minX) * escala), alto = Math.ceil((maxY - minY) * escala)

// Perfil de elevación: 120 muestras por distancia acumulada.
const conEle = pts.every(p => p.ele !== null)
const perfil = []
if (conEle) {
  const N = 120
  let j = 0
  for (let s = 0; s <= N; s++) {
    const d = (s / N) * total
    while (j < pts.length - 2 && acum[j + 1] < d) j++
    const span = acum[j + 1] - acum[j] || 1
    const t = Math.max(0, Math.min(1, (d - acum[j]) / span))
    perfil.push([r4(s / N), Math.round(pts[j].ele + t * (pts[j + 1].ele - pts[j].ele))])
  }
}
const eles = perfil.map(p => p[1])

const out = {
  referencial: /ejemplo/i.test(creador),
  creador,
  kmGpx: r1(total),
  ancho, alto,
  ruta: idx.map(i => [r1(P[i][0]), r1(P[i][1]), r4(acum[i] / total)]),
  perfil,
  eleMin: eles.length ? Math.min(...eles) : null,
  eleMax: eles.length ? Math.max(...eles) : null,
}
writeFileSync(salida, JSON.stringify(out) + '\n')
console.log(`${pts.length} puntos -> ${out.ruta.length}; ${out.kmGpx} km; ele ${out.eleMin}..${out.eleMax}; referencial=${out.referencial}`)
