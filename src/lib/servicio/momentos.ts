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

/**
 * Ritual de plantilla: `texto` tutea, `usted` es el mismo ritual en trato formal (versión "Asistente"). Los rituales le hablan al
 * equipo en imperativo, así que no cambian con el género del asistente (Antonio, Sofía o el neutro).
 * `pregunta`: cómo se le confirma al CLIENTE en /opina (sí/no, sin nombres del personal). Sin pregunta, el ritual no se puede
 * verificar y nunca suma en la medición (queda solo como recordatorio del mesero).
 *
 * Regla (Carlos, 2026-12-17): ningún ritual pide algo que necesariamente ocurrió ANTES de su momento. Al abrir la cuenta el
 * mesero ya estuvo con el cliente: nada de "saluda"; el primer ritual es lo que sigue de verdad.
 */
export interface RitualPlantilla { texto: string; usted: string; momento: Momento; pregunta?: string }

/** Plantilla de un negocio de comida (Café): se aplica con un botón y queda editable. */
export const PLANTILLA_COMIDA: ReadonlyArray<RitualPlantilla> = [
  { texto: 'Ofrece algo de tomar mientras deciden', usted: 'Ofrezca algo de tomar mientras deciden', momento: 'abrir', pregunta: '¿Te ofrecieron algo de tomar mientras decidías?' },
  { texto: 'Lleva agua y servilletas', usted: 'Lleve agua y servilletas', momento: 'abrir', pregunta: '¿Te llevaron agua y servilletas?' },
  { texto: 'Lleva salsas y cubiertos', usted: 'Lleve salsas y cubiertos', momento: 'marchar', pregunta: '¿Tuviste salsas y cubiertos a tiempo?' },
  { texto: 'Pasa a preguntar cómo está todo', usted: 'Pase a preguntar cómo está todo', momento: 'chequeo', pregunta: '¿Pasaron a preguntarte cómo estaba todo?' },
  { texto: 'Ofrece postre o café', usted: 'Ofrezca postre o café', momento: 'plato_fuerte', pregunta: '¿Te ofrecieron postre o café?' },
  { texto: 'Limpia la mesa', usted: 'Limpie la mesa', momento: 'pedir_cuenta', pregunta: '¿Te limpiaron la mesa?' },
  { texto: 'Despídete e invítalos a volver', usted: 'Despídase e invítelos a volver', momento: 'cobrada' },
]

/** Plantilla de una tienda (POS clásico): para qué lo necesita, confirmar modelo, accesorio compatible, garantía y cuidados, volver. */
export const PLANTILLA_RETAIL: ReadonlyArray<RitualPlantilla> = [
  { texto: 'Pregunta para qué uso lo necesita', usted: 'Pregunte para qué uso lo necesita', momento: 'abrir', pregunta: '¿Te preguntaron para qué lo necesitabas?' },
  { texto: 'Confirma modelo, talla o compatibilidad', usted: 'Confirme modelo, talla o compatibilidad', momento: 'primer_plato', pregunta: '¿Te ayudaron a confirmar el modelo o la talla?' },
  { texto: 'Ofrece un accesorio compatible', usted: 'Ofrezca un accesorio compatible', momento: 'combina', pregunta: '¿Te recomendaron algún accesorio?' },
  { texto: 'Explica la garantía y los cuidados', usted: 'Explique la garantía y los cuidados', momento: 'cobrada', pregunta: '¿Te explicaron la garantía y los cuidados?' },
  { texto: 'Invítalo a volver', usted: 'Invítelo a volver', momento: 'cobrada' },
]

/** Plantilla de catálogo / pedidos web (pantalla Pedidos): confirmar, avisar que está listo y pedir la opinión. */
export const PLANTILLA_CATALOGO: ReadonlyArray<RitualPlantilla> = [
  { texto: 'Confirma el pedido al cliente', usted: 'Confirme el pedido al cliente', momento: 'pedido_nuevo' },
  { texto: 'Avísale al cliente que su pedido está listo', usted: 'Avísele al cliente que su pedido está listo', momento: 'pedido_listo' },
  { texto: 'Pídele su opinión sobre el pedido', usted: 'Pídale su opinión sobre el pedido', momento: 'pedido_despachado' },
]

/**
 * Textos de plantillas VIEJAS que ya quedaron guardados en negocios que las aplicaron. Se muestran con el ritual nuevo (sin SQL:
 * se resuelve al leer; al guardar Configuración la fila queda con el texto nuevo). `momento` acota el reemplazo cuando el
 * texto viejo sigue siendo un ritual vigente en otro momento (tienda: "para qué uso" pasó de primer producto a abrir).
 */
const LEGADO: ReadonlyArray<{ texto: string; usted: string; momento?: Momento; ahora: RitualPlantilla }> = [
  { texto: 'Saluda y preséntate', usted: 'Salude y preséntese', ahora: PLANTILLA_COMIDA[0] },
  { texto: 'Saluda y pregunta qué busca', usted: 'Salude y pregunte qué busca', ahora: PLANTILLA_RETAIL[0] },
  { texto: 'Pregunta para qué uso lo necesita', usted: 'Pregunte para qué uso lo necesita', momento: 'primer_plato', ahora: PLANTILLA_RETAIL[1] },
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

/** El ritual de plantilla (vigente) que corresponde a un texto guardado; null = lo escribió el dueño. */
export function ritualDePlantilla(texto: string, momento?: string): RitualPlantilla | null {
  for (const l of LEGADO) {
    if ((l.texto === texto || l.usted === texto) && (!l.momento || l.momento === momento)) return l.ahora
  }
  for (const p of PLANTILLAS) for (const r of p.rituales) if (r.texto === texto || r.usted === texto) return r
  return null
}

/**
 * Un ritual guardado tal cual salió de una plantilla (en cualquiera de los dos tratos, o de una plantilla vieja) se dice en el
 * trato del asistente elegido y con el texto vigente; cualquier otro texto lo escribió el dueño y se respeta letra por letra.
 * `momento` (el de la fila) desambigua los textos viejos que cambiaron de momento.
 */
export function textoEnTrato(texto: string, trato: Trato, momento?: string): string {
  const r = ritualDePlantilla(texto, momento)
  return r ? textoPlantilla(r, trato) : texto
}

/**
 * Pregunta sí/no para el cliente cuando el dueño escribió su propio ritual: solo en momentos cuyo resultado el cliente nota.
 * En los demás momentos un ritual escrito a mano no se puede verificar (queda como recordatorio).
 */
const PREGUNTA_MOMENTO: Partial<Record<Momento, string>> = {
  plato_fuerte: '¿Te ofrecieron postre o algo de tomar?',
  combina:      '¿Te recomendaron algo para acompañar?',
  chequeo:      '¿Pasaron a preguntarte cómo estaba todo?',
}

/** La pregunta al cliente de un ritual (texto como se guardó + su momento); null = no verificable por el cliente. */
export function preguntaDeRitual(texto: string, momento: string): string | null {
  const r = ritualDePlantilla(texto, momento)
  if (r) return r.pregunta ?? null
  return PREGUNTA_MOMENTO[momento as Momento] ?? null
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
