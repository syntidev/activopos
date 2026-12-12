export interface SugerenciaCategoria {
  nombre: string
  /** Ruta del catálogo ya filtrada por esa categoría: `/catalogo/<slug>/productos?categoria=<nombre>`. */
  href:   string
}

/** Lo que se ofrece cuando la búsqueda no encuentra nada, ni siquiera corregida. */
export interface SugerenciasBusqueda {
  /** Ids de productos visibles (el catálogo ya tiene sus datos), destacados primero. */
  productos:  number[]
  categorias: SugerenciaCategoria[]
}
