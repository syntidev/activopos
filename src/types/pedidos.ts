import type { FinancingColumns } from '@/types/financing'

// Datos del pedido que necesita el modal de cobro (subconjunto de la fila del Kanban).
export interface CobrarPedidoItem {
  product_name: string
  quantity:     number | string
  subtotal_usd: number | string
}

/** Datos de envío del pedido: snapshot ship_* (puede venir null) y los campos viejos de respaldo. */
export interface OrderShippingFields {
  client_name?:      string | null
  client_phone?:     string | null
  client_cedula?:    string | null
  recipient_name?:   string | null
  delivery_address?: string | null
  ship_nombre?:      string | null
  ship_cedula?:      string | null
  ship_telefono?:    string | null
  ship_direccion?:   string | null
  /** Método elegido al crear el pedido, congelado en el pedido. */
  ship_metodo_label?: string | null
  /** true = la cédula coincide con un cliente registrado con otro nombre. */
  cedula_alert?:     boolean
  /** Carta: motivo por el que el pedido NO llegó a la pantalla de cocina (null/undefined = no hay aviso). */
  kds_aviso?:        string | null
}

export interface CobrarPedidoData extends OrderShippingFields, FinancingColumns {
  id:           number
  order_number: string
  client_name:  string | null
  client_phone: string | null
  total_usd:    number | string
  total_bs:     number | string
  rate_used:    number | string
  client_cedula?: string | null
  delivery_type?: string | null
  items:        CobrarPedidoItem[]
}

/* ── Cobro adicional ("Agregar y cobrar aparte") en un pedido ya cobrado o a crédito ── */

/** Variante tal como la devuelve /api/products/search (lo necesario para el precio estimado). */
export interface AdicionalVariante {
  id:               number
  valor:            string
  precio_extra:     number
  price_usd:        number | null
  divisa_price_usd: number | null
}

/** Producto de /api/products/search para el mini-carrito del adicional. */
export interface AdicionalProducto {
  id:                         number
  name:                       string
  sale_mode:                  'unit' | 'weight'
  price_per_unit_usd:         number | null
  price_per_kg_usd:           number | null
  wholesale_price_usd:        number | null
  wholesale_price_per_kg_usd: number | null
  variants:                   AdicionalVariante[]
}

/** Línea del mini-carrito: la cantidad se escribe (por peso admite decimales); el precio es solo estimado (el servidor reprecia). */
export interface AdicionalLinea {
  product_id:    number
  product_name:  string
  variant_id:    number | null
  variant_label: string | null
  sale_mode:     'unit' | 'weight'
  quantity:      string
  price_usd:     number
}

/** Un cobro del pedido: la venta original o una adicional (GET /api/orders/[id] → cobros). */
export interface PedidoCobro {
  sale_id:       number
  ticket_number: string
  tipo:          'venta' | 'adicional'
  status:        string
  total_usd:     number
  total_bs:      number
}
