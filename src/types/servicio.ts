import type { ApiPOSProduct } from '@/lib/pos-products'
import type { Momento, ServicioAjustes, TipoCategoria } from '@/lib/servicio/momentos'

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
