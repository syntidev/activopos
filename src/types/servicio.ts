import type { ApiPOSProduct } from '@/lib/pos-products'
import type { Franja, Momento, ServicioAjustes, TipoCategoria } from '@/lib/servicio/momentos'
import type { ParesPorFranja } from '@/lib/servicio/pares'
import type { AvisoDueno } from '@/lib/servicio/avisos'
import type { TipSistema } from '@/lib/servicio/tips-sistema'
import type { Asistente } from '@/lib/servicio/asistente'

/** Ritual del negocio tal como lo entrega la API (servicio_rituales). */
export interface RitualDTO {
  id:      number
  texto:   string
  momento: Momento
  activo:  boolean
  orden:   number
}

/** GET /api/servicio/contexto: lo que el motor de tips necesita en la tableta y en la caja. */
export interface ServicioContexto {
  /** El asistente sale para este usuario (negocio encendido y el usuario no lo apagó). */
  activo:        boolean
  /** Quién habla (versión elegida por el dueño, con su nombre, trato y género). */
  asistente:     Asistente
  /** El negocio lo tiene encendido pero este usuario lo apagó (la tableta ofrece volver a encenderlo). */
  apagadoPorMi:  boolean
  ajustes:       Pick<ServicioAjustes, 'chequeo_min' | 'quieta_min' | 'max_por_cuenta'>
  /** Solo los rituales activos, en el orden del dueño. */
  rituales:      RitualDTO[]
  /** Tipo de cada producto del negocio que es plato fuerte, postre o bebida (id de producto → tipo). */
  tipos:         Record<string, Exclude<TipoCategoria, 'otro'>>
  /** Productos reales para sugerir con un toque, de más a menos vendido (30 días): nunca agotados ni con variantes. */
  sugerencias:   { postre: ApiPOSProduct[]; bebida: ApiPOSProduct[] }
  /**
   * "Combina con…": pares reales de los últimos 60 días por franja horaria. `productos` trae SOLO los consecuentes que hoy
   * se pueden ofrecer con un toque (con stock, disponibles, sin variantes, sin costo): un par cuyo producto no está aquí
   * no se sugiere.
   */
  combina:       { activo: boolean; pares: ParesPorFranja; productos: Record<string, ApiPOSProduct>; nombres: Record<string, string> }
}

/* ── Venta sugerida: medición (servicio_sugerencias) ── */

export type TipoSugerencia = 'combina' | 'postre' | 'bebida'
export type ResultadoSugerencia = 'mostrada' | 'agregada' | 'ignorada'

/** POST /api/servicio/sugerencias: la tarjeta con producto salió o se resolvió. */
export interface SugerenciaPost {
  cuenta_id:       number
  cuenta_etiqueta: string
  producto_id:     number
  origen_id:       number | null
  tipo:            TipoSugerencia
  resultado:       ResultadoSugerencia
  franja:          Franja
}

/** GET /api/reports/venta-sugerida (Reportes › Venta sugerida, solo el dueño). */
export interface VentaSugeridaResumen {
  desde:       string
  hasta:       string
  mostradas:   number
  agregadas:   number
  /** 0-1 (agregadas / mostradas). null sin sugerencias. */
  tasa:        number | null
  /** Lo cobrado de verdad por los productos agregados desde el asistente (1 unidad por sugerencia, cuentas ya cobradas). */
  generado:    { usd: number; bs: number; cobradas: number }
  porTipo:     Array<{ tipo: TipoSugerencia; mostradas: number; agregadas: number; usd: number; bs: number }>
  porFranja:   Array<{ franja: Franja; mostradas: number; agregadas: number }>
  /** Lo que más se aceptó: origen (si es "Combina con…") → producto sugerido. */
  top:         Array<{ tipo: TipoSugerencia; origen: string | null; producto: string; mostradas: number; agregadas: number; usd: number; bs: number }>
  /** Los pares que el motor ve hoy (todo el día), con su fuerza: para entender qué va a sugerir el asistente. */
  detectados:  Array<{ origen: string; producto: string; soporte: number; confianza: number; lift: number }>
}

export type EstadoCheck = 'hecho' | 'omitido'

/** Ritual marcado en una cuenta (servicio_checks). */
export interface CheckDTO {
  cuenta_id:    number
  ritual_id:    number | null
  ritual_texto: string
  momento:      Momento
  estado:       EstadoCheck
  usuario:      string
  created_at:   string
}

/** GET /api/servicio/config (Configuración › Servicio). */
export interface ServicioConfigDTO {
  ajustes:    ServicioAjustes
  rituales:   RitualDTO[]
  categorias: Array<{ id: number; nombre: string; tipo: TipoCategoria; deducido: TipoCategoria }>
  usuarios:   Array<{ id: number; nombre: string; rol: string }>
}

/* ── Estímulo al equipo (F4): "Mi turno", reconocimientos y desempeño del servicio. Solo datos INTERNOS: nunca reseñas de
 *    Google ni que el cliente nombre a alguien (política de reseñas de Google). ── */

export interface MonedaDTO { usd: number; bs: number }

/**
 * Métricas de una persona en un rango (todas de tablas internas: servicio_checks, servicio_sugerencias, customer_feedback, sales).
 * Servicio verificable (Carlos, 2026-12-17): el ranking, los reconocimientos, los avisos y el CSV de incentivos usan SOLO lo
 * verificable (`verificado`, `sugerencias.cobradas`, `postres`/`bebidas` vendidos, `opinion`, `mesas_perfectas`). `rituales`
 * es lo MARCADO por la persona: informativo, su lista personal, nunca suma.
 */
export interface MetricasPersona {
  user_id:   number
  nombre:    string
  rol:       string
  /** Marcado por la persona (informativo, sin ranking): "Hecho" y "Ahora no" del checklist (sin los avisos del sistema). */
  rituales:  { hechos: number; ahora_no: number }
  /** Rituales que el CLIENTE confirmó (sí) o negó (no) en /opina. Lo único que vuelve verificado un ritual. */
  verificado: { confirmados: number; negados: number }
  /**
   * Tarjetas con producto (venta sugerida) que le salieron y las que agregó con el toque (marca); `cobradas` = el producto
   * sugerido está en la venta cobrada (lo verificable); `generado` = lo cobrado por ellas.
   */
  sugerencias: { mostradas: number; agregadas: number; cobradas: number; generado: MonedaDTO }
  /** Opinión privada del cliente de SUS cuentas (customer_feedback.atendio_id). null sin opiniones. */
  opinion:   { promedio: number | null; cantidad: number }
  /** Cuentas cobradas que atendió (sales.atendio_id) y su ticket promedio neto. */
  mesas:     number
  vendido:   MonedaDTO
  ticket:    MonedaDTO | null
  /** Mesas cobradas con al menos un postre VENDIDO (sale_items de categorías tipo postre, sin lo devuelto). */
  postres:   number
  /** Mesas cobradas con al menos una bebida VENDIDA. */
  bebidas:   number
  /** Mesas con opinión ≥ 4, sin ningún "no" del cliente y con algo verificado (ritual confirmado o sugerencia cobrada). */
  mesas_perfectas: number
}

export type TipoReconocimiento = 'mejor_servicio' | 'postres' | 'mesa_perfecta'

/** Reconocimiento semanal. `detalle` (el número que lo explica) solo lo ve el dueño o la propia persona. */
export interface ReconocimientoDTO {
  tipo:    TipoReconocimiento
  titulo:  string
  user_id: number
  nombre:  string
  detalle: string | null
}

/** GET /api/servicio/mi-turno: lo de quien pide y nada de otra persona (salvo el nombre en un reconocimiento). */
export interface MiTurnoDTO {
  periodo:  'hoy' | 'semana'
  desde:    string
  hasta:    string
  yo:       MetricasPersona
  /** Reconocimientos de la última semana cerrada (lunes a domingo). Vacío si el dueño no los muestra al equipo. */
  reconocimientos: { semana: string; visibles: boolean; lista: ReconocimientoDTO[] }
  /** Quién le habla en "Mi turno" (nombre y trato). */
  asistente: Asistente
}

/** GET /api/reports/servicio-equipo (solo el dueño). */
export interface DesempenoEquipoDTO {
  semana:    string
  desde:     string
  hasta:     string
  personas:  MetricasPersona[]
  reconocimientos: ReconocimientoDTO[]
}

/* ── El asistente para el dueño (F5): avisos del día y consejos del sistema ── */

/** GET /api/servicio/avisos (solo el dueño). `dia` = día del negocio (AAAA-MM-DD): el descarte vale por ese día. */
export interface AvisosDuenoDTO {
  dia:    string
  avisos: AvisoDueno[]
  asistente: Asistente
  tip:    Omit<TipSistema, 'archivo' | 'evidencia' | 'usted'> | null
}
