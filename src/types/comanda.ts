// Comanda de cocina y cuenta del cliente del Modo Caja (impresión ESC/POS). Sin schema: lo marchado de cada cuenta
// vive en la bitácora (activity_logs, action 'pos_comanda_marchada', model_type 'sale', model_id = id del borrador).

import type { PrintSettings, ThermalPaper } from '@/types/thermal'

/** Línea de la cuenta tal como la ve la cocina; el servidor resuelve nombre, talla/variante y si se prepara. */
export interface ComandaLineaEntrada {
  /** `${product_id}-${variant_id ?? 'x'}`: la misma clave de línea que usa el POS. */
  clave:        string
  product_name: string
  /** Nombre que sale en el papel: el plato ("Smash Burger · Doble") o, en un extra, su variante ("Huevo"). */
  impreso:      string
  cantidad:     number
  peso:         boolean
  /** El producto está en una categoría con requires_preparation = true. */
  prep:         boolean
  /** Nota de cocina de la línea ("sin cebolla"), si la tiene. */
  nota?:        string | null
}

/** Lo ya marchado de una línea: cantidad, nombre impreso y si es un extra (para el papel de ANULADO). */
export interface MarchadoLinea { q: number; n: string; e: boolean; p: boolean }
export type Marchado = Record<string, MarchadoLinea>

export interface ComandaRenglon {
  cantidad: number
  nombre:   string
  peso:     boolean
  /** Nota de cocina del plato ("sin cebolla"). Solo en los platos nuevos de una marcha. */
  nota?:    string | null
}

/** Un plato nuevo con sus extras nuevos; `plato` null = solo se agregan extras a un plato que ya se marchó (`para`). */
export interface ComandaGrupo {
  plato:  ComandaRenglon | null
  para:   string
  extras: ComandaRenglon[]
}

export interface ComandaAnulada extends ComandaRenglon { extra: boolean }

export interface ResultadoMarcha {
  nuevas:       ComandaGrupo[]
  anuladas:     ComandaAnulada[]
  /** Estado tras esta marcha (lo que queda guardado). */
  marchado:     Marchado
  platosNuevos: number
}

/** Comanda tal como se imprimió (se guarda para reimprimirla). */
export interface ComandaImpresa {
  numero:   number
  at:       string
  etiqueta: string
  usuario:  string
  nota:     string | null
  nuevas:   ComandaGrupo[]
  anuladas: ComandaAnulada[]
}

/** Lo que el cliente necesita para imprimir: papel, code page, encabezado, impresora de cocina y el interruptor. */
export interface ImpresionMeta {
  business_id:        number
  negocio:            string
  paper:              ThermalPaper | null
  print:              PrintSettings
  /** PrepStation.printer_name de la estación por defecto (o la primera con impresora). Null = la impresora de caja. */
  impresora_cocina:   string | null
  /** Interruptores de Configuración › Impresión que también aplican a la cuenta impresa. */
  ticket?:            { show_bcv_rate: boolean; show_cashier_name: boolean }
}

export interface ComandaEstado {
  veces:            number
  ultima_at:        string | null
  marchado:         Marchado
  /** Productos activos del negocio en categorías con requires_preparation = true. */
  prep_ids:         number[]
  ultima:           ComandaImpresa | null
  cuentas_impresas: number
  meta:             ImpresionMeta
}

/** Cuenta para el cliente: líneas con precio y totales en $ y Bs con la tasa del momento. */
export interface CuentaRenglon {
  cantidad:     number
  nombre:       string
  peso:         boolean
  subtotal_usd: number
  extra:        boolean
}

export interface CuentaImpresion {
  etiqueta:     string
  usuario:      string
  at:           string
  lineas:       CuentaRenglon[]
  subtotal_usd: number
  descuento_usd: number
  cargo_usd:    number
  iva_usd:      number
  total_usd:    number
  total_bs:     number
  rate:         number
  /** Descuento por pago en divisa activo: línea informativa al pie ("Pagando en divisa: $X (−N %)"). No cambia el total. */
  divisa?:      { texto: string; total_usd: number } | null
  /** Ticket simple (Configuración › Impresión): sin productos, solo totales en $ y Bs. */
  simple?:      boolean
  /** Tasa BCV visible (interruptor "Tasa BCV"). Ausente = sí. */
  tasa?:        boolean
  /** Nombre de quien atendió (interruptor "Nombre del cajero"). Ausente = sí. */
  atendio?:     boolean
}
