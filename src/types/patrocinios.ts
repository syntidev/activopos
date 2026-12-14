import type { Estado, Modalidad, SituacionCuota } from '@/lib/patrocinios-reglas'

export type Tamano = 'grande' | 'mediano' | 'pequeno'

/** Lo único que sale al público: sin teléfono, correo, RIF ni montos. */
export interface PatrocinadorPublico {
  id: number
  empresa: string
  logo: string | null
  /** Enlace propio de clic; null si no dio web ni Instagram. */
  url: string | null
  frase: string | null
  nivel: string | null
  tamano: Tamano
}

export interface PagoDTO {
  id: number
  monto_usd: number
  metodo: string
  referencia: string | null
  fecha: string
  anulado: boolean
  motivo_anulacion: string | null
  created_at: string
}

export interface CuotaDTO {
  id: number
  periodo: string
  monto_usd: number
  situacion: SituacionCuota
  abonado_usd: number
  saldo_usd: number
  pagado_at: string | null
  pagos: PagoDTO[]
}

export interface PatrocinioActivoDTO {
  activo_id: number
  nombre: string
  tipo: 'web' | 'fisico'
  ubicacion: string | null
  suelto: boolean
  estado_entrega: 'pendiente' | 'entregado'
  nota: string | null
}

export interface PatrocinioDTO {
  id: number
  /** Referencia legible: P200K-0007. */
  numero: string
  nivel_id: number | null
  nivel: string | null
  empresa: string
  contacto_nombre: string
  telefono: string
  email: string | null
  rif: string | null
  logo_path: string | null
  sin_logo: boolean
  pide_diseno: boolean
  url_destino: string | null
  frase: string | null
  estado: Estado
  motivo_rechazo: string | null
  modalidad: Modalidad
  precio_usd: number
  dias_gracia: number
  vigente_desde: string | null
  vigente_hasta: string | null
  dias_restantes: number | null
  al_dia: boolean
  /** El organizador autorizó mostrarlo sin pago hasta `publicado_hasta`. */
  publicado_organizador: boolean
  publicado_hasta: string | null
  publicado_nota: string | null
  tiene_reporte: boolean
  created_at: string
  cuotas: CuotaDTO[]
  activos: PatrocinioActivoDTO[]
}

/** Forma de pago del evento. Las nuevas traen además sus campos (correo, banco…); `detalle` es el texto para mostrar. */
export interface PagoDestino {
  metodo: string
  detalle: string
}

/** Respuestas de /api/evento que consume el panel. */
export interface EventoPanelDTO {
  id: number
  slug: string
  nombre: string
  edicion: number
  fecha_evento: string
  tema: 'clasico' | 'vdv2027'
  activo: boolean
  /** Cifras de la landing (kilometros, ciclistas, ediciones); null = valores por defecto. */
  cifras: Record<string, string | number> | null
  datos_pago: PagoDestino[] | null
  whatsapp_contacto: string | null
  salida_nombre: string | null
  meta_nombre: string | null
  /** Solicitudes del formulario sin atender. Solo en GET /api/evento. */
  solicitudes_nuevas?: number
}

export interface ActivoDTO {
  id: number
  tipo: 'web' | 'fisico'
  nombre: string
  ubicacion: string | null
  precio_usd: number
  cupos: number
  orden: number
  activo: boolean
  ocupados: number
}

export interface NivelDTO {
  id: number
  nombre: string
  precio_temporada_usd: number
  precio_mensual_usd: number | null
  cupos_max: number
  orden: number
  tamano: Tamano
  activo_ids: number[]
  ocupados: number
}
