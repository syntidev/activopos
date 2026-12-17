import { z } from 'zod'
import { VERSIONES_ASISTENTE, VERSION_DEFECTO, nombrePropioSchema, resolverAsistente } from './asistente'
import type { Asistente, Trato, VersionAsistente } from './asistente'

/**
 * Servicio inteligente — vocabulario común (cliente y servidor): los momentos de una cuenta, la plantilla de rituales de un
 * negocio de comida y los ajustes del dueño (business.settings.servicio_tips). Nada de esto toca dinero ni stock.
 */

/**
 * Momentos en los que el asistente puede recordar un ritual. El orden es el de la vida de una mesa (o de un ticket de tienda: abrir,
 * primer producto, combina, cobrada); los tres últimos son de un pedido web en Pedidos (F5).
 */
export const MOMENTOS = [
  'abrir', 'primer_plato', 'combina', 'marchar', 'chequeo', 'plato_fuerte', 'pedir_cuenta', 'cobrada', 'quieta',
  'pedido_nuevo', 'pedido_listo', 'pedido_despachado',
] as const
export type Momento = typeof MOMENTOS[number]

export const momentoSchema = z.enum(MOMENTOS)

/** Cómo lo ve el dueño en Configuración › Servicio (y el checklist de la cuenta). */
export const MOMENTO_ETIQUETA: Record<Momento, string> = {
  abrir:        'Al abrir la mesa',
  primer_plato: 'Al tomar el primer pedido',
  combina:      'Pidió algo que combina con otro producto',
  marchar:      'Al marchar a cocina',
  chequeo:      'Minutos después de marchar',
  plato_fuerte: 'Plato fuerte sin postre o bebida',
  pedir_cuenta: 'Al pedir la cuenta',
  cobrada:      'Cuenta cobrada',
  quieta:       'Mesa sin movimiento',
  pedido_nuevo:      'Pedido web nuevo (Pedidos)',
  pedido_listo:      'Pedido web listo (Pedidos)',
  pedido_despachado: 'Pedido web despachado (Pedidos)',
}

/** Prioridad del momento: cuando dos tarjetas compiten, sale la de mayor número (lo que no espera va primero). */
export const MOMENTO_PRIORIDAD: Record<Momento, number> = {
  cobrada: 90, pedir_cuenta: 80, chequeo: 70, plato_fuerte: 60, combina: 55, marchar: 50, abrir: 40, primer_plato: 30, quieta: 20,
  // Pedidos web: no compiten con los de una mesa (salen en otra pantalla); lo listo para entregar va primero.
  pedido_listo: 78, pedido_nuevo: 75, pedido_despachado: 72,
}

/** Largos máximos (iguales a las columnas de servicio_rituales / servicio_checks). */
export const TEXTO_MAX = 120
export const RITUALES_MAX = 30

/** Ritual de plantilla: `texto` tutea, `usted` es el mismo ritual en trato formal (versión "Asistente"). */
export interface RitualPlantilla { texto: string; usted: string; momento: Momento }

/** Plantilla de un negocio de comida (Café): se aplica con un botón y queda editable. */
export const PLANTILLA_COMIDA: ReadonlyArray<RitualPlantilla> = [
  { texto: 'Saluda y preséntate', usted: 'Salude y preséntese', momento: 'abrir' },
  { texto: 'Lleva agua y servilletas', usted: 'Lleve agua y servilletas', momento: 'abrir' },
  { texto: 'Lleva salsas y cubiertos', usted: 'Lleve salsas y cubiertos', momento: 'marchar' },
  { texto: 'Pasa a preguntar cómo está todo', usted: 'Pase a preguntar cómo está todo', momento: 'chequeo' },
  { texto: 'Ofrece postre o café', usted: 'Ofrezca postre o café', momento: 'plato_fuerte' },
  { texto: 'Limpia la mesa', usted: 'Limpie la mesa', momento: 'pedir_cuenta' },
  { texto: 'Despídete e invítalos a volver', usted: 'Despídase e invítelos a volver', momento: 'cobrada' },
]

/** Plantilla de una tienda (POS clásico): saludar, para qué lo necesita, accesorio compatible, garantía y cuidados, volver. */
export const PLANTILLA_RETAIL: ReadonlyArray<RitualPlantilla> = [
  { texto: 'Saluda y pregunta qué busca', usted: 'Salude y pregunte qué busca', momento: 'abrir' },
  { texto: 'Pregunta para qué uso lo necesita', usted: 'Pregunte para qué uso lo necesita', momento: 'primer_plato' },
  { texto: 'Ofrece un accesorio compatible', usted: 'Ofrezca un accesorio compatible', momento: 'combina' },
  { texto: 'Explica la garantía y los cuidados', usted: 'Explique la garantía y los cuidados', momento: 'cobrada' },
  { texto: 'Invítalo a volver', usted: 'Invítelo a volver', momento: 'cobrada' },
]

/** Plantilla de catálogo / pedidos web (pantalla Pedidos): confirmar, avisar que está listo y pedir la opinión. */
export const PLANTILLA_CATALOGO: ReadonlyArray<RitualPlantilla> = [
  { texto: 'Confirma el pedido al cliente', usted: 'Confirme el pedido al cliente', momento: 'pedido_nuevo' },
  { texto: 'Avísale al cliente que su pedido está listo', usted: 'Avísele al cliente que su pedido está listo', momento: 'pedido_listo' },
  { texto: 'Pídele su opinión sobre el pedido', usted: 'Pídale su opinión sobre el pedido', momento: 'pedido_despachado' },
]

export type ClavePlantilla = 'comida' | 'retail' | 'catalogo'
/** Las plantillas que el dueño aplica con un botón en Configuración › Servicio (quedan editables). */
export const PLANTILLAS: ReadonlyArray<{ clave: ClavePlantilla; nombre: string; rituales: ReadonlyArray<RitualPlantilla> }> = [
  { clave: 'comida', nombre: 'comida', rituales: PLANTILLA_COMIDA },
  { clave: 'retail', nombre: 'tienda', rituales: PLANTILLA_RETAIL },
  { clave: 'catalogo', nombre: 'pedidos web', rituales: PLANTILLA_CATALOGO },
]

/** El texto de un ritual de plantilla según el trato. */
export const textoPlantilla = (r: RitualPlantilla, trato: Trato): string => (trato === 'usted' ? r.usted : r.texto)

/**
 * Un ritual guardado tal cual salió de una plantilla (en cualquiera de los dos tratos) se dice en el trato del asistente
 * elegido; cualquier otro texto lo escribió el dueño y se respeta letra por letra.
 */
export function textoEnTrato(texto: string, trato: Trato): string {
  for (const p of PLANTILLAS) for (const r of p.rituales) if (r.texto === texto || r.usted === texto) return textoPlantilla(r, trato)
  return texto
}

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
/** "Combina con…": mínimo de tickets en que salen juntos los dos productos (60 días). */
export const SOPORTE_MIN = { min: 2, max: 100, defecto: 3 } as const
/** "Combina con…": % mínimo de los tickets con el primer producto que también llevan el segundo. */
export const CONFIANZA_MIN = { min: 5, max: 95, defecto: 25 } as const
/** Estímulo al equipo (F4): opiniones internas mínimas en la semana para optar a "Mejor servicio". */
export const MIN_OPINIONES = { min: 1, max: 20, defecto: 3 } as const

export interface ServicioAjustes {
  /** Apagado por defecto: el dueño lo enciende en Configuración › Servicio. */
  activo:          boolean
  /** "N min después de marchar": cuándo el asistente recuerda pasar a preguntar. */
  chequeo_min:     number
  /** Cuenta abierta sin cambios durante X min. */
  quieta_min:      number
  /** Máximo de tarjetas por cuenta (las de más no salen). */
  max_por_cuenta:  number
  /** Usuarios con el asistente apagado (lo apaga el dueño o el propio usuario desde la tarjeta). */
  usuarios_off:    number[]
  /** Tipo por categoría elegido por el dueño (id → tipo). Sin entrada = se deduce del nombre (tipoPorNombre). */
  tipos_categoria: Record<string, TipoCategoria>
  /** "Combina con…" (venta sugerida por pares reales de ventas). Encendido por defecto cuando el asistente está encendido. */
  combina_activo:  boolean
  /** Tickets mínimos en que el par salió junto (SOPORTE_MIN). */
  soporte_min:     number
  /** % mínimo de confianza del par (CONFIANZA_MIN). */
  confianza_min:   number
  /** Estímulo al equipo (F4): los reconocimientos de la semana se ven en "Mi turno" de todo el equipo. */
  equipo_reconocimientos: boolean
  /** Opiniones internas mínimas en la semana para "Mejor servicio" (MIN_OPINIONES). */
  equipo_min_opiniones:   number
  /** Resumen semanal del equipo en Notificaciones del dueño. */
  equipo_resumen:         boolean
  /** F5: hasta 3 avisos del día para el dueño en Escritorio y Tu Día (datos reales). Encendido por defecto. */
  avisos_dueno:           boolean
  /** F5: un consejo de uso de ActivoPOS al día para el dueño. Encendido por defecto. */
  tips_sistema:           boolean
  /** Versión del asistente (ver asistente.ts). Por defecto la de siempre. */
  asistente_version:      VersionAsistente
  /** Nombre propio opcional (máx. NOMBRE_PROPIO_MAX); vacío = el de la versión. Mantiene el tono de la versión. */
  asistente_nombre:       string
}

const entero = (r: { min: number; max: number; defecto: number }) => z.number().int().min(r.min).max(r.max).catch(r.defecto)

export const ajustesSchema = z.object({
  activo:          z.boolean().catch(false),
  chequeo_min:     entero(CHEQUEO_MIN),
  quieta_min:      entero(QUIETA_MIN),
  max_por_cuenta:  entero(TOPE_CUENTA),
  usuarios_off:    z.array(z.number().int().positive()).max(500).catch([]),
  tipos_categoria: z.record(z.string().regex(/^\d+$/), z.enum(TIPOS_CATEGORIA)).catch({}),
  combina_activo:  z.boolean().catch(true),
  soporte_min:     entero(SOPORTE_MIN),
  confianza_min:   entero(CONFIANZA_MIN),
  equipo_reconocimientos: z.boolean().catch(true),
  equipo_min_opiniones:   entero(MIN_OPINIONES),
  equipo_resumen:         z.boolean().catch(true),
  avisos_dueno:           z.boolean().catch(true),
  tips_sistema:           z.boolean().catch(true),
  asistente_version:      z.enum(VERSIONES_ASISTENTE).catch(VERSION_DEFECTO),
  asistente_nombre:       nombrePropioSchema.catch(''),
})

/** Lee los ajustes de business.settings tolerando datos viejos o rotos (cada campo cae a su valor por defecto). */
export function readServicioAjustes(settings: unknown): ServicioAjustes {
  const raw = (settings as Record<string, unknown> | null | undefined)?.servicio_tips
  const base = raw && typeof raw === 'object' ? raw : {}
  return ajustesSchema.parse({
    activo: false, chequeo_min: CHEQUEO_MIN.defecto, quieta_min: QUIETA_MIN.defecto, max_por_cuenta: TOPE_CUENTA.defecto,
    usuarios_off: [], tipos_categoria: {}, combina_activo: true, soporte_min: SOPORTE_MIN.defecto, confianza_min: CONFIANZA_MIN.defecto,
    equipo_reconocimientos: true, equipo_min_opiniones: MIN_OPINIONES.defecto, equipo_resumen: true,
    avisos_dueno: true, tips_sistema: true, asistente_version: VERSION_DEFECTO, asistente_nombre: '',
    ...base,
  })
}

/** El asistente elegido por el dueño (versión + nombre propio). */
export const asistenteDe = (a: Pick<ServicioAjustes, 'asistente_version' | 'asistente_nombre'>): Asistente =>
  resolverAsistente(a.asistente_version, a.asistente_nombre)

/** El asistente sale para este usuario: encendido en el negocio y no apagado para él. */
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

/* ── Franjas horarias (venta sugerida): lo que combina a la mañana no es lo mismo que de noche ── */

export const FRANJAS = ['manana', 'mediodia', 'tarde', 'noche'] as const
export type Franja = typeof FRANJAS[number]
export const FRANJA_ETIQUETA: Record<Franja, string> = {
  manana: 'Mañana (5 a 11)', mediodia: 'Mediodía (11 a 15)', tarde: 'Tarde (15 a 19)', noche: 'Noche (19 a 5)',
}

/** Franja de una hora 0-23 del negocio (America/Caracas: la calcula businessHour). */
export function franjaDeHora(h: number): Franja {
  if (h >= 5 && h < 11) return 'manana'
  if (h >= 11 && h < 15) return 'mediodia'
  if (h >= 15 && h < 19) return 'tarde'
  return 'noche'
}
