/** Respuesta de GET /api/pos/cuentas (Modo Caja restaurante). */

export interface PedidoPorCobrar {
  id:             number
  order_number:   string
  cliente:        string | null
  platos:         number
  total_usd:      number
  total_bs:       number
  /** ISO 8601 */
  creado:         string
  /** Lo que el cliente declaró en el checkout ('bs' = pago móvil, 'divisa', 'cashea'). */
  pago_declarado: string | null
}

export interface VentaCobrada {
  id:        number
  ticket:    string
  cliente:   string | null
  total_usd: number
  total_bs:  number
  metodo:    string
  /** ISO 8601 */
  cobrada:   string
}

export interface CuentasCajaResponse {
  ok:            true
  negocio:       string
  kds_activo:    boolean
  /** Modo mesero activo: las cuentas con etiqueta son del salón y la caja las relee en cada refresco. */
  modo_mesero:   boolean
  caja:          { abierta_desde: string; usuario: string } | null
  por_cobrar:    PedidoPorCobrar[]
  cobradas:      VentaCobrada[]
  cobrado_total: { usd: number; bs: number }
}
