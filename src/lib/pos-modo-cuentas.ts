import { plano } from '@/lib/catalog-deportes'

/**
 * Modo Caja restaurante ("cuentas en lista"): interruptor por negocio en business.settings.pos_modo_cuentas.
 * Ausente o false = POS de siempre (pestañas). Sin schema: vive en el JSON de settings.
 * Las cuentas abiertas SON los borradores del POS (Sale status='draft'); aquí no hay otro modelo.
 */

/** Con el modo activo el tope de tickets abiertos por cajero sube al máximo permitido por la validación de Configuración. */
export const MODO_CUENTAS_MAX_TICKETS = 50
const DEFAULT_MAX_TICKETS = 5

/** Umbrales de envejecimiento de una cuenta abierta, en minutos. Cambiar aquí cambia la lista entera. */
export const ENVEJECIMIENTO_MIN = { ambar: 30, rojo: 60 } as const

export type EdadCuenta = 'normal' | 'ambar' | 'rojo'

export function readModoCuentas(settings: unknown): boolean {
  const s = settings as Record<string, unknown> | null | undefined
  return s?.pos_modo_cuentas === true
}

/** Tope efectivo de tickets abiertos por cajero: el configurado, o 50 con el Modo Caja restaurante. */
export function maxOpenTicketsFor(b: { max_open_tickets: number | null; settings: unknown } | null): number {
  if (!b) return DEFAULT_MAX_TICKETS
  return readModoCuentas(b.settings) ? MODO_CUENTAS_MAX_TICKETS : (b.max_open_tickets ?? DEFAULT_MAX_TICKETS)
}

/** Minutos enteros transcurridos desde `desde` hasta `ahora`. */
export function minutosDesde(desde: Date | string, ahora: Date = new Date()): number {
  const t = typeof desde === 'string' ? Date.parse(desde) : desde.getTime()
  if (!Number.isFinite(t)) return 0
  return Math.max(0, Math.floor((ahora.getTime() - t) / 60_000))
}

export function edadCuenta(minutos: number): EdadCuenta {
  if (minutos >= ENVEJECIMIENTO_MIN.rojo) return 'rojo'
  if (minutos >= ENVEJECIMIENTO_MIN.ambar) return 'ambar'
  return 'normal'
}

/** Una cuenta VACÍA (0 platos) más vieja que esto no se lista en "Abiertas" (no se borra: sigue siendo su borrador). */
export const VACIA_OCULTA_MIN = 24 * 60

/** Edad visible de una fila: una cuenta sin platos no envejece (nada que cobrar, nada que alertar). */
export function edadFila(platos: number, minutos: number): EdadCuenta {
  return platos === 0 ? 'normal' : edadCuenta(minutos)
}

/** ¿Se lista la cuenta? Las vacías de más de 24 h son ruido: quedan fuera de la lista y del contador "Abiertas". */
export function cuentaVisible(platos: number, minutos: number): boolean {
  return platos > 0 || minutos < VACIA_OCULTA_MIN
}

/** "12 min", "1 h 05", "3 h": legible de un vistazo. */
export function formatoMinutos(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, '0')}`
}

/** Un producto "Extra" (huevo, queso…) se agrupa bajo el plato anterior. Regla: su nombre, sin tildes, empieza por "extra". */
export const esExtra = (nombreProducto: string): boolean => /^extras?\b/.test(plano(nombreProducto))

/** "Para llevar" si la etiqueta lo dice; si no, la cuenta es de consumo en el local. */
export const tipoServicio = (etiqueta: string): 'Local' | 'Para llevar' => (/llevar/.test(plano(etiqueta)) ? 'Para llevar' : 'Local')

export interface LineaAgrupable { product_name: string }

/** Agrupa cada línea "Extra" bajo el último plato que la precede. Un extra sin plato antes queda como línea propia. */
export function agruparExtras<T extends LineaAgrupable>(lineas: readonly T[]): { plato: T; extras: T[] }[] {
  const grupos: { plato: T; extras: T[] }[] = []
  for (const l of lineas) {
    const ultimo = grupos[grupos.length - 1]
    if (esExtra(l.product_name) && ultimo && !esExtra(ultimo.plato.product_name)) ultimo.extras.push(l)
    else grupos.push({ plato: l, extras: [] })
  }
  return grupos
}

/* ── Tolerancia a errores de escritura ─────────────────────────────────────────────────────────────── */

/** Palabras de 5 letras o más admiten 1 error; las más cortas deben coincidir. */
export const FUZZY_MIN_LETRAS = 5
export const FUZZY_MAX_ERRORES = 1

/**
 * Distancia de Damerau (alineación óptima): inserción, borrado, sustitución o TRANSPOSICIÓN de dos letras vecinas
 * cuentan 1 cada una. "smahs" → "smash" = 1 (una transposición), no 2 como en Levenshtein.
 */
export function distanciaOSA(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + costo)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

/** Palabra del vocabulario a 1 error de `palabra` (≥5 letras); null si ninguna o si ya existe tal cual. */
export function corregirPalabra(palabra: string, vocabulario: ReadonlySet<string>): string | null {
  const w = plano(palabra)
  if (w.length < FUZZY_MIN_LETRAS || vocabulario.has(w)) return null
  let mejor: string | null = null
  let mejorDist = FUZZY_MAX_ERRORES + 1
  vocabulario.forEach(c => {
    if (Math.abs(c.length - w.length) > FUZZY_MAX_ERRORES) return
    const dist = distanciaOSA(w, c)
    if (dist < mejorDist) { mejor = c; mejorDist = dist }
  })
  return mejorDist <= FUZZY_MAX_ERRORES ? mejor : null
}

/** Palabras (≥3 letras, sin números) de los nombres de productos: el vocabulario contra el que se corrige. */
export function vocabularioDe(nombres: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const n of nombres) for (const w of plano(n).split(/[^a-z0-9]+/)) if (w.length >= 3 && !/^\d+$/.test(w)) out.add(w)
  return out
}
