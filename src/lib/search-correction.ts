import { prisma } from '@/lib/prisma'
import { CATALOG_WHERE_FILTER } from '@/lib/catalog'
import { plano } from '@/lib/catalog-deportes'
import type { SugerenciasBusqueda } from '@/types/catalog-search'

/**
 * Búsqueda tolerante del catálogo público: corrige palabras mal escritas contra el vocabulario del negocio y, si aun así
 * no hay nada, ofrece productos destacados y categorías. Solo se usa cuando la búsqueda normal da 0 resultados.
 */
const TTL_MS = 10 * 60 * 1000
const MAX_PRODUCTS = 5000
const MIN_WORD = 3
const MAX_SUGGESTED_PRODUCTS = 6
const MAX_SUGGESTED_CATEGORIES = 4

interface Categoria { nombre: string; productos: number; palabras: string[] }
interface Vocabulario { at: number; palabras: Map<string, number>; categorias: Categoria[] }

// ponytail: un Map por proceso (PM2 cluster = una copia por proceso, TTL corto), Redis si el vocabulario pesara.
const cache = new Map<number, Vocabulario>()

const visibles = (businessId: number) =>
  ({ business_id: businessId, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER })

const palabrasDe = (texto: string | null | undefined): string[] =>
  plano(texto ?? '').split(/[^a-z0-9]+/).filter(w => w.length >= MIN_WORD && !/^\d+$/.test(w))

async function vocabulario(businessId: number): Promise<Vocabulario> {
  const hit = cache.get(businessId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit

  const [productos, marcas] = await Promise.all([
    prisma.product.findMany({
      where:  visibles(businessId),
      take:   MAX_PRODUCTS,
      select: { name: true, subcategory: true, brand: { select: { name: true } }, category: { select: { name: true } } },
    }),
    prisma.brand.findMany({ where: { business_id: businessId, visible: true }, select: { name: true } }),
  ])
  const palabras = new Map<string, number>()
  const sumar = (texto: string | null | undefined): void =>
    palabrasDe(texto).forEach(w => palabras.set(w, (palabras.get(w) ?? 0) + 1))
  const porCategoria = new Map<string, number>()
  for (const p of productos) {
    sumar(p.name); sumar(p.subcategory); sumar(p.brand?.name); sumar(p.category?.name)
    if (p.category) porCategoria.set(p.category.name, (porCategoria.get(p.category.name) ?? 0) + 1)
  }
  marcas.forEach(m => sumar(m.name))

  const categorias: Categoria[] = []
  porCategoria.forEach((n, nombre) => categorias.push({ nombre, productos: n, palabras: palabrasDe(nombre) }))
  categorias.sort((a, b) => b.productos - a.productos)
  const nuevo = { at: Date.now(), palabras, categorias }
  cache.set(businessId, nuevo)
  return nuevo
}

/** Errores permitidos: 0 hasta 3 letras, 1 con 4–6, 2 con 7 o más. */
const limite = (largo: number): number => (largo < 4 ? 0 : largo <= 6 ? 1 : 2)

/** Fonética simple del español: s/z/c suave, b/v, y/ll, h muda, g/j antes de e/i. */
const fonetica = (w: string): string => w
  .replace(/h/g, '').replace(/ll/g, 'y').replace(/c(?=[ei])/g, 's').replace(/z/g, 's')
  .replace(/g(?=[ei])/g, 'j').replace(/v/g, 'b').replace(/c/g, 'k')

function distancia(a: string, b: string): number {
  let fila = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const nueva = [i]
    for (let j = 1; j <= b.length; j++) {
      nueva[j] = Math.min(fila[j] + 1, nueva[j - 1] + 1, fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    fila = nueva
  }
  return fila[b.length]
}

/** Distancia de `w` (lo escrito) a `c` (del vocabulario); Infinity si no se parecen lo bastante. */
function cerca(w: string, c: string): number {
  const max = limite(w.length)
  if (max === 0 || Math.abs(w.length - c.length) > max) return Infinity
  const fw = fonetica(w)
  const fc = fonetica(c)
  if (w[0] !== c[0] && fw[0] !== fc[0]) return Infinity
  const d = Math.min(distancia(w, c), distancia(fw, fc))
  return d <= max ? d : Infinity
}

/** Palabras corregidas contra el vocabulario del negocio, o null si ninguna cambió. */
export async function corregir(businessId: number, palabras: string[]): Promise<string[] | null> {
  const v = await vocabulario(businessId)
  let cambio = false
  const salida = palabras.map(original => {
    const w = plano(original)
    if (v.palabras.has(w)) return original
    const mejor = { c: '', d: Infinity, n: 0 }
    v.palabras.forEach((n, c) => {
      const d = cerca(w, c)
      if (d < mejor.d || (d === mejor.d && d !== Infinity && n > mejor.n)) { mejor.c = c; mejor.d = d; mejor.n = n }
    })
    if (mejor.d === Infinity) return original
    cambio = true
    return mejor.c
  })
  return cambio ? salida : null
}

/** Destacados de la categoría más parecida al texto (o de todo el catálogo) y hasta 4 categorías. */
export async function sugerir(businessId: number, slug: string, palabras: string[]): Promise<SugerenciasBusqueda> {
  const v = await vocabulario(businessId)
  const ws = palabras.map(plano).filter(w => w.length >= MIN_WORD)
  const mejor = { cat: null as Categoria | null, d: Infinity }
  v.categorias.forEach(cat => {
    const d = Math.min(Infinity, ...ws.flatMap(w => cat.palabras.map(c => (c.includes(w) ? 0 : cerca(w, c)))))
    if (d < mejor.d) { mejor.cat = cat; mejor.d = d }
  })
  const productos = await prisma.product.findMany({
    where:   { ...visibles(businessId), ...(mejor.cat ? { category: { name: mejor.cat.nombre } } : {}) },
    orderBy: [{ is_featured: 'desc' }, { sort_order: 'asc' }, { id: 'asc' }],
    take:    MAX_SUGGESTED_PRODUCTS,
    select:  { id: true },
  })
  const primera = mejor.cat
  const categorias = (primera ? [primera, ...v.categorias.filter(c => c !== primera)] : v.categorias)
    .slice(0, MAX_SUGGESTED_CATEGORIES)
    .map(c => ({ nombre: c.nombre, href: `/catalogo/${slug}/productos?categoria=${encodeURIComponent(c.nombre)}` }))
  // ponytail: "destacados" = is_featured + orden del dueño; sin ranking por ventas hasta que haga falta.
  return { productos: productos.map(p => p.id), categorias }
}
