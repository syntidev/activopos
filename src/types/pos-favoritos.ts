/** Pestaña "Favoritos" del POS (clásico y Modo Caja). Ajuste del dueño: business.settings.pos_favoritos_modo. */

/** automatico = más vendidos (según la hora) · manual = solo los ⭐ · mixto = ⭐ primero y completa con más vendidos. */
export type FavoritosModo = 'automatico' | 'manual' | 'mixto'

/** Por qué un producto está en la pestaña: fijado ⭐, más vendido en 30 días o más vendido en esta franja horaria. */
export type FavoritoMotivo = 'fijado' | 'mas_vendido' | 'franja'

export interface FavoritoItem {
  id:     number
  motivo: FavoritoMotivo
}

/** Respuesta de GET /api/pos/favoritos. `items` ya viene en el orden en que se muestra. */
export interface FavoritosResponse {
  ok:    true
  modo:  FavoritosModo
  items: FavoritoItem[]
}
