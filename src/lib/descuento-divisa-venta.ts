import { prisma } from './prisma'

/**
 * Descuento por pago en divisa de una venta ya cobrada, leído de su bitácora (ActivityLog action='descuento_divisa'): los
 * comprobantes lo muestran como UNA línea ("Descuento pago en divisa −$X") en vez de repartido en cada producto.
 * Sin cambio de esquema: el monto contable vive en discount_usd de las líneas; aquí solo se sabe cuánto fue por divisa.
 */
export interface DescuentoDivisaVenta {
  pct:    number
  usd:    number
  /** sale_item_id → parte del descuento en esa línea. */
  lineas: Map<number, number>
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export async function readDescuentoDivisaVenta(businessId: number, saleId: number): Promise<DescuentoDivisaVenta | null> {
  const log = await prisma.activityLog.findFirst({
    where:   { business_id: businessId, model_type: 'Sale', model_id: saleId, action: 'descuento_divisa' },
    orderBy: { id: 'desc' },
    select:  { new_values: true },
  })
  const v = log?.new_values
  if (!isRecord(v) || typeof v.descuento_usd !== 'number' || v.descuento_usd <= 0) return null
  const lineas = new Map<number, number>()
  if (Array.isArray(v.lineas)) {
    for (const l of v.lineas) if (isRecord(l) && typeof l.sale_item_id === 'number' && typeof l.usd === 'number') lineas.set(l.sale_item_id, l.usd)
  }
  return { pct: typeof v.pct === 'number' ? v.pct : 0, usd: v.descuento_usd, lineas }
}
