/** Foto lista para la tarjeta de un deporte en la portada. */
export interface DeporteFoto {
  src:     string
  srcSet?: string
}

/** Fila del formulario "Fotos de ¿Qué practicas?". */
export interface DeporteFotoAdmin {
  slug:  string
  label: string
  count: number
  foto:  string | null
}
