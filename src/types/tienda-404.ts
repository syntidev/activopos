/** Datos de la 404 con marca de la tienda (src/lib/tienda-404.ts → TiendaNoEncontrada). Todo viene del servidor. */
export interface Tienda404Producto {
  id: number
  name: string
  image: string | null
  categoryName: string | null
  priceUsd: number
  priceBs: number | null
  catalogVisibility: 'visible' | 'on_request' | 'hidden'
  hasVariants: boolean
  outOfStock: boolean
}

export interface Tienda404Datos {
  slug: string
  nombre: string
  logo: string | null
  color: string | null
  ciudad: string | null
  descripcion: string | null
  instagram: string | null
  horario: string | null
  rif: string | null
  direccion: string | null
  telefono: string | null
  mostrarKit: boolean
  /** wa.me del negocio con un mensaje listo; null si no tiene teléfono válido. */
  whatsapp: string | null
  /** true = los sugeridos arrancan por la categoría del producto que ya no está. */
  misma_categoria: boolean
  productos: Tienda404Producto[]
}
