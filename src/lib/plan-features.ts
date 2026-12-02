import { PLAN_LIMITS, type PlanTier } from './plan-limits'
import { KDS_ADDON_MENSUAL_USD, KDS_NOMBRE, usd } from './kds-oferta'

// Fuente única de copy de features para la vitrina pública. Curado desde el
// INVENTARIO_FUNCIONES (17 jul 2026, barrido de código) — sólo funciones reales
// y conectadas. NO incluye: KDS, Analytics avanzado, PDF de reportes (DT-11).
// Consumido por PricingSection.tsx (home + /planes), SegmentPricing.tsx y la
// comparativa de /planes.

// Gratis — lista corta (card + comparativa). 6 líneas, sólo el qué.
export const GRATIS_FEATURES: string[] = [
  'POS táctil en cualquier pantalla',
  'BCV automático en cada venta',
  'Pago Móvil, Zelle, Efectivo, USDT',
  'Código de barras con la cámara del celular — no necesitas pistola lectora',
  'Hasta 40 productos',
  '1 usuario',
]

// Negocio Activo — highlights de conversión para la card (5 líneas). El detalle
// completo NO se repite aquí: vive en la comparativa por categoría (abajo).
export const NEGOCIO_HIGHLIGHTS: string[] = [
  'Todo lo del Gratis, sin límites',
  'Catálogo digital con checkout WhatsApp',
  'Multi-ticket, pago mixto y venta a crédito',
  'Finanzas completas y punto de equilibrio',
  'Hasta 10 usuarios, productos ilimitados',
]

// Lista de features de una card por tier (label-only, cards compactas y parejas).
export function featuresForTier(tier: PlanTier): string[] {
  return tier === 'gratis' ? GRATIS_FEATURES : NEGOCIO_HIGHLIGHTS
}

// ── Comparativa por categoría (Negocio Activo, grid de 2 columnas) ──
export type FeatureCategory = 'venta' | 'catalogo' | 'clientes' | 'proveedores' | 'finanzas' | 'equipo'

export const FEATURE_CATEGORY_LABEL: Record<FeatureCategory, string> = {
  venta:       'Venta',
  catalogo:    'Catálogo',
  clientes:    'Clientes',
  proveedores: 'Proveedores',
  finanzas:    'Finanzas',
  equipo:      'Equipo',
}

export interface FeatureCategoryGroup {
  category: FeatureCategory
  label:    string
  items:    string[]
}

// El detalle completo de Negocio Activo, agrupado por categoría. Curado desde el
// INVENTARIO_FUNCIONES — cada línea traza a una función real y conectada.
export const NEGOCIO_CATEGORIES: FeatureCategoryGroup[] = [
  {
    category: 'venta',
    label:    FEATURE_CATEGORY_LABEL.venta,
    items: [
      'Multi-ticket (hasta 5 a la vez)',
      'Variantes combinadas (talla + color)',
      'Venta por peso (kg)',
      'Pago mixto (varios métodos)',
      'Venta a crédito con plazos',
      'Descuento y cargo con PIN',
      'Cotizaciones con PDF descargable',
      'Devoluciones con reintegro de stock',
    ],
  },
  {
    category: 'catalogo',
    label:    FEATURE_CATEGORY_LABEL.catalogo,
    items: [
      'Vitrina digital pública con QR',
      'Checkout por WhatsApp',
      'Pedidos en tablero Kanban',
      'Tema visual: 10 colores + modo oscuro/claro',
    ],
  },
  {
    category: 'clientes',
    label:    FEATURE_CATEGORY_LABEL.clientes,
    items: [
      'Historial y cuentas por cobrar',
      'Precio Divisa por cliente',
    ],
  },
  {
    category: 'proveedores',
    label:    FEATURE_CATEGORY_LABEL.proveedores,
    items: [
      'Compras con reversión automática de stock',
      'Cuentas por pagar',
    ],
  },
  {
    category: 'finanzas',
    label:    FEATURE_CATEGORY_LABEL.finanzas,
    items: [
      'Estado de resultados',
      'Punto de equilibrio con proyección',
      'Gastos por categoría',
      'Exportar a Excel',
    ],
  },
  {
    category: 'equipo',
    label:    FEATURE_CATEGORY_LABEL.equipo,
    items: [
      'Hasta 10 usuarios',
      'Roles y permisos diferenciados',
      'PIN de seguridad',
    ],
  },
]

// Categorías incluidas en un tier. Sólo Negocio Activo tiene el grid; Gratis
// muestra su lista corta y no la comparativa por categoría.
export function featuresByCategoryForTier(tier: PlanTier): FeatureCategoryGroup[] {
  return tier === 'negocio_activo' ? NEGOCIO_CATEGORIES : []
}

// ── /planes v2 (solo con PRICES_PUBLISHED): escalera Gratis / Entrada / Operación ──
// El texto del KDS y de Restaurante vive en kds-oferta.ts (solo afirmaciones respaldadas por el código). Nada fiscal.

/** Operación — highlights de la card (todo lo de Entrada más cocina y salón). */
export const OPERACION_HIGHLIGHTS: string[] = [
  'Todo lo de Entrada',
  `${KDS_NOMBRE} por estación incluida`,
  'Restaurante: plano de mesas, cuenta por mesa, dividir cuenta y propinas',
  'Reportes de restaurante: ventas por mesonero, rotación y tiempos de cocina',
]

/** Celda de la tabla comparativa: incluido / no incluido (boolean) o un valor corto ("Hasta 40", "Ilimitados"). */
export type CeldaComparativa = boolean | string

export interface FilaComparativa {
  label:     string
  gratis:    CeldaComparativa
  entrada:   CeldaComparativa
  operacion: CeldaComparativa
}

export interface GrupoComparativa {
  key:   string
  label: string
  rows:  FilaComparativa[]
}

const TIERS_V2 = ['gratis', 'negocio_activo', 'operacion'] as const

const todos = (label: string): FilaComparativa => ({ label, gratis: true, entrada: true, operacion: true })
const desdeEntrada = (label: string): FilaComparativa => ({ label, gratis: false, entrada: true, operacion: true })

/** "Hasta 40" / "Ilimitados" (negativo = sin tope en PLAN_LIMITS). */
const tope = (n: number): string => (n < 0 ? 'Ilimitados' : `Hasta ${n}`)

/**
 * Tabla comparativa agrupada por categoría. Los límites salen de PLAN_LIMITS (cero números escritos aquí) y cada línea de Entrada
 * viene del inventario curado de arriba; Operación solo suma lo que su nivel ya habilita.
 */
export function comparativaPorCategoria(): GrupoComparativa[] {
  const [g, e, o] = TIERS_V2.map(t => PLAN_LIMITS[t])
  const esLimite = (f: string): boolean => /^Hasta \d+ /.test(f) || /^\d+ usuarios?$/.test(f)
  return [
    { key: 'base', label: 'Lo esencial', rows: GRATIS_FEATURES.filter(f => !esLimite(f)).map(todos) },
    {
      key: 'capacidad', label: 'Capacidad', rows: [
        { label: 'Productos', gratis: tope(g.products), entrada: tope(e.products), operacion: tope(o.products) },
        { label: 'Usuarios',  gratis: tope(g.users),    entrada: tope(e.users),    operacion: tope(o.users) },
      ],
    },
    ...NEGOCIO_CATEGORIES.map(c => ({ key: c.category, label: c.label, rows: c.items.filter(f => !esLimite(f)).map(desdeEntrada) }))
      .filter(c => c.rows.length > 0),
    {
      key: 'operacion', label: 'Operación', rows: [
        // Gratis no admite add-ons (solo se contratan sobre un plan de pago); en Entrada el KDS es add-on.
        { label: KDS_NOMBRE, gratis: g.kds, entrada: e.kds ? true : `Add-on ${usd(KDS_ADDON_MENSUAL_USD)}`, operacion: o.kds },
        { label: 'KDS por estación: comandas por estación, color por urgencia y cursos', gratis: g.restaurante, entrada: e.restaurante, operacion: o.restaurante },
        { label: 'Restaurante: plano de mesas, cuenta por mesa, dividir cuenta y propinas', gratis: g.restaurante, entrada: e.restaurante, operacion: o.restaurante },
        { label: 'Reportes de restaurante', gratis: g.restaurante, entrada: e.restaurante, operacion: o.restaurante },
      ],
    },
  ]
}
