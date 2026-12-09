/**
 * "Solo consulta": el precio no sale del servidor. Se aplica a las filas de Prisma ANTES de mapearlas, así
 * priceUsd queda en 0 y priceBs/divisa en null en todas las vistas (la interfaz ya lo muestra como "Consultar").
 */
type Fila = { catalog_visibility?: string | null; variants?: object[] }

export function sinPrecio<T extends Fila>(p: T): T {
  if (p.catalog_visibility !== 'on_request') return p
  return {
    ...p,
    price_per_unit_usd:         null,
    price_per_kg_usd:           null,
    wholesale_price_usd:        null,
    wholesale_price_per_kg_usd: null,
    ...(p.variants ? { variants: p.variants.map(v => ({ ...v, precio_extra: 0 })) } : {}),
  }
}
