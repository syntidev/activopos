import type { ApiPOSProduct } from '@/lib/pos-products'
import type { Franja, Momento, ServicioAjustes, TipoCategoria } from '@/lib/servicio/momentos'
import type { ParesPorFranja } from '@/lib/servicio/pares'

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
  /** Antonio sale para este usuario (negocio encendido y el usuario no lo apagó). */
  activo:        boolean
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
  /** Lo cobrado de verdad por los productos agregados desde Antonio (1 unidad por sugerencia, cuentas ya cobradas). */
  generado:    { usd: number; bs: number; cobradas: number }
  porTipo:     Array<{ tipo: TipoSugerencia; mostradas: number; agregadas: number; usd: number }>
  porFranja:   Array<{ franja: Franja; mostradas: number; agregadas: number }>
  /** Lo que más se aceptó: origen (si es "Combina con…") → producto sugerido. */
  top:         Array<{ tipo: TipoSugerencia; origen: string | null; producto: string; mostradas: number; agregadas: number; usd: number; bs: number }>
  /** Los pares que el motor ve hoy (todo el día), con su fuerza: para entender qué va a sugerir Antonio. */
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
