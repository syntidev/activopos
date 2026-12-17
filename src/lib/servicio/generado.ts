import { prisma } from '@/lib/prisma'
import { REALIZED_SALE_STATUSES } from '@/lib/sales-returns'
import type { MoneyTotals } from '@/lib/sales-returns'

/**
 * Lo COBRADO de verdad por las sugerencias agregadas (venta sugerida, F2). Fuente única para Reportes › Venta sugerida,
 * "Mi turno" y el panel de desempeño del servicio (F4).
 *
 * Para cada cuenta se busca la venta realizada (paid / partial_return) que nació de ella (sales.atencion_draft_id) y, por
 * producto, 1 unidad (lo que agrega el toque) a su precio de línea, prorrateado por el descuento/cargo del ticket como en
 * Métricas. No cuenta si la línea se devolvió entera. Una cuenta anulada o sin cobrar no genera nada.
 * Clave del mapa: `${cuenta_id}:${producto_id}`. Una sola consulta (ventas + líneas + devoluciones aprobadas), sin N+1.
 */
export async function cobradoDeSugerencias(businessId: number, cuentaIds: readonly number[]): Promise<Map<string, MoneyTotals>> {
  const cobrado = new Map<string, MoneyTotals>()
  const ids = Array.from(new Set(cuentaIds))
  if (ids.length === 0) return cobrado
  const ventas = await prisma.sale.findMany({
    where:  { business_id: businessId, status: { in: [...REALIZED_SALE_STATUSES] }, atencion_draft_id: { in: ids } },
    select: {
      atencion_draft_id: true, total_usd: true, total_bs: true,
      items: {
        select: {
          product_id: true, quantity: true, subtotal_usd: true, subtotal_bs: true,
          return_items: { where: { return: { status: 'approved' } }, select: { qty: true } },
        },
      },
    },
  })
  for (const v of ventas) {
    const su = v.items.reduce((a, i) => a + Number(i.subtotal_usd), 0)
    const sb = v.items.reduce((a, i) => a + Number(i.subtotal_bs), 0)
    const fu = su > 0 ? Number(v.total_usd) / su : 1
    const fb = sb > 0 ? Number(v.total_bs) / sb : 1
    for (const i of v.items) {
      const clave = `${v.atencion_draft_id}:${i.product_id}`
      const qty = Number(i.quantity)
      const devuelto = i.return_items.reduce((a, r) => a + Number(r.qty), 0)
      if (cobrado.has(clave) || qty <= 0 || qty - devuelto < 1) continue
      cobrado.set(clave, { usd: (Number(i.subtotal_usd) / qty) * fu, bs: (Number(i.subtotal_bs) / qty) * fb })
    }
  }
  return cobrado
}
