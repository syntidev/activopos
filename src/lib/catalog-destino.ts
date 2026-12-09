/**
 * "¿A dónde lleva?" del hero: traduce entre lo que elige el dueño y el link que
 * se guarda en cta_link (siempre la ruta nativa del catálogo premium; en dominio
 * propio la limpia useStoredHref al mostrarla).
 */

export type DestinoTipo = '' | 'categoria' | 'marca' | 'deporte' | 'busqueda' | 'libre'

export interface Destino {
  tipo:  DestinoTipo
  /** categoria: nombre · marca: id · deporte: slug · busqueda: texto · libre: el link. */
  valor: string
  sub:   string
}

export interface DestinoMarca {
  id:          number
  name:        string
  search_term: string
}

const base = (slug: string): string => `/catalogo-premium/${slug}/productos`
const enc = encodeURIComponent

export function destinoHref(slug: string, d: Destino, marcas: DestinoMarca[]): string {
  if (d.tipo === 'libre') return d.valor
  if (!d.tipo || !d.valor.trim()) return ''
  if (d.tipo === 'categoria') return `${base(slug)}?categoria=${enc(d.valor)}${d.sub ? `&sub=${enc(d.sub)}` : ''}`
  if (d.tipo === 'deporte') return `${base(slug)}?deporte=${enc(d.valor)}`
  if (d.tipo === 'busqueda') return `${base(slug)}?buscar=${enc(d.valor)}`
  // Marca: el mismo link que "Compra por marca" (su término de búsqueda); sin término, el filtro por marca.
  const marca = marcas.find(m => String(m.id) === d.valor)
  if (!marca) return ''
  const termino = marca.search_term.trim()
  return termino ? `${base(slug)}?buscar=${enc(termino)}` : `${base(slug)}?marca=${marca.id}`
}

/** Lee un link guardado; lo que no calce con ningún patrón queda como "Link libre". */
export function leerDestino(slug: string, href: string, marcas: DestinoMarca[]): Destino {
  if (!href) return { tipo: '', valor: '', sub: '' }
  const libre: Destino = { tipo: 'libre', valor: href, sub: '' }
  const [ruta, query, ...resto] = href.split('?')
  if (ruta !== base(slug) || !query || resto.length || query.includes('#')) return libre

  const params = new URLSearchParams(query)
  const claves = Array.from(params.keys()).join(',')
  const de = (k: string): string => params.get(k) ?? ''

  if (claves === 'categoria' || claves === 'categoria,sub') return { tipo: 'categoria', valor: de('categoria'), sub: de('sub') }
  if (claves === 'deporte') return { tipo: 'deporte', valor: de('deporte'), sub: '' }
  if (claves === 'marca' && marcas.some(m => String(m.id) === de('marca'))) return { tipo: 'marca', valor: de('marca'), sub: '' }
  if (claves === 'buscar') {
    const marca = marcas.find(m => m.search_term.trim() === de('buscar'))
    return marca ? { tipo: 'marca', valor: String(marca.id), sub: '' } : { tipo: 'busqueda', valor: de('buscar'), sub: '' }
  }
  return libre
}
