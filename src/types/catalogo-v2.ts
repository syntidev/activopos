/**
 * Catálogo estándar 360 (v2) — tipos compartidos entre el cargador de servidor (v2/cargar.ts) y las piezas cliente.
 * Ley: claude/SISTEMA_Diseno_Generico.md (proyecto). Se activa por negocio con settings.catalogo_v2 (ausente = diseño actual).
 */

/** Qué puede hacer el cliente con el producto desde la lista. */
export type EstadoProductoV2 = 'disponible' | 'agotado' | 'consultar' | 'descontinuado'

export interface ProductoV2 {
  id:             number
  nombre:         string
  /** Primera foto (o null: ícono neutro, nunca una letra gigante). */
  foto:           string | null
  categoria:      string | null
  /** Precio por unidad, o por kg si `porPeso`. 0 = sin precio publicado (se consulta). */
  precioUsd:      number
  /** sale_mode='weight': cantidad decimal en kg y precio "/kg". */
  porPeso:        boolean
  estado:         EstadoProductoV2
  /** Con tallas/colores el "+" lleva a la ficha para elegir. */
  conVariantes:   boolean
  /** Tope de cantidad (existencia o el tope fijo cuando el negocio oculta existencias). null = sin tope (servicios). */
  tope:           number | null
  /** Quedan pocas (aviso discreto). */
  pocas:          boolean
}

export interface SeccionV2 {
  /** Ancla estable para el scroll-spy y la URL (#cat-…). */
  id:        string
  nombre:    string
  productos: ProductoV2[]
}

/** Estado abierto/cerrado SOLO si el negocio configuró su horario por día. Sin horario → null (no se muestra nada). */
export interface EstadoAbiertoV2 {
  abierto: boolean
  texto:   string
}

export interface NegocioV2 {
  slug:        string
  nombre:      string
  logo:        string | null
  /** Ciudad, estado. */
  zona:        string | null
  descripcion: string | null
  /** Solo dígitos (WhatsApp). Vacío = sin WhatsApp configurado. */
  telefono:    string
  instagram:   string | null
  /** Texto libre de Configuración (catalog_hours). */
  horarioTexto: string | null
  estado:      EstadoAbiertoV2 | null
  /** Portada PROPIA del negocio, mostrada entera a su proporción real. null = sin portada propia (cabecera simple). */
  portada:     PortadaV2 | null
  metodosPago: string[]
  /** Nombre del método financiadora (is_financing) — viaja como payment_method al elegir Cashea. */
  financiadora: string | null
  /** Delivery configurado (settings.delivery). null = sin delivery: la franja no dice nada de envío. */
  entrega:     { tarifaUsd: number | null; zonas: number } | null
}

export interface PortadaV2 {
  src:    string
  srcSet: string
  /** Medidas reales (px) de la imagen: dan la proporción de la caja (sin recorte y sin salto de diseño). */
  ancho:  number
  alto:   number
  /** Enfoque de Configuración como object-position ("50% 50%" si no hay). */
  foco:   string
}

/** Tasa del día con la que se calcula todo Bs (Bs = USD × tasa). */
export interface TasaV2 {
  valor: number
  /** dd/mm/aaaa en hora de Caracas. */
  fecha: string
}

/** Lo que el cliente ve después de enviar: sobrevive a volver de WhatsApp y a recargar (localStorage, por negocio). */
export interface PedidoRecibidoV2 {
  numero:     string
  totalUsd:   number
  tasa:       number
  articulos:  number
  /** Enlace de WhatsApp del pedido (para reabrirlo si el cliente cerró la conversación). null = negocio sin WhatsApp. */
  whatsapp:   string | null
  /** ISO. Pasadas 24 h el pedido sin pago vence (ver pedido_vence_horas) y la tarjeta se descarta. */
  creado:     string
}

/** Foto de la ficha: original + srcset redimensionado (GET /api/catalog/[slug]/foto/[id]). */
export interface FotoV2 {
  src:    string
  srcSet: string
}

/** Talla/color/opción de la ficha. Las agotadas se muestran tachadas y no se pueden elegir. */
export interface VarianteV2 {
  id:          number
  tipo:        string
  valor:       string
  /** Recargo sobre el precio base (USD). */
  extraUsd:    number
  agotada:     boolean
  /** Tope de cantidad (existencia o tope fijo si el negocio oculta existencias). */
  tope:        number
  /** "S-Azul" en variantes combinadas (talla+color); null en las simples. */
  combinacion: string | null
  grupo:       string | null
  sku:         string | null
}

/** Ficha de producto del catálogo 360: lo de la lista + descripción, galería y variantes. */
export interface FichaProductoV2 extends ProductoV2 {
  descripcion:  string | null
  subcategoria: string | null
  fotos:        FotoV2[]
  variantes:    VarianteV2[]
}
