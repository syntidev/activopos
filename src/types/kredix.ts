/**
 * Puente Kredix ↔ ActivoPOS (contrato v1, 2026-12-18). Tipos compartidos por API, lib y UI.
 * Kredix es el maestro del crédito, de los seriales y de la identidad del cliente de crédito.
 */

export const KREDIX_METODOS = ['efectivo', 'zelle', 'binance', 'transferencia', 'pago_movil', 'punto_venta'] as const
export type KredixMetodo = typeof KREDIX_METODOS[number]

export const KREDIX_MODALIDADES = ['divisa', 'bcv'] as const
export type KredixModalidad = typeof KREDIX_MODALIDADES[number]

export const KREDIX_FRECUENCIAS = ['semanal', 'quincenal', 'mensual'] as const
export type KredixFrecuencia = typeof KREDIX_FRECUENCIAS[number]

export const KREDIX_ESTADOS = ['pendiente', 'enviado', 'error', 'rechazado'] as const
export type KredixEstadoEnvio = typeof KREDIX_ESTADOS[number]

/** Ajustes del dueño (business.settings.kredix). Todos con control en Configuración › Integraciones › Kredix. */
export interface KredixSettings {
  cajeros_credito: boolean
  /** payment_method_id (string) → método de Kredix con el que se registra la inicial/contado. */
  mapeo_metodos: Record<string, KredixMetodo>
  modalidad: KredixModalidad
}

/** Cliente tal como lo devuelve Kredix (GET /clientes/buscar, GET /clientes/{id}, POST /clientes). */
export interface KredixCliente {
  id: number
  nombre: string
  cedula: string | null
  telefono: string | null
  saldo_usd: number
  en_mora: boolean
  dias_sin_pagar: number | null
  creditos_activos: number
  ficha_completa: boolean
  fusionado_desde?: number
  ya_existia?: boolean
}

export interface KredixReglaPlazo { monto_desde_usd: number; monto_hasta_usd: number | null; plazo_meses: number; frecuencia?: KredixFrecuencia }

export interface KredixReglas {
  frecuencias: KredixFrecuencia[]
  plazos: KredixReglaPlazo[]
  modalidades: KredixModalidad[]
}

/** Lo que el cobro manda al servidor de ActivoPOS (POST /api/sales y PATCH /api/sales/[id]/pay). */
export interface KredixCobroInput {
  /** Cliente LOCAL de ActivoPOS (vinculado a Kredix, o con cédula/teléfono si Kredix no respondía). */
  client_id: number
  credito?: { plazo_meses: number; frecuencia_pago: KredixFrecuencia; modalidad?: KredixModalidad }
  /** Seriales por producto (en el orden de las unidades). Vacío = «Lo cargo después en Kredix». */
  seriales?: { product_id: number; seriales: string[] }[]
}

/** Resultado del envío que el cobro devuelve al POS para el recibo. */
export interface KredixResultadoCobro {
  estado: KredixEstadoEnvio
  mensaje: string
  seriales_pendientes: number
}

/** Contexto que el cobro pide para armar el panel Kredix. */
export interface KredixCobroContexto {
  configurado: boolean
  puede_credito: boolean
  productos_serial: number[]
  cliente: KredixClienteLocal | null
}

export interface KredixClienteLocal {
  id: number
  name: string
  cedula: string | null
  phone: string | null
  kredix_cliente_id: number | null
}

export interface KredixEnvioFila {
  id: number
  sale_id: number
  ticket_number: string
  tipo: 'venta' | 'evento'
  subtipo: string
  referencia_externa: string
  estado: KredixEstadoEnvio
  intentos: number
  proximo_intento: string | null
  ultimo_error: string | null
  cliente: string | null
  total_usd: number
  url: string | null
  created_at: string
}
