/** Campos identificatorios que la capa cliente revisa: los mismos de lib/product-search.ts (sin sinónimos ni tallas exactas). */
export interface SearchableProduct {
  name:        string
  sku:         string | null
  barcode:     string | null
  description: string | null
  variants?:   { sku: string | null; valor: string }[]
}

const MAX_CHARS = 60
const MAX_WORDS = 5

const fold = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Búsqueda híbrida, capa cliente: cada palabra (AND) debe aparecer en algún campo (OR): nombre, SKU, código de barras,
 * descripción, o SKU / valor de una variante. Coincidencia parcial, sin mayúsculas ni acentos ("cafe" encuentra "Café").
 */
export function matchesProductSearch(p: SearchableProduct, query: string): boolean {
  const words = fold(query.slice(0, MAX_CHARS)).split(/\s+/).filter(Boolean).slice(0, MAX_WORDS)
  if (words.length === 0) return true
  const fields = [
    p.name, p.sku ?? '', p.barcode ?? '', p.description ?? '',
    ...(p.variants ?? []).flatMap(v => [v.sku ?? '', v.valor]),
  ].map(fold)
  return words.every(w => fields.some(f => f.includes(w)))
}
