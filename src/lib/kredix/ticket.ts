import { prisma } from '@/lib/prisma'
import type { KredixCuota } from '@/types/kredix'
import { cuotasDeRespuesta, planDelPayload } from './plan'

/**
 * Recibo: texto de serial por línea de la venta enviada a Kredix (sale_item.id → texto). ActivoPOS NO guarda seriales: se lee el
 * payload del envío solo para saber si la unidad viajó con serial. Vacío si la venta no fue a Kredix.
 */
export async function serialesDelTicket(businessId: number, saleId: number): Promise<Map<number, string>> {
  const envio = await prisma.kredixEnvio.findFirst({ where: { business_id: businessId, sale_id: saleId, tipo: 'venta' }, select: { payload: true } })
  const out = new Map<number, string>()
  const p = envio?.payload
  const productos = typeof p === 'object' && p !== null && !Array.isArray(p) && Array.isArray((p as Record<string, unknown>).productos)
    ? (p as { productos: unknown[] }).productos : []
  for (const raw of productos) {
    if (typeof raw !== 'object' || raw === null) continue
    const l = raw as { linea_ap?: unknown; lleva_serial?: unknown; seriales?: unknown; cantidad?: unknown }
    if (l.lleva_serial !== true || typeof l.linea_ap !== 'number') continue
    const n = Array.isArray(l.seriales) ? l.seriales.filter(x => typeof x === 'string' && x.trim() !== '').length : 0 // '' = pendiente
    out.set(l.linea_ap, n > 0 && n >= Math.floor(Number(l.cantidad) || 0) ? 'Serial registrado en Kredix' : 'Serial pendiente en Kredix')
  }
  return out
}

/**
 * Recibo de una venta financiada con plan (adenda v1.2): cuántas cuotas se pidieron y, si Kredix ya respondió, sus cuotas con fecha
 * (`respuesta.plan.cuotas`). null = la venta no fue a Kredix con plan (crédito simple o contado).
 */
export async function planDelTicket(businessId: number, saleId: number): Promise<{ numero_cuotas: number; cuotas: KredixCuota[] | null } | null> {
  const envio = await prisma.kredixEnvio.findFirst({ where: { business_id: businessId, sale_id: saleId, tipo: 'venta' }, select: { payload: true, respuesta: true } })
  const plan = envio ? planDelPayload(envio.payload) : null
  return plan && envio ? { numero_cuotas: plan.numero_cuotas, cuotas: cuotasDeRespuesta(envio.respuesta) } : null
}
