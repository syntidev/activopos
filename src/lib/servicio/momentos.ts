import { z } from 'zod'

/**
 * Servicio inteligente — vocabulario común (cliente y servidor): los momentos de una cuenta, la plantilla de rituales de un
 * negocio de comida y los ajustes del dueño (business.settings.servicio_tips). Nada de esto toca dinero ni stock.
 */

/** Momentos de la cuenta en los que Antonio puede recordar un ritual. El orden es el de la vida de una mesa. */
export const MOMENTOS = ['abrir', 'primer_plato', 'marchar', 'chequeo', 'plato_fuerte', 'pedir_cuenta', 'cobrada', 'quieta'] as const
export type Momento = typeof MOMENTOS[number]

export const momentoSchema = z.enum(MOMENTOS)

/** Cómo lo ve el dueño en Configuración › Servicio (y el checklist de la cuenta). */
export const MOMENTO_ETIQUETA: Record<Momento, string> = {
  abrir:        'Al abrir la mesa',
  primer_plato: 'Al tomar el primer pedido',
  marchar:      'Al marchar a cocina',
  chequeo:      'Minutos después de marchar',
  plato_fuerte: 'Plato fuerte sin postre o bebida',
  pedir_cuenta: 'Al pedir la cuenta',
  cobrada:      'Cuenta cobrada',
  quieta:       'Mesa sin movimiento',
}

/** Prioridad del momento: cuando dos tarjetas compiten, sale la de mayor número (lo que no espera va primero). */
export const MOMENTO_PRIORIDAD: Record<Momento, number> = {
  cobrada: 90, pedir_cuenta: 80, chequeo: 70, plato_fuerte: 60, marchar: 50, abrir: 40, primer_plato: 30, quieta: 20,
}

/** Largos máximos (iguales a las columnas de servicio_rituales / servicio_checks). */
export const TEXTO_MAX = 120
export const RITUALES_MAX = 30

/** Plantilla de un negocio de comida (Café): se aplica con un botón y queda editable. */
export const PLANTILLA_COMIDA: ReadonlyArray<{ texto: string; momento: Momento }> = [
  { texto: 'Saluda y preséntate', momento: 'abrir' },
  { texto: 'Lleva agua y servilletas', momento: 'abrir' },
  { texto: 'Lleva salsas y cubiertos', momento: 'marchar' },
  { texto: 'Pasa a preguntar cómo está todo', momento: 'chequeo' },
  { texto: 'Ofrece postre o café', momento: 'plato_fuerte' },
  { texto: 'Limpia la mesa', momento: 'pedir_cuenta' },
  { texto: 'Despídete e invítalos a volver', momento: 'cobrada' },
]

/** Tipo de una categoría para el motor: decide "plato fuerte sin postre/bebida" y qué se sugiere. */
export const TIPOS_CATEGORIA = ['fuerte', 'postre', 'bebida', 'otro'] as const
export type TipoCategoria = typeof TIPOS_CATEGORIA[number]
export const TIPO_CATEGORIA_ETIQUETA: Record<TipoCategoria, string> = {
  fuerte: 'Plato fuerte', postre: 'Postre', bebida: 'Bebida', otro: 'Otro',
}

/* ── Ajustes del dueño: business.settings.servicio_tips ── */

export const CHEQUEO_MIN = { min: 1, max: 60, defecto: 5 } as const
export const QUIETA_MIN = { min: 5, max: 240, defecto: 25 } as const
export const TOPE_CUENTA = { min: 1, max: 12, defecto: 5 } as const

export interface ServicioAjustes {
  /** Apagado por defecto: el dueño lo enciende en Configuración › Servicio. */
  activo:          boolean
  /** "N min después de marchar": cuándo Antonio recuerda pasar a preguntar. */
  chequeo_min:     number
  /** Cuenta abierta sin cambios durante X min. */
  quieta_min:      number
  /** Máximo de tarjetas por cuenta (las de más no salen). */
  max_por_cuenta:  number
  /** Usuarios con Antonio apagado (lo apaga el dueño o el propio usuario desde la tarjeta). */
  usuarios_off:    number[]
  /** Tipo por categoría elegido por el dueño (id → tipo). Sin entrada = se deduce del nombre (tipoPorNombre). */
  tipos_categoria: Record<string, TipoCategoria>
}

const entero = (r: { min: number; max: number; defecto: number }) => z.number().int().min(r.min).max(r.max).catch(r.defecto)

export const ajustesSchema = z.object({
  activo:          z.boolean().catch(false),
  chequeo_min:     entero(CHEQUEO_MIN),
  quieta_min:      entero(QUIETA_MIN),
  max_por_cuenta:  entero(TOPE_CUENTA),
  usuarios_off:    z.array(z.number().int().positive()).max(500).catch([]),
  tipos_categoria: z.record(z.string().regex(/^\d+$/), z.enum(TIPOS_CATEGORIA)).catch({}),
})

/** Lee los ajustes de business.settings tolerando datos viejos o rotos (cada campo cae a su valor por defecto). */
export function readServicioAjustes(settings: unknown): ServicioAjustes {
  const raw = (settings as Record<string, unknown> | null | undefined)?.servicio_tips
  const base = raw && typeof raw === 'object' ? raw : {}
  return ajustesSchema.parse({
    activo: false, chequeo_min: CHEQUEO_MIN.defecto, quieta_min: QUIETA_MIN.defecto, max_por_cuenta: TOPE_CUENTA.defecto,
    usuarios_off: [], tipos_categoria: {}, ...base,
  })
}

/** Antonio sale para este usuario: encendido en el negocio y no apagado para él. */
export function servicioParaUsuario(a: ServicioAjustes, userId: number): boolean {
  return a.activo && !a.usuarios_off.includes(userId)
}

/* ── Tipo de categoría deducido del nombre (el dueño lo corrige en Configuración) ── */

const sinAcentos = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const RE_POSTRE = /postre|dulce|helad|torta|pastel|quesillo|reposter/
const RE_BEBIDA = /bebida|jugo|cafe|refresco|batido|merengada|cerveza|vino|licor|coctel|trago|infusion|\bte\b|malteada|agua/
const RE_OTRO = /acompa|contorno|extra|adicional|salsa|topping|agregado/

/** Postre/bebida por el nombre; plato fuerte si va a cocina (requires_preparation) y no es acompañante ni extra. */
export function tipoPorNombre(nombre: string, vaACocina: boolean): TipoCategoria {
  const n = sinAcentos(nombre)
  if (RE_POSTRE.test(n)) return 'postre'
  if (RE_BEBIDA.test(n)) return 'bebida'
  if (RE_OTRO.test(n)) return 'otro'
  return vaACocina ? 'fuerte' : 'otro'
}
