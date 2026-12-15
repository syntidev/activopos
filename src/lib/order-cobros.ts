import type { Prisma } from '@prisma/client'
import { REALIZED_SALE_STATUSES } from '@/lib/sales-returns'

/**
 * Cobros de un PEDIDO: la venta original (orders.sale_id) más las ventas ADICIONALES pagadas aparte después
 * (sales.extra_of_order_id, "Agregar y cobrar aparte"). Solo lectura: los reportes, la caja y las finanzas ya cuentan cada venta
 * por sí misma (lib/sales-returns.ts); el pedido no suma nada propio. Este resumen es lo que se muestra en el detalle del pedido.
 */

const COBRO_SELECT = { id: true, ticket_number: true, status: true, total_usd: true, total_bs: true, extra_of_order_id: true, items: { select: { order_item_id: true } } } satisfies Prisma.SaleSelect

export interface CobroPedido {
  sale_id:       number
  ticket_number: string
  tipo:          'venta' | 'adicional'
  status:        string
  total_usd:     number
  total_bs:      number
}

export interface ResumenCobros {
  cobros:              CobroPedido[]
  /** Suma de los tickets realizados (paid / partial_return). Una venta a crédito no es cobrado: se lista, no suma. */
  total_cobrado_usd:   number
  total_cobrado_bs:    number
  /** línea del pedido → ticket de la venta adicional que la cobró (las líneas de la venta original no aparecen). */
  adicional_por_linea: Record<number, string>
}

type CobroRow = { id: number; ticket_number: string; status: string; total_usd: unknown; total_bs: unknown }
type CobroConLineas = CobroRow & { extra_of_order_id: number | null; items: { order_item_id: number | null }[] }

const r2 = (x: number): number => Math.round(x * 100) / 100
// Cobrado = venta realizada (misma lista que derivePago y los reportes). 'returned' (devolución total) y 'credit' no suman.
const COBRADA: readonly string[] = REALIZED_SALE_STATUSES

/** Lee las ventas del pedido (original + adicionales) del negocio y arma el resumen. Sirve con el cliente base o un tx. */
export async function cobrosDelPedido(
  db: Pick<Prisma.TransactionClient, 'sale'>, businessId: number, order: { id: number; sale_id: number | null },
): Promise<ResumenCobros> {
  const sales = await db.sale.findMany({
    where:   { business_id: businessId, OR: [{ extra_of_order_id: order.id }, ...(order.sale_id !== null ? [{ id: order.sale_id }] : [])] },
    orderBy: { id: 'asc' },
    select:  COBRO_SELECT,
  })
  return resumenCobros(sales.find((s) => s.id === order.sale_id) ?? null, sales.filter((s) => s.extra_of_order_id === order.id))
}

export function resumenCobros(original: CobroRow | null, extras: CobroConLineas[]): ResumenCobros {
  const fila = (s: CobroRow, tipo: CobroPedido['tipo']): CobroPedido => ({
    sale_id: s.id, ticket_number: s.ticket_number, tipo, status: s.status, total_usd: r2(Number(s.total_usd)), total_bs: r2(Number(s.total_bs)),
  })
  const cobros = [...(original ? [fila(original, 'venta')] : []), ...extras.map((s) => fila(s, 'adicional'))]
  const vivas = cobros.filter((c) => COBRADA.includes(c.status))
  const adicional_por_linea: Record<number, string> = {}
  for (const s of extras) for (const l of s.items) if (l.order_item_id !== null) adicional_por_linea[l.order_item_id] = s.ticket_number
  return {
    cobros,
    total_cobrado_usd: r2(vivas.reduce((a, c) => a + c.total_usd, 0)),
    total_cobrado_bs:  r2(vivas.reduce((a, c) => a + c.total_bs, 0)),
    adicional_por_linea,
  }
}
