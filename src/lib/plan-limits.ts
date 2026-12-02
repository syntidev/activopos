// Planes: gratis (imán de conversión, permanente, nunca vence), negocio_activo (plan de pago base: $29 publicado; $19 para los clientes
// con settings.legacy_price) y operacion (hasta 10 usuarios + Cocina en pantalla y Salón y mesas incluidos).
// -1 = ilimitado. Los flags booleanos gatean módulos completos.
//
// Planes v2 (.doc/HANDOFF_Planes_Precios_v2_25Nov2026.md): NO se gatea nada que los clientes actuales ya tienen (crédito, cotizaciones,
// catálogo Premium). Los flags nuevos `kds` y `restaurante` son DERECHOS: false en gratis y negocio_activo, true en operacion; `kds`
// además se concede por add-on (businesses.addons). El valor 'negocio_activo' se mantiene en DB para no migrar tenants.
export const PLAN_LIMITS = {
  gratis:         { products: 40, users: 1,  catalog: false, ai: false, suppliers: false, finanzas: false, exports: false, theme: false, landing_sections: false, analytics: false, kds: false, restaurante: false },
  negocio_activo: { products: -1, users: 10, catalog: true,  ai: true,  suppliers: true,  finanzas: true,  exports: true,  theme: true,  landing_sections: true,  analytics: true,  kds: false, restaurante: false },
  operacion:      { products: -1, users: 10, catalog: true,  ai: true,  suppliers: true,  finanzas: true,  exports: true,  theme: true,  landing_sections: true,  analytics: true,  kds: true,  restaurante: true  },
} as const

export type PlanTier = keyof typeof PLAN_LIMITS

/** Valores válidos de businesses.catalog_plan (única fuente para los zod de las rutas admin). */
export const PLAN_TIER_KEYS = ['gratis', 'negocio_activo', 'operacion'] as const satisfies readonly PlanTier[]

/** Niveles que cobran (todo menos gratis). */
export const isPaidPlan = (plan: string | null | undefined): plan is Exclude<PlanTier, 'gratis'> =>
  plan === 'negocio_activo' || plan === 'operacion'

/** Add-ons contratables (businesses.addons, CSV). Futuro: usuarios/sucursales extra serán columnas enteras aparte, no entran aquí. */
export const ADDON_KEYS = ['kds'] as const
export type AddonKey = typeof ADDON_KEYS[number]

/** Add-ons válidos de un CSV (ignora claves desconocidas, sin repetidos, orden estable). Puro: lo usan rutas y scripts. */
export function parseAddons(raw: string | null | undefined): AddonKey[] {
  const set = new Set((raw ?? '').split(',').map(s => s.trim()).filter(Boolean))
  return ADDON_KEYS.filter(k => set.has(k))
}

export const serializeAddons = (keys: readonly AddonKey[]): string => ADDON_KEYS.filter(k => keys.includes(k)).join(',')

/** Módulos/funciones con derecho (entitlement) propio: el flag del nivel O el add-on. */
export const ENTITLEMENT_KEYS = ['kds', 'restaurante'] as const
export type EntitlementKey = typeof ENTITLEMENT_KEYS[number]

// Nombres visibles (modelo aprobado por Carlos, dic 2026): Gratis (Probar) / Negocio Activo (Manejar) / Operación (Coordinar) y el
// complemento "Cocina en pantalla". Solo cambian los textos: las claves de DB, rutas y código ('negocio_activo', 'kds', 'restaurante') no.
export const PLAN_DISPLAY: Record<PlanTier, string> = {
  gratis:         'Gratis',
  negocio_activo: 'Negocio Activo',
  operacion:      'Operación',
}

/** Verbo de cada plan: lo que haces con él. */
export const PLAN_VERB: Record<PlanTier, string> = {
  gratis:         'Probar',
  negocio_activo: 'Manejar',
  operacion:      'Coordinar',
}

/** Frase humana de cada plan: el beneficio primero (la lista de lo que incluye va después). Solo lo que existe hoy. */
export const PLAN_FRASE: Record<PlanTier, string> = {
  gratis:         'Empieza a vender hoy, sin tarjeta y sin que se venza.',
  negocio_activo: 'Maneja todo tu negocio: ventas, inventario, clientes y cuentas en un solo lugar.',
  operacion:      'Coordina tu salón y tu cocina: mesas, cuentas y pedidos conectados.',
}

export const ADDON_DISPLAY: Record<AddonKey, string> = {
  kds: 'Cocina en pantalla',
}

/** Nombre visible de los módulos con derecho propio ('kds' = el complemento; 'restaurante' = el módulo de salón). */
export const MODULE_DISPLAY: Record<EntitlementKey, string> = {
  kds:         ADDON_DISPLAY.kds,
  restaurante: 'Salón y mesas',
}

/** Frase humana del complemento. */
export const ADDON_FRASE: Record<AddonKey, string> = {
  kds: 'Que cada pedido llegue a la cocina en una pantalla.',
}

// Escalera PÚBLICA de upgrade (/api/plan/check → upgrade_to). 'operacion' NO está aquí a propósito: no se publica ni se ofrece todavía.
const PLAN_ORDER: PlanTier[] = ['gratis', 'negocio_activo']

export function nextPlanTier(plan: PlanTier): PlanTier | undefined {
  return PLAN_ORDER[PLAN_ORDER.indexOf(plan) + 1]
}

export type BillingCycleKey = 'mensual' | 'trimestral' | 'semestral' | 'anual'

export interface BillingCycleAmounts {
  totalAmount:       number
  monthlyEquivalent: number
  savingsAmount:     number
  // % de ahorro de marketing (redondo, sellado) — NO se computa desde el total.
  savingsPct:        number
}

const round2 = (n: number) => Math.round(n * 100) / 100

// Un ciclo a partir de su total FIJO (ya incluye el descuento). `monthly` es el precio mensual lleno del nivel/add-on: base del ahorro.
function cycle(totalAmount: number, months: number, savingsPct: number, monthly: number): BillingCycleAmounts {
  return {
    totalAmount,
    monthlyEquivalent: round2(totalAmount / months),
    savingsAmount:     round2(monthly * months - totalAmount),
    savingsPct,
  }
}

// ── Precios PUBLICADOS (vitrina) ──────────────────────────────────────────────
// Totales fijos del plan de $19 (rediseño 2026-07-17): 10/20/30% de marketing. NO se derivan de 19 × N.
const PUBLISHED_MONTHLY = { negocio_activo: 19 } as const
const PUBLISHED_NEGOCIO_ACTIVO: Record<BillingCycleKey, BillingCycleAmounts> = {
  mensual:    cycle(19,  1,  0,  PUBLISHED_MONTHLY.negocio_activo),
  trimestral: cycle(50,  3,  10, PUBLISHED_MONTHLY.negocio_activo),
  semestral:  cycle(90,  6,  20, PUBLISHED_MONTHLY.negocio_activo),
  anual:      cycle(156, 12, 30, PUBLISHED_MONTHLY.negocio_activo),
}

// ── Precios de TRABAJO v2 (NO publicados): ÚNICO lugar editable ───────────────
export const WORKING_PRICES = {
  negocio_activo: 29,   // Negocio Activo
  operacion:      39,
  addons:         { kds: 8 } satisfies Record<AddonKey, number>,
} as const

/** Instalación y configuración inicial: precio "desde" (USD) que muestra /planes v2. Único lugar editable. */
export const INSTALACION_DESDE_USD = 150

/** Precios publicados (autorizado por Carlos, dic 2026): BILLING_CYCLES (vitrina, /planes, llms) lee los precios v2. Los clientes con settings.legacy_price conservan LEGACY_BILLING_CYCLES. */
export const PRICES_PUBLISHED = true

// Escalera de ciclos v2: 0% / ≈5% / ≈10% / 2 meses gratis (anual = 10 meses). Totales redondeados HACIA ABAJO a entero (vitrina).
function workingCycles(monthly: number): Record<BillingCycleKey, BillingCycleAmounts> {
  return {
    mensual:    cycle(monthly,                          1,  0,  monthly),
    trimestral: cycle(Math.floor(monthly * 3 * 0.95),   3,  5,  monthly),
    semestral:  cycle(Math.floor(monthly * 6 * 0.9),    6,  10, monthly),
    anual:      cycle(monthly * 10,                     12, 17, monthly),
  }
}

/** Ciclos con los precios de trabajo v2 (para pruebas, el panel admin y la futura vitrina). */
export const WORKING_BILLING_CYCLES: Record<Exclude<PlanTier, 'gratis'>, Record<BillingCycleKey, BillingCycleAmounts>> = {
  negocio_activo: workingCycles(WORKING_PRICES.negocio_activo),
  operacion:      workingCycles(WORKING_PRICES.operacion),
}
export const WORKING_ADDON_CYCLES: Record<AddonKey, Record<BillingCycleKey, BillingCycleAmounts>> = {
  kds: workingCycles(WORKING_PRICES.addons.kds),
}

// Lo que lee la vitrina. Con PRICES_PUBLISHED=false negocio_activo sigue en $19; con true sale a los precios v2. Gratis no vence ni cobra.
export const BILLING_CYCLES: Record<Exclude<PlanTier, 'gratis'>, Record<BillingCycleKey, BillingCycleAmounts>> = {
  negocio_activo: PRICES_PUBLISHED ? WORKING_BILLING_CYCLES.negocio_activo : PUBLISHED_NEGOCIO_ACTIVO,
  operacion:      WORKING_BILLING_CYCLES.operacion,
}

/** Tabla vieja ($19/$50/$90/$156) de los clientes actuales de Negocio Activo. Solo el panel del cliente y el admin la leen; la web pública, nunca. */
export const LEGACY_BILLING_CYCLES: Record<BillingCycleKey, BillingCycleAmounts> = PUBLISHED_NEGOCIO_ACTIVO

/** Marca de precio heredado: businesses.settings (JSON, sin migración) con legacy_price === true. */
export function isLegacyPrice(settings: unknown): boolean {
  return typeof settings === 'object' && settings !== null && (settings as Record<string, unknown>).legacy_price === true
}

/** Ciclos que ve un cliente en su panel o el admin al aprobar su factura: tabla vieja si es Negocio Activo heredado, si no los vigentes. */
export function cyclesFor(plan: Exclude<PlanTier, 'gratis'>, legacy: boolean): Record<BillingCycleKey, BillingCycleAmounts> {
  return legacy && plan === 'negocio_activo' ? LEGACY_BILLING_CYCLES : BILLING_CYCLES[plan]
}
