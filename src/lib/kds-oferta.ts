import { WORKING_ADDON_CYCLES } from './plan-limits'

/**
 * Oferta pública de "Cocina en pantalla (KDS)" y del módulo Restaurante: UNA sola fuente para la portada, /planes, el FAQ, el JSON-LD y llms.txt.
 * Solo afirmaciones respaldadas por el código de main (cada línea cita archivo:línea en .doc/lanzamiento/REPORTE.md). Los precios NO viven aquí:
 * salen de plan-limits.ts (WORKING_PRICES / BILLING_CYCLES). Prohibido prometer lo que quedó fuera (.doc/restaurante/QUE_QUEDO_FUERA.md):
 * impresión térmica por estación, reservas con calendario, ruteo de pedidos de WhatsApp/catálogo a estaciones, cargo por servicio.
 */

/** Minutos reales de los umbrales. tests/lanzamiento-kds.spec.ts los compara con el código fuente: si el KDS cambia, el spec falla. */
export const KDS_PEDIDOS_NARANJA_MIN = 45   // KdsLegacy.tsx OVERFLOW_SECS
export const KDS_PEDIDOS_ROJO_MIN    = 90   // KdsLegacy.tsx EMERGENCY_SECS
export const KDS_ESTACION_AMBAR_MIN  = 10   // prisma/schema.prisma PrepStation.warn_min @default
export const KDS_ESTACION_ROJO_MIN   = 20   // prisma/schema.prisma PrepStation.critical_min @default
export const KDS_COLA_MAX            = 20   // EstacionKds.tsx QUEUE_MAX

export const KDS_NOMBRE = 'Cocina en pantalla (KDS)'

/** Add-on sobre Entrada: el KDS de pedidos (/kds sin el módulo Restaurante). */
export const KDS_ADDON_LINEAS: string[] = [
  'Los pedidos enviados a cocina aparecen en una pantalla de cocina.',
  'Cada pedido pasa de Recibido a En preparación y a Listo con un toque.',
  `Cada pedido lleva su cronómetro: se pone naranja a los ${KDS_PEDIDOS_NARANJA_MIN} minutos y roja a los ${KDS_PEDIDOS_ROJO_MIN}.`,
  'Suena un aviso cuando llega un pedido nuevo.',
]

/** Operación: KDS por estación (requiere el módulo Restaurante). */
export const KDS_ESTACION_LINEAS: string[] = [
  'Comandas por estación: cada producto llega a su estación (Cocina, Barra…) y cada pantalla ve solo lo suyo.',
  `Color por urgencia: ámbar y rojo según los minutos que fijes en cada estación (${KDS_ESTACION_AMBAR_MIN} y ${KDS_ESTACION_ROJO_MIN} de entrada).`,
  'Cursos: lo que va después espera y se lanza con "Disparar curso".',
  'Si se anula un plato, la cocina lo ve marcado como anulado y lo confirma con "Visto".',
  `Si se cae la conexión, las acciones quedan en cola (hasta ${KDS_COLA_MAX}) y se envían al volver.`,
  'Tiempos de espera, preparación y total por estación (p50 y p90) en los reportes.',
]

/** Operación: módulo Restaurante. */
export const RESTAURANTE_LINEAS: string[] = [
  'Plano del salón con áreas y mesas.',
  'Cuenta por mesa, con modificadores y notas.',
  'Dividir la cuenta por ítems o en partes iguales.',
  'Propinas por mesonero.',
  'Reportes: ventas por mesonero y por área, y rotación de mesas.',
]

/** Pregunta de FAQ: el KDS no exige Operación. */
export const KDS_FAQ_PREGUNTA = '¿Necesito Operación para el KDS?'

/** Formato sellado de dinero: $15.00 / Bs. 8,951.73. */
export const usd = (n: number): string => '$' + n.toFixed(2)
export const bs  = (n: number, rate: number): string => 'Bs. ' + (n * rate).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Add-on mensual (USD): único origen, plan-limits.ts. */
export const KDS_ADDON_MENSUAL_USD = WORKING_ADDON_CYCLES.kds.mensual.totalAmount

export const kdsFaqRespuesta = (): string =>
  `No. Puedes sumar ${KDS_NOMBRE} como add-on de ${usd(KDS_ADDON_MENSUAL_USD)} al mes sobre Entrada. Operación ya lo incluye y además suma el KDS por estación y el módulo Restaurante.`

/** Texto plano de la oferta para llms.txt: precios que le pasen, nada de cifras a mano. */
export function kdsOfertaTexto(operacionMensualUsd: number): string {
  return [
    `${KDS_NOMBRE} como add-on de ${usd(KDS_ADDON_MENSUAL_USD)} al mes sobre Entrada: ${KDS_ADDON_LINEAS.join(' ')}`,
    `Operación (${usd(operacionMensualUsd)} al mes) incluye el KDS y el módulo Restaurante. KDS por estación: ${KDS_ESTACION_LINEAS.join(' ')} Restaurante: ${RESTAURANTE_LINEAS.join(' ')}`,
  ].join('\n')
}
