// Lógica PURA (sin DB ni disco) de scripts/_carta_fotos.ts: normaliza nombres de archivo de fotos
// de la Carta y los empareja con products.name. Separada para poder probarla sola
// (tests/carta-fotos-match.test.ts).
//
// Parámetros que Carlos puede ajustar sin romper nada:
//   SIMILITUD_MINIMA — 0..1. Por debajo de esto un parecido NO cuenta (0.85 = pedido de Carlos).

export const SIMILITUD_MINIMA = 0.85

export interface ProductoCarta {
  id: number
  name: string
  price: number | null // price_per_unit_usd (null si el producto no tiene precio por unidad)
}

/** Lo que el nombre del archivo dice además del plato. */
export interface InfoArchivo {
  archivo: string
  base: string // nombre del plato sin sufijos, tal como viene (con acentos)
  precios: number[] // precios "REF" del archivo, en el orden escrito
  variantes: { etiqueta: string; precio: number | null }[] // "Doble Ref 12 y Triple Ref 16"
}

export type Motivo = 'exacto' | 'similar' | 'variante'

export interface Asignacion {
  archivo: string
  producto: ProductoCarta
  motivo: Motivo
  similitud: number // 1 cuando es exacto
  precioArchivo: number[] // precios del archivo que aplican a ESTE producto
  precioDifiere: boolean
}

export interface SinAsignar {
  archivo: string
  motivo: string
}

export interface Resultado {
  asignaciones: Asignacion[]
  sinAsignar: SinAsignar[]
}

const EXT = /\.(jpe?g|png|webp)$/i

/** Minúsculas, sin acentos, "4 to" → "4to", solo letras/números separados por un espacio. */
export function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(\d+) (to|do|ro|vo|mo|no)\b/g, '$1$2') // "4 to piso" → "4to piso"
    .trim()
    .replace(/\s+/g, ' ')
}

function numeros(s: string): number[] {
  return (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map(n => Number(n.replace(',', '.')))
}

/**
 * Separa "<plato> - <sufijo>" y lee el sufijo.
 * Sufijos reconocidos: "REF 10", "REF 22-28-30", "REF 3.5", "Doble Ref 12 y Triple Ref 16", "menu".
 * Un " - " seguido de otra cosa se deja como parte del nombre.
 */
export function leerArchivo(archivo: string): InfoArchivo {
  const sinExt = archivo.replace(EXT, '').normalize('NFC').trim()
  const m = /^(.*?)\s+-\s+(.+)$/.exec(sinExt)
  const sufijo = m ? m[2] : ''
  const sufijoNorm = normalizar(sufijo)
  const reconocido = /^(ref\b|menu\b|.+\bref\b)/.test(sufijoNorm)
  if (!m || !reconocido) return { archivo, base: sinExt, precios: [], variantes: [] }

  const variantes: InfoArchivo['variantes'] = []
  // "<Etiqueta> Ref <precio>" repetido, unido por "y" o ","
  const re = /([A-Za-zÀ-ÿ]+)\s+ref\s*(\d+(?:[.,]\d+)?)?/gi
  if (!/^ref\b/i.test(sufijo.trim()) && !/^men[uú]\b/i.test(sufijo.trim())) {
    let v: RegExpExecArray | null
    while ((v = re.exec(sufijo)) !== null) {
      variantes.push({ etiqueta: v[1], precio: v[2] ? Number(v[2].replace(',', '.')) : null })
    }
  }
  const precios = variantes.length
    ? variantes.flatMap(v => (v.precio === null ? [] : [v.precio]))
    : /^men[uú]\b/i.test(sufijo.trim()) ? [] : numeros(sufijo)
  return { archivo, base: m[1].trim(), precios, variantes }
}

/** Distancia de edición clásica (inserción, borrado, sustitución). */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

/** 1 = idénticos; 0 = nada en común. Sobre nombres YA normalizados. */
export function similitud(a: string, b: string): number {
  const max = Math.max(a.length, b.length)
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max
}

type Busqueda =
  | { ok: true; producto: ProductoCarta; motivo: 'exacto' | 'similar'; similitud: number }
  | { ok: false; motivo: string }

function buscar(nombre: string, productos: ProductoCarta[]): Busqueda {
  const n = normalizar(nombre)
  const exactos = productos.filter(p => normalizar(p.name) === n)
  if (exactos.length === 1) return { ok: true, producto: exactos[0], motivo: 'exacto', similitud: 1 }
  if (exactos.length > 1) return { ok: false, motivo: `nombre repetido en la BD: ids ${exactos.map(p => p.id).join(', ')}` }

  const parecidos = productos
    .map(p => ({ p, s: similitud(n, normalizar(p.name)) }))
    .filter(x => x.s >= SIMILITUD_MINIMA)
    .sort((x, y) => y.s - x.s)
  if (parecidos.length === 1) return { ok: true, producto: parecidos[0].p, motivo: 'similar', similitud: parecidos[0].s }
  if (parecidos.length > 1) {
    return { ok: false, motivo: `ambiguo: ${parecidos.map(x => `${x.p.id} "${x.p.name}" (${x.s.toFixed(2)})`).join(', ')}` }
  }
  return { ok: false, motivo: 'ningún producto igual ni parecido' }
}

const difiere = (precio: number | null, delArchivo: number[]): boolean =>
  delArchivo.length > 0 && (precio === null || !delArchivo.some(x => Math.abs(x - precio) < 0.005))

/** Empareja una lista de nombres de archivo con los productos de UN negocio. */
export function emparejar(archivos: string[], productos: ProductoCarta[]): Resultado {
  const asignaciones: Asignacion[] = []
  const sinAsignar: SinAsignar[] = []

  for (const archivo of archivos) {
    const info = leerArchivo(archivo)

    // Variantes que en la BD son productos separados (Baconise Doble / Baconise Triple)
    if (info.variantes.length >= 1) {
      const halladas = info.variantes.map(v => ({ v, b: buscar(`${info.base} ${v.etiqueta}`, productos) }))
      if (halladas.every(h => h.b.ok)) {
        for (const { v, b } of halladas) {
          if (!b.ok) continue
          const precioArchivo = v.precio === null ? [] : [v.precio]
          asignaciones.push({
            archivo, producto: b.producto, motivo: 'variante', similitud: b.similitud,
            precioArchivo, precioDifiere: difiere(b.producto.price, precioArchivo),
          })
        }
        continue
      }
      if (halladas.some(h => h.b.ok)) {
        const faltan = halladas.filter(h => !h.b.ok).map(h => `"${info.base} ${h.v.etiqueta}"`).join(', ')
        sinAsignar.push({ archivo, motivo: `variantes incompletas en la BD (falta ${faltan})` })
        continue
      }
      // Ninguna variante es producto propio: se intenta con el plato base (cae abajo)
    }

    const b = buscar(info.base, productos)
    if (!b.ok) { sinAsignar.push({ archivo, motivo: b.motivo }); continue }
    asignaciones.push({
      archivo, producto: b.producto, motivo: b.motivo, similitud: b.similitud,
      precioArchivo: info.precios, precioDifiere: difiere(b.producto.price, info.precios),
    })
  }

  // Un producto recibe a lo sumo un archivo: si dos archivos caen en el mismo, ninguno se asigna.
  const porProducto = new Map<number, string[]>()
  for (const a of asignaciones) porProducto.set(a.producto.id, [...(porProducto.get(a.producto.id) ?? []), a.archivo])
  const choque = new Set<string>()
  porProducto.forEach((arch, id) => {
    const distintos = arch.filter((f, i) => arch.indexOf(f) === i)
    if (distintos.length > 1) {
      for (const f of distintos) {
        choque.add(f)
        sinAsignar.push({ archivo: f, motivo: `choque: el producto ${id} también lo reclama ${distintos.filter(x => x !== f).map(x => `"${x}"`).join(', ')}` })
      }
    }
  })
  return {
    asignaciones: asignaciones.filter(a => !choque.has(a.archivo)),
    sinAsignar,
  }
}
