export type { SessionPayload as SessionUser } from '@/lib/auth'

export interface BusinessSettings {
  pin?: string
}

export type UserRole = 'super_admin' | 'admin' | 'cashier' | 'operador_reservas' | 'waiter' | 'kitchen' | 'mesero'

export interface ClientRecord {
  id: number
  name: string
  cedula: string | null
  phone: string | null
  email: string | null
  notes: string | null
  price_tier: 'detal' | 'mayorista'
  /** Dirección de envío guardada del cliente (la que usa "misma dirección guardada"). */
  address?: string | null
  /** Identidad confirmada por un admin. */
  verified?: boolean | null
  created_at: Date
  pending_balance_usd: number
}

export interface SaleHistoryItem {
  id: number
  ticket_number: string
  status: 'quote' | 'pending' | 'paid' | 'cancelled' | 'draft' | 'returned' | 'partial_return' | 'credit'
  total_usd: number
  total_bs: number
  rate_used: number
  sold_at: Date | null
  created_at: Date
  abonos: Array<{ id: number; amount_usd: number; created_at: Date; notes: string | null }>
  balance_remaining: number
}

export interface ClientHistory {
  client: { id: number; name: string; cedula: string | null; phone: string | null; pending_balance_usd: number }
  sales: SaleHistoryItem[]
}

export interface PaymentMethod {
  id:   number
  name: string
  type: string
  /** Financiadora: exige cédula (V/E) antes de cobrar. */
  is_financing?: boolean
}

export interface ClientHistoryData extends ClientHistory {
  paymentMethods: PaymentMethod[]
}

export interface AbonoTarget {
  saleId:       number
  ticketNumber: string
  maxAmount:    number
}

export interface AbonoForm {
  amount_usd:        string
  payment_method_id: string
  reference:         string
  notes:             string
}

export interface BusinessConfig {
  id:                          number
  name:                        string
  legal_name:                  string | null
  rif:                         string | null
  logo_path:                   string | null
  address:                     string | null
  city:                        string | null
  state:                       string | null
  phone:                       string | null
  email:                       string | null
  theme:                       string
  theme_color:                 string
  rate_source:                 'bcv' | 'parallel' | 'manual' | string
  current_rate:                number
  allow_cashier_price_override: boolean
  /** Tope de descuento (%) que autoriza el PIN de un cajero; por encima, PIN de administrador. */
  max_discount_pct?:           number
  max_open_tickets:            number
  /** Modo Caja restaurante (settings.pos_modo_cuentas): cuentas en lista en vez de pestañas. */
  pos_modo_cuentas?:           boolean
  /** Modo mesero en tableta (settings.pos_modo_mesero): /mesero toma pedidos sobre las cuentas del Modo Caja. */
  pos_modo_mesero?:            boolean
  /** «El mesero puede dividir y mover cuentas» (settings.pos_mesero_acciones_cuenta; ausente = true). */
  pos_mesero_acciones_cuenta?: boolean
  /** Primera pestaña del POS (settings.pos_favoritos_modo; ausente = 'mixto'). */
  pos_favoritos_modo?:         import('./pos-favoritos').FavoritosModo
  /** Orden manual de los ⭐ (settings.pos_favoritos_orden). */
  pos_favoritos_orden?:        number[]
  pos_mode?:                   'ticket' | 'invoice'
  catalog_title?:              string | null
  catalog_desc?:               string | null
  catalog_desc_enabled?:       boolean
  catalog_instagram?:          string | null
  catalog_hours?:              string | null
  catalog_cover_path?:         string | null
  catalog_default_currency?:   'usd' | 'bs' | 'both'
  quotation_footer?:           string | null
}

export type TicketFormat        = 'carta' | '80mm' | '58mm'
export type TicketForeignFormat = 'usd' | 'ref'

export interface TicketConfig {
  ticket_prefix:   string
  ticket_footer:   string | null
  ticket_format:   TicketFormat
  // Columnas visibles
  show_description:    boolean
  show_bs:             boolean
  show_foreign:        boolean
  foreign_format:      TicketForeignFormat
  // Datos del negocio en ticket
  show_address:        boolean
  show_phone:          boolean
  show_customer_data:  boolean
  show_rif:            boolean
  show_cashier_name:   boolean
  show_bcv_rate:       boolean
  show_payment_method: boolean
}

export interface PaymentMethodRecord {
  id:          number
  business_id: number
  name:        string
  type:        string
  /** Moneda en que se recibe: 'VES' (Bs) o 'USD' ($). Fuente única: lib/payment-currency. */
  currency?:   'VES' | 'USD'
  is_active:   boolean
  is_financing?: boolean
  sort_order:  number
}

export interface ProductVariant {
  id:           number
  product_id:   number
  tipo:         'talla' | 'color' | 'personalizado'
  valor:        string
  sku:          string | null
  precio_extra: number
  stock:        number
  color_hex:    string | null
  is_active:    boolean
  sort_order:   number
  created_at:   string
}

export interface IvaConfig {
  iva_enabled: boolean
  iva_pct:     number
}

export interface CatalogConfig {
  catalog_plan: string | null
  catalog_slug: string | null
}

export interface UserRecord {
  id:         number
  name:       string
  email:      string | null
  role:       UserRole
  is_active:  boolean
  created_at: string
}
