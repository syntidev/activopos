import { ADDON_DISPLAY, ADDON_FRASE, MODULE_DISPLAY, PLAN_DISPLAY, WORKING_ADDON_CYCLES } from './plan-limits'

/**
 * Oferta pública de "Cocina en pantalla" (complemento) y de "Salón y mesas": UNA sola fuente para la portada, /planes, el FAQ, el JSON-LD y llms.txt.
 * Solo afirmaciones respaldadas por el código de main (cada línea cita archivo:línea en .doc/lanzamiento/REPORTE.md), en lenguaje llano.
 * Los nombres salen de plan-limits.ts (ADDON_DISPLAY / MODULE_DISPLAY / PLAN_DISPLAY) y los precios de WORKING_PRICES / BILLING_CYCLES.
 * Prohibido prometer lo que quedó fuera (.doc/restaurante/QUE_QUEDO_FUERA.md): impresión térmica por estación, reservas con calendario,
 * ruteo de pedidos de WhatsApp/catálogo a estaciones, cargo por servicio. Nada fiscal.
 */

/** Minutos reales de los umbrales. tests/lanzamiento-kds.spec.ts los compara con el código fuente: si el KDS cambia, el spec falla. */
export const KDS_PEDIDOS_NARANJA_MIN = 45   // KdsLegacy.tsx OVERFLOW_SECS
export const KDS_PEDIDOS_ROJO_MIN    = 90   // KdsLegacy.tsx EMERGENCY_SECS
export const KDS_ESTACION_AMBAR_MIN  = 10   // prisma/schema.prisma PrepStation.warn_min @default
export const KDS_ESTACION_ROJO_MIN   = 20   // prisma/schema.prisma PrepStation.critical_min @default
export const KDS_COLA_MAX            = 20   // EstacionKds.tsx QUEUE_MAX

export const KDS_NOMBRE = ADDON_DISPLAY.kds
export const SALON_NOMBRE = MODULE_DISPLAY.restaurante
export const KDS_FRASE = ADDON_FRASE.kds

/** Complemento para Negocio Activo: la pantalla de cocina de pedidos (/kds sin Salón y mesas). */
export const KDS_ADDON_LINEAS: string[] = [
  'Los pedidos que mandas a cocina aparecen en una pantalla.',
  'Cada pedido pasa de Recibido a En preparación y a Listo con un toque.',
  `Cada pedido lleva su cronómetro: se pone naranja a los ${KDS_PEDIDOS_NARANJA_MIN} minutos y roja a los ${KDS_PEDIDOS_ROJO_MIN}.`,
  'Suena un aviso cuando llega un pedido nuevo.',
]

/** Operación: la cocina por estación (requiere Salón y mesas). */
export const KDS_ESTACION_LINEAS: string[] = [
  'Cada plato llega a la estación que le toca (cocina, barra…) y cada pantalla ve solo lo suyo.',
  `Los pedidos se ponen ámbar y luego rojos cuando se atrasan; tú defines los minutos de cada estación (${KDS_ESTACION_AMBAR_MIN} y ${KDS_ESTACION_ROJO_MIN} de entrada).`,
  'Comida por tiempos (entrada, fondo, postre): el siguiente espera y tú lo mandas a cocina cuando toca.',
  'Si se anula un plato, la cocina lo ve marcado como anulado y lo confirma.',
  `Si se cae el internet, lo que hagas queda guardado (hasta ${KDS_COLA_MAX} acciones) y se envía cuando vuelva.`,
  'En los reportes ves cuánto tarda cada estación en despachar: el tiempo típico y el de los casos lentos.',
]

/** Operación: Salón y mesas. */
export const RESTAURANTE_LINEAS: string[] = [
  'Plano de tu local con áreas y mesas.',
  'Una cuenta por mesa, con extras y notas en cada plato.',
  'Dividir la cuenta por platos o en partes iguales.',
  'Propinas por mesonero.',
  'Reportes de ventas por mesonero y por área, y de cuánto rota cada mesa.',
]

/** Pregunta de FAQ: la cocina en pantalla no exige Operación. */
export const KDS_FAQ_PREGUNTA = `¿Necesito ${PLAN_DISPLAY.operacion} para tener ${KDS_NOMBRE}?`

/** Formato sellado de dinero: $15.00 / Bs. 8.951,73 (Bs. en es-VE, igual que HeroSection). */
export const usd = (n: number): string => '$' + n.toFixed(2)
export const bs  = (n: number, rate: number): string => 'Bs. ' + (n * rate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Complemento mensual (USD): único origen, plan-limits.ts. */
export const KDS_ADDON_MENSUAL_USD = WORKING_ADDON_CYCLES.kds.mensual.totalAmount

export const kdsFaqRespuesta = (): string =>
  `No. Puedes sumar ${KDS_NOMBRE} como complemento de ${usd(KDS_ADDON_MENSUAL_USD)} al mes a ${PLAN_DISPLAY.negocio_activo}. ${PLAN_DISPLAY.operacion} ya la incluye y además suma ${SALON_NOMBRE} y la cocina por estación.`
