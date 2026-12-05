/** Género del producto (products.gender). null = sin clasificar. */
export const GENEROS = ['hombre', 'mujer', 'unisex', 'ninos'] as const
export type Genero = typeof GENEROS[number]

export const GENERO_LABEL: Record<Genero, string> = {
  hombre: 'Hombre', mujer: 'Mujer', unisex: 'Unisex', ninos: 'Niños',
}

/** Chips del catálogo: sin Unisex (esos productos salen en Hombre y en Mujer). */
export const GENERO_FILTROS = ['hombre', 'mujer', 'ninos'] as const
export type GeneroFiltro = typeof GENERO_FILTROS[number]

export function isGenero(v: unknown): v is Genero {
  return typeof v === 'string' && (GENEROS as readonly string[]).includes(v)
}

/** "Niños", "NIÑOS", " Hombre " → valor guardado; null si no se reconoce. */
export function normalizarGenero(texto: string): Genero | null {
  const k = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
  return isGenero(k) ? k : null
}

export function generoCoincide(productGender: string | null | undefined, filtro: GeneroFiltro): boolean {
  if (productGender === filtro) return true
  return productGender === 'unisex' && filtro !== 'ninos'
}
