import { parseDeportes } from '@/lib/catalog-deportes'
import { generoCoincide, type GeneroFiltro } from '@/lib/genero'
import { subcategoryKey } from '@/lib/subcategory'
import { productoTieneTalla } from './tallas'
import type { CatalogProduct } from './CatalogoGrid'

/**
 * Filtros de la Tienda en un solo sitio: la grilla y los contadores por facetas usan la misma función.
 * El contador de una opción = filtrar() omitiendo su propia faceta, así refleja todos los demás filtros.
 */
export const DESTACADOS = '__destacados__'

export interface FiltrosTienda {
  deporte:   string | null
  genero:    GeneroFiltro | null
  categoria: string | null
  sub:       string | null
  /** Categorías del panel (varias). */
  cats:      string[]
  /** Ids de marca. */
  marcas:    number[]
  tallas:    string[]
  precio:    { min: number; max: number } | null
}

export type Faceta = keyof FiltrosTienda

export function filtrar(products: CatalogProduct[], f: FiltrosTienda, omitir: Faceta[] = []): CatalogProduct[] {
  const usa = (k: Faceta): boolean => !omitir.includes(k)
  return products.filter(p => {
    if (usa('deporte') && f.deporte && !parseDeportes(p.description).some(d => d.slug === f.deporte)) return false
    if (usa('genero') && f.genero && !generoCoincide(p.gender, f.genero)) return false
    if (usa('categoria') && f.categoria) {
      if (f.categoria === DESTACADOS) { if (!p.isFeatured) return false }
      else if (p.categoryName !== f.categoria) return false
      else if (usa('sub') && f.sub && (p.subcategory == null || subcategoryKey(p.subcategory) !== f.sub)) return false
    }
    if (usa('cats') && f.cats.length && (p.categoryName == null || !f.cats.includes(p.categoryName))) return false
    // Marca real: products.brand_id. Sin marca asignada no entra en un filtro de marca.
    if (usa('marcas') && f.marcas.length && (p.brandId == null || !f.marcas.includes(p.brandId))) return false
    if (usa('tallas') && f.tallas.length && !productoTieneTalla(p, f.tallas)) return false
    if (usa('precio') && f.precio && !(p.priceUsd > 0 && p.priceUsd >= f.precio.min && p.priceUsd <= f.precio.max)) return false
    return true
  })
}

/** Cuántos productos hay por cada clave. */
export function contar<K>(products: CatalogProduct[], claves: (p: CatalogProduct) => K[]): Map<K, number> {
  const total = new Map<K, number>()
  for (const p of products) for (const k of claves(p)) total.set(k, (total.get(k) ?? 0) + 1)
  return total
}
