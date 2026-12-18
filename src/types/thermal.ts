// Contrato de datos de la impresión térmica (QZ Tray + ESC/POS).

export type ThermalPaper = '58mm' | '80mm'
/** 'ascii' = sin acentos (á→a, ñ→n): sale legible en CUALQUIER térmica. Las baratas ignoran ESC t 19 y la é sale en blanco. */
export type ThermalCodepage = 'ascii' | 'cp858' | 'cp850'

// Ajustes del NEGOCIO (business.settings.print). El ancho NO vive acá: sale de ticket_format.
export interface PrintSettings {
  header:          string
  auto_print:      boolean
  open_drawer:     boolean
  codepage:        ThermalCodepage
  show_logo:       boolean
  show_catalog_qr: boolean
  /** Modo Caja: al marchar sale también la cuenta para el cliente (dos papeles seguidos). */
  cuenta_con_comanda: boolean
  /** Ticket simple: sin el desglose de productos, solo los totales en $ y Bs (Carlos, 2026-12-16). */
  ticket_simple:   boolean
  /** Imprime el Instagram del negocio (Configuración › Empresa) al pie. */
  show_instagram:  boolean
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  header: '', auto_print: true, open_drawer: false, codepage: 'ascii', show_logo: false, show_catalog_qr: false, cuenta_con_comanda: false, ticket_simple: false, show_instagram: true,
}

// Config POR EQUIPO (localStorage): la impresora está físicamente en una
// máquina, no en el negocio. Guardarla en la DB haría que el terminal B
// intentara imprimir en la impresora del terminal A.
export interface ThermalSettings {
  enabled: boolean
  printer: string | null
  paper:   ThermalPaper
}

// Flags de qué se imprime -- los mismos ticket_show_* del negocio que ya usa
// la ruta HTML /api/sales/[id]/ticket, con el nombre corto del panel.
export interface ThermalTicketFlags {
  show_description:    boolean
  show_bs:             boolean
  show_foreign:        boolean
  foreign_format:      'usd' | 'ref'
  show_address:        boolean
  show_phone:          boolean
  show_customer_data:  boolean
  show_rif:            boolean
  show_cashier_name:   boolean
  show_bcv_rate:       boolean
  show_payment_method: boolean
}

export interface ThermalTicketItem {
  name:               string
  variant_label:      string | null
  description:        string | null
  quantity:           number
  /** Unidad de lo que se mide ("kg", "m", "l"); null o ausente = por unidad. */
  unit_label?:        string | null
  price_per_unit_usd: number
  subtotal_usd:       number
  subtotal_bs:        number
  discount_usd:       number
  /** Puente Kredix: «Serial registrado en Kredix» / «Serial pendiente en Kredix» en la línea con serial. Ausente = no aplica. */
  kredix_serial?:     string | null
}

export interface ThermalTicketData {
  business: {
    name:    string
    rif:     string | null
    address: string | null
    phone:   string | null
    footer:  string | null
    logo_url:     string | null
    catalog_slug: string | null
    /** Sitio del negocio para imprimir (lib/marca-ticket): su dominio propio o activopos.com/c/<slug>. null = no se imprime. */
    site?:        string | null
    /** Instagram del negocio ya normalizado ("@usuario"); null = no tiene o el ajuste está apagado. */
    instagram?:   string | null
    /** true si `site` es dominio propio del negocio (el QR apunta a https://<site>). */
    site_custom?: boolean
    paper:        ThermalPaper | null
  }
  print: PrintSettings
  flags: ThermalTicketFlags
  sale: {
    ticket_number: string
    sold_at:       string | null
    cashier_name:  string
    client_name:   string | null
    client_phone:  string | null
    total_usd:     number
    total_bs:      number
    rate:          number
    /** Descuento por pago en divisa (línea aparte antes del total). null/ausente = no hubo. */
    descuento_divisa?: { usd: number; pct: number } | null
    items:         ThermalTicketItem[]
    /** `kredix`: método «Crédito Kredix» → se imprime «Financiado por Kredix» bajo el pago (igual que el ticket HTML). */
    payments:      { method: string; amount_usd: number; kredix?: boolean }[]
    /**
     * Venta a Crédito Kredix financiada con plan (adenda v1.2): «Financiado por Kredix · N cuotas» y, si Kredix ya respondió, sus
     * cuotas con fecha (YYYY-MM-DD). Ausente/null = sin plan.
     */
    kredix_plan?:  { numero_cuotas: number; cuotas: { numero: number; monto_usd: number; vence: string }[] | null } | null
    /** Restaurante (R4): solo en ventas de una cuenta de mesa. */
    table?:        { label: string; waiter_name: string | null } | null
    /** Propinas de la venta: van APARTE del total (no suman a total_usd). */
    tips?:         { method: string; amount_usd: number; amount_bs: number }[]
    /** Ruta relativa de la opinión del cliente (/opina/<token>) si el negocio imprime el QR; null/ausente = no se imprime. */
    opinion_path?: string | null
  }
}

export type ThermalPrintResult =
  | { state: 'skipped' }
  | { state: 'printed'; printer: string }
  // `sent`: el trabajo pudo haber llegado a la impresora; no hay que ofrecer un segundo camino de impresión.
  | { state: 'error'; message: string; sent: boolean }
