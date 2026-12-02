import { PLAN_DISPLAY, PLAN_LIMITS, type PlanTier } from './plan-limits'
import { KDS_ADDON_MENSUAL_USD, KDS_NOMBRE, SALON_NOMBRE, usd } from './kds-oferta'

// Fuente única de copy de features para la vitrina pública. Curado desde el
// INVENTARIO_FUNCIONES (17 jul 2026, barrido de código) — sólo funciones reales
// y conectadas, en lenguaje llano. NO incluye: Analytics avanzado, PDF de reportes (DT-11). La cocina y el salón van en kds-oferta.ts.
// Consumido por PricingSection.tsx (home + /planes), SegmentPricing.tsx y la
// comparativa de /planes.

// Gratis — lista corta (card + comparativa). 6 líneas, sólo el qué.
export const GRATIS_FEATURES: string[] = [
  'Caja para vender desde cualquier pantalla',
  'Dólar BCV al día en cada venta',
  'Pago Móvil, Zelle, Efectivo, USDT',
  'Escanea códigos de barras con la cámara del celular',
  'Hasta 40 productos',
  '1 usuario',
]

// Negocio Activo — highlights de conversión para la card (5 líneas). El detalle
// completo NO se repite aquí: vive en la comparativa por categoría (abajo).
export const NEGOCIO_HIGHLIGHTS: string[] = [
  `Todo lo de ${PLAN_DISPLAY.gratis}, sin límites`,
  'Catálogo en línea con pedidos por WhatsApp',
  'Ventas a crédito y cobro con varios métodos',
  'Cuánto ganas y cuánto gastas, siempre a la vista',
  `Hasta ${PLAN_LIMITS.negocio_activo.users} usuarios y productos ilimitados`,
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
      'Varias ventas abiertas a la vez (hasta 5)',
      'Productos con talla y color',
      'Venta por peso (kg)',
      'Cobrar con varios métodos a la vez',
      'Venta a crédito con plazos',
      'Descuentos y cargos protegidos con clave',
      'Cotizaciones que puedes descargar',
      'Devoluciones que regresan el producto al inventario',
    ],
  },
  {
    category: 'catalogo',
    label:    FEATURE_CATEGORY_LABEL.catalogo,
    items: [
      'Catálogo en línea con código QR',
      'Pedidos por WhatsApp',
      'Tablero para seguir tus pedidos',
      'Colores y modo oscuro o claro a tu gusto',
    ],
  },
  {
    category: 'clientes',
    label:    FEATURE_CATEGORY_LABEL.clientes,
    items: [
      'Historial de clientes y lo que te deben',
      'Precio en divisas por cliente',
    ],
  },
  {
    category: 'proveedores',
    label:    FEATURE_CATEGORY_LABEL.proveedores,
    items: [
      'Compras a proveedores que actualizan tu inventario',
      'Lo que le debes a tus proveedores',
    ],
  },
  {
    category: 'finanzas',
    label:    FEATURE_CATEGORY_LABEL.finanzas,
    items: [
      'Cuánto ganas y cuánto gastas',
      'Cuánto necesitas vender para cubrir tus gastos',
      'Gastos por categoría',
      'Exportar a Excel',
    ],
  },
  {
    category: 'equipo',
    label:    FEATURE_CATEGORY_LABEL.equipo,
    items: [
      `Hasta ${PLAN_LIMITS.negocio_activo.users} usuarios`,
      'Cada persona ve solo lo que le toca',
      'Clave de seguridad para acciones delicadas',
    ],
  },
]

// Categorías incluidas en un tier. Sólo Negocio Activo tiene el grid; Gratis
// muestra su lista corta y no la comparativa por categoría.
export function featuresByCategoryForTier(tier: PlanTier): FeatureCategoryGroup[] {
  return tier === 'negocio_activo' ? NEGOCIO_CATEGORIES : []
}

// ── /planes v2 (con PRICES_PUBLISHED): escalera Gratis / Negocio Activo / Operación ──
// El texto del KDS y de Restaurante vive en kds-oferta.ts (solo afirmaciones respaldadas por el código). Nada fiscal.

/** Operación — highlights de la card (todo lo de Entrada más cocina y salón). */
export const OPERACION_HIGHLIGHTS: string[] = [
  `Todo lo de ${PLAN_DISPLAY.negocio_activo}`,
  `${SALON_NOMBRE}: plano de tu local, una cuenta por mesa, dividir la cuenta y propinas`,
  `${KDS_NOMBRE} incluida, con cada plato en la estación que le toca`,
  'Reportes del salón y de la cocina',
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
 * Tabla comparativa agrupada por categoría. Los límites salen de PLAN_LIMITS (cero números escritos aquí) y cada línea de Negocio Activo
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
        // Gratis no admite complementos (solo se contratan sobre un plan de pago); en Negocio Activo la cocina en pantalla es un complemento.
        { label: KDS_NOMBRE, gratis: g.kds, entrada: e.kds ? true : `Complemento ${usd(KDS_ADDON_MENSUAL_USD)}`, operacion: o.kds },
        { label: `${KDS_NOMBRE} por estación: cada plato en la estación que le toca, aviso de atraso y comida por tiempos`, gratis: g.restaurante, entrada: e.restaurante, operacion: o.restaurante },
        { label: `${SALON_NOMBRE}: plano de tu local, una cuenta por mesa, dividir la cuenta y propinas`, gratis: g.restaurante, entrada: e.restaurante, operacion: o.restaurante },
        { label: 'Reportes del salón y de la cocina', gratis: g.restaurante, entrada: e.restaurante, operacion: o.restaurante },
      ],
    },
  ]
}
