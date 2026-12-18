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
  /** % de mora que se precarga al encender «Financiar con plan» en el cobro (0–100, por defecto 0). El cajero lo puede cambiar. */
  mora_sugerida: number
}

/** Plan de cuotas de una venta a Crédito Kredix (adenda v1.2). Ausente = crédito simple (clientes de la casa). */
export interface KredixPlanCobro { numero_cuotas: number; porcentaje_mora: number }

/** Cuota del plan: la que calcula la vista previa del cobro o la que devuelve Kredix en `plan.cuotas`. `vence` = YYYY-MM-DD. */
export interface KredixCuota { numero: number; monto_usd: number; vence: string }

/** Cuotas por defecto como máximo si Kredix no dice `plan.cuotas_max` (mismo tope que su formulario web). */
export const KREDIX_CUOTAS_MAX = 36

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

/** Tramo de GET /reglas-credito (`plazos_por_monto` de Kredix, ReglaPlazo): plazo permitido según el monto financiado. */
export interface KredixReglaPlazo { monto_min: number; monto_max: number; plazo_min_meses: number; plazo_max_meses: number; requiere_abono: boolean }

/** GET /reglas-credito tal como lo devuelve Kredix (ActivoPosController::reglasCredito). */
export interface KredixReglas {
  frecuencias: KredixFrecuencia[]
  modalidades: KredixModalidad[]
  /** Métodos con los que Kredix acepta la inicial: valida el mapeo de Configuración. */
  metodos_inicial: KredixMetodo[]
  plazos_por_monto: KredixReglaPlazo[]
  /** Adenda v1.2: tope de cuotas del plan (1–36). */
  plan: { cuotas_max: number }
}

/** Lo que el cobro manda al servidor de ActivoPOS (POST /api/sales y PATCH /api/sales/[id]/pay). */
export interface KredixCobroInput {
  /** Cliente LOCAL de ActivoPOS (vinculado a Kredix, o con cédula/teléfono si Kredix no respondía). Obligatorio con una línea tildada o Crédito Kredix. */
  client_id?: number
  /** `plan` (adenda v1.2): «Financiar con plan». Solo existe dentro de `credito`: nunca viaja con una venta de contado. */
  credito?: { plazo_meses: number; frecuencia_pago: KredixFrecuencia; modalidad?: KredixModalidad; plan?: KredixPlanCobro }
  /**
   * Casilla «Lleva serial (garantía)» POR LÍNEA (contrato v1.1). `indice` = posición de la línea en la venta (orden de creación);
   * `product_id` la confirma. Un serial por unidad, en orden; '' = «lo cargo después en Kredix». Línea ausente = default del producto.
   */
  lineas?: KredixLineaCobro[]
}

export interface KredixLineaCobro { indice: number; product_id: number; lleva_serial: boolean; seriales: string[] }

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
  /** % de mora sugerido (Configuración › Integraciones › Kredix): se precarga al encender «Financiar con plan». */
  mora_sugerida: number
  /** Productos del cobro cuyo default es «lleva serial» (Product.lleva_serial): su casilla nace tildada. */
  productos_serial: number[]
  cliente: KredixClienteLocal | null
  /** Con `sale_id` (cobro de una venta ya creada: mesa, venta pendiente): sus líneas en el orden del servidor. */
  lineas?: KredixLineaVenta[]
}

/** Línea de una venta tal como la ordena el servidor (por id): base de la casilla por línea en cobros de ventas ya creadas. */
export interface KredixLineaVenta { product_id: number; name: string; qty: number }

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
  /** Venta financiada con plan: cuotas pedidas y, si Kredix ya respondió, sus cuotas con fecha. null = crédito simple o contado. */
  plan: { numero_cuotas: number; porcentaje_mora: number; cuotas: KredixCuota[] | null } | null
}
