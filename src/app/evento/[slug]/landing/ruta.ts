/** Geometría del mapa esquemático de la ruta: una curva fija y los puntos colocados en su km real sobre ella. */

export const MAPA_ANCHO = 400
export const MAPA_ALTO = 90
const MARGEN = 14
const MUESTRAS = 96

/** Posición (x, y) de la curva en la fracción t de la ruta (0 = salida, 1 = meta). */
export function puntoDeRuta(t: number): { x: number; y: number } {
  const f = Math.min(1, Math.max(0, t))
  return {
    x: MARGEN + (MAPA_ANCHO - 2 * MARGEN) * f,
    y: MAPA_ALTO / 2 + 24 * Math.sin(f * Math.PI * 2.5 + 0.7) * (1 - 0.25 * f),
  }
}

const r1 = (n: number): string => (Math.round(n * 10) / 10).toString()

/** Trazo de la ruta completa (polilínea fina: a 96 muestras se lee como curva). */
export function trazoRuta(): string {
  return Array.from({ length: MUESTRAS + 1 }, (_, i) => {
    const p = puntoDeRuta(i / MUESTRAS)
    return `${i === 0 ? 'M' : 'L'}${r1(p.x)} ${r1(p.y)}`
  }).join('')
}

export interface MarcadorRuta { numero: number; km: number; x: number; y: number }

/** Marcadores en su km real. Un km fuera de 0..total se pega al extremo en vez de salirse del mapa. */
export function marcadoresRuta(puntos: readonly { numero: number; km: number }[], totalKm: number): MarcadorRuta[] {
  return puntos.map(p => {
    const { x, y } = puntoDeRuta(totalKm > 0 ? p.km / totalKm : 0)
    return { numero: p.numero, km: p.km, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }
  })
}
