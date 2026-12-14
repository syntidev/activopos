import datos from '@/data/ruta-vdv-2027.json'
import type { EstacionRuta, PerfilMuestra, RutaDatos, RutaVertice } from '@/types/evento-ruta'

/** Ruta del Gran Fondo. Para el trazado oficial: node scripts/gpx-a-ruta.mjs <gpx> src/data/ruta-vdv-2027.json y versionar el JSON. */
export const RUTA: RutaDatos = datos as unknown as RutaDatos

/** Lienzo del perfil de elevación (unidades del viewBox). */
export const PERFIL_ANCHO = 1000
export const PERFIL_ALTO = 170
const PERFIL_MARGEN = 10

const r1 = (n: number): number => Math.round(n * 10) / 10
const acotar = (f: number): number => Math.min(1, Math.max(0, f))

/** Primer índice cuya fracción acumulada es ≥ f (búsqueda binaria). */
function indiceDe(fs: readonly number[], f: number): number {
  let lo = 0
  let hi = fs.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (fs[mid] < f) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Posición (x, y) sobre la ruta en la fracción de distancia f (interpolación lineal entre vértices). */
export function posicionEn(ruta: readonly RutaVertice[], f: number): { x: number; y: number } {
  const t = acotar(f)
  const i = Math.max(1, indiceDe(ruta.map(v => v[2]), t))
  const a = ruta[i - 1]
  const b = ruta[i]
  const span = b[2] - a[2]
  const u = span > 0 ? (t - a[2]) / span : 0
  return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u }
}

/** Trazo SVG de la ruta completa. */
export function trazadoRuta(ruta: readonly RutaVertice[]): string {
  return ruta.map((v, i) => `${i === 0 ? 'M' : 'L'}${v[0]} ${v[1]}`).join('')
}

/** Metros a la fracción de distancia f (interpolado). null si el GPX no trae elevación. */
export function alturaEn(perfil: readonly PerfilMuestra[], f: number): number | null {
  if (perfil.length === 0) return null
  const t = acotar(f)
  const i = Math.max(1, indiceDe(perfil.map(m => m[0]), t))
  const a = perfil[i - 1]
  const b = perfil[i] ?? a
  const span = b[0] - a[0]
  const u = span > 0 ? (t - a[0]) / span : 0
  return a[1] + (b[1] - a[1]) * u
}

/** Y del perfil (lienzo PERFIL_ALTO) para una altura en metros. */
export function yDelPerfil(m: number, datosRuta: RutaDatos): number {
  const { eleMin, eleMax } = datosRuta
  if (eleMin === null || eleMax === null || eleMax <= eleMin) return PERFIL_ALTO / 2
  const u = (m - eleMin) / (eleMax - eleMin)
  return r1(PERFIL_ALTO - PERFIL_MARGEN - u * (PERFIL_ALTO - 2 * PERFIL_MARGEN))
}

/** Línea y área cerrada del perfil de elevación. Vacíos si el GPX no trae elevación. */
export function perfilRuta(datosRuta: RutaDatos): { linea: string; area: string } {
  if (datosRuta.perfil.length === 0) return { linea: '', area: '' }
  const pts = datosRuta.perfil.map(([f, m]) => `${r1(f * PERFIL_ANCHO)} ${yDelPerfil(m, datosRuta)}`)
  const linea = `M${pts.join('L')}`
  return { linea, area: `${linea}L${PERFIL_ANCHO} ${PERFIL_ALTO}L0 ${PERFIL_ALTO}Z` }
}

/** Coloca cada punto sobre la ruta por su km real (km / km totales del evento = fracción de la distancia acumulada). */
export function estacionesRuta(puntos: readonly { numero: number; km: number }[], kilometros: number, datosRuta: RutaDatos = RUTA): EstacionRuta[] {
  return puntos.map(p => {
    const f = acotar(kilometros > 0 ? p.km / kilometros : 0)
    const { x, y } = posicionEn(datosRuta.ruta, f)
    const m = alturaEn(datosRuta.perfil, f)
    return { numero: p.numero, km: p.km, f: Math.round(f * 1e4) / 1e4, x: r1(x), y: r1(y), yPerfil: m === null ? PERFIL_ALTO / 2 : yDelPerfil(m, datosRuta) }
  })
}

/** Rótulo de un extremo de La Ruta: "Meta · El Valle", o "Meta" si el panel no le puso nombre. */
export const etiquetaExtremo = (base: string, nombre: string | null): string => (nombre ? `${base} · ${nombre}` : base)
