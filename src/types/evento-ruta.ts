/** Vértice simplificado de la ruta: x, y en el lienzo (0..1000) y f = fracción de distancia acumulada real (0 salida, 1 meta). */
export type RutaVertice = readonly [x: number, y: number, f: number]
/** Muestra del perfil de elevación: f = fracción de distancia, m = metros sobre el nivel del mar. */
export type PerfilMuestra = readonly [f: number, m: number]

/** Geometría pública de la ruta (sale de un GPX con scripts/gpx-a-ruta.mjs). */
export interface RutaDatos {
  /** true mientras el GPX sea un EJEMPLO: la página dice "Recorrido referencial". */
  referencial: boolean
  creador:     string
  kmGpx:       number
  ancho:       number
  alto:        number
  ruta:        readonly RutaVertice[]
  perfil:      readonly PerfilMuestra[]
  eleMin:      number | null
  eleMax:      number | null
}

/** Punto de hidratación colocado sobre la ruta por su km real. */
export interface EstacionRuta {
  numero: number
  km:     number
  f:      number
  x:      number
  y:      number
  /** Y del perfil de elevación (lienzo del perfil) para este punto. */
  yPerfil: number
}
