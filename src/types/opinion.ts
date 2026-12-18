// Opinión del cliente (servicio inteligente F3). Contratos compartidos por la página pública, el panel y Configuración.

/** Ajustes del dueño: business.settings.opinion (Configuración › Opinión del cliente). */
export interface OpinionSettings {
  /** Interruptor general: sin él no hay página pública ni "Pásale la tableta". */
  activo:     boolean
  /** QR + texto corto al pie del ticket (térmico, HTML) y del comprobante imagen. */
  qr_ticket:  boolean
  /** Enlace para reseñar en Google (https). null = no se muestra el botón. */
  google_url: string | null
}

/** Texto fijo de la pantalla (regla legal): la opinión privada y Google, a la par, para TODOS, con cualquier nota. */
export const TEXTO_GOOGLE = 'Tu opinión nos ayuda. Si quieres, también puedes contarlo en Google.'

export type OpinionOrigen = 'qr' | 'tableta'

export const OPINION_CHIPS = ['atencion', 'rapidez', 'sabor', 'limpieza', 'precio'] as const
export type OpinionChip = typeof OPINION_CHIPS[number]

/** Cómo se lee cada chip ("¿qué estuvo mejor?"). */
export const CHIP_TEXTO: Record<OpinionChip, string> = {
  atencion: 'Atención', rapidez: 'Rapidez', sabor: 'Sabor', limpieza: 'Limpieza', precio: 'Precio',
}

export const TURNO_TEXTO: Record<Turno, string> = { manana: 'Mañana', tarde: 'Tarde', noche: 'Noche' }

export type Turno = 'manana' | 'tarde' | 'noche'

/**
 * Pregunta sí/no al cliente sobre un ritual de su mesa (servicio verificable). `id` = el ritual marcado (servicio_checks.id):
 * el servidor solo acepta los ids que esa venta pregunta. El texto sale de una lista cerrada (momentos.ts): nunca nombra a nadie.
 */
export interface PreguntaCliente { id: number; texto: string }

/** Respuesta del cliente a una pregunta (opcional: lo que no responde no cuenta). */
export interface ConfirmacionCliente { id: number; si: boolean }

/** Lo que la página pública necesita para pintar el formulario (nada interno: ni mesero ni cajero). */
export interface OpinionPublica {
  negocio:    string
  logo_url:   string | null
  google_url: string | null
  /** Solo en el QR del cliente (/opina): 0 a 2 preguntas sí/no. Ausente en "Pásale la tableta". */
  preguntas?: PreguntaCliente[]
}

export interface OpinionFila {
  id:         number
  rating:     number
  comentario: string | null
  chips:      OpinionChip[]
  mesa:       string | null
  atendio:    string | null
  ticket:     string
  origen:     OpinionOrigen
  created_at: string
  turno:      Turno
}

export interface OpinionesResumen {
  total:        number
  promedio:     number | null
  /** Cuántas opiniones hay de 1, 2, 3, 4 y 5 (índice 0 = 1 estrella). */
  distribucion: [number, number, number, number, number]
  /** Promedio por día del rango (fecha del negocio, America/Caracas). */
  tendencia:    { dia: string; promedio: number; total: number }[]
  chips:        Record<OpinionChip, number>
  filas:        OpinionFila[]
  /** Quienes atendieron en el rango: alimenta el filtro por mesero. */
  personal:     { id: number; nombre: string }[]
}

/** Respuesta de GET /api/opinion/token ("Pásale la tableta"). */
export interface OpinionTokenRespuesta {
  ok:      true
  token:   string
  path:    string
  publica: OpinionPublica
}
