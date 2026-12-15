import type { Prisma } from '@prisma/client'

/**
 * Precio manual de un cajero ya autorizado (Lote pulido POS, punto 10).
 * Un cajero solo pone un precio manual con el PIN de un administrador (o con "Permitir a cajeros modificar precios sin PIN").
 * Una vez guardado en SU borrador, esa línea ya está autorizada: guardar de nuevo el borrador o cobrarlo no vuelve a pedir el
 * PIN. "Ya autorizada" se verifica en el servidor, contra las líneas del borrador en la DB: mismo producto, misma variante,
 * price_source 'manual' y el mismo precio. Un precio distinto (o una línea nueva) es otro cambio y vuelve a pedir el PIN.
 */

export const ACCION_PRECIO_MANUAL = 'pos_precio_manual_autorizado'

export interface LineaConOverride {
  product_id:           number
  variant_id?:          number | null
  unit_price_override?: number | null
}

const mismoPrecio = (a: number, b: number): boolean => Math.abs(a - b) < 0.00005

/** ¿Todas las líneas con precio manual ya estaban autorizadas en el borrador `draftId` de este cajero? */
export async function overridesYaAutorizados(
  db: Prisma.TransactionClient,
  ctx: { businessId: number; cashierId: number },
  draftId: number,
  items: readonly LineaConOverride[],
): Promise<boolean> {
  const conOverride = items.filter((i): i is LineaConOverride & { unit_price_override: number } => i.unit_price_override != null)
  if (conOverride.length === 0) return true
  const previas = await db.saleItem.findMany({
    where:  {
      sale_id: draftId,
      sale:    { business_id: ctx.businessId, cashier_id: ctx.cashierId, status: 'draft' },
      price_source: 'manual',
      unit_price_override: { not: null },
    },
    select: { product_id: true, variant_id: true, unit_price_override: true },
  })
  return conOverride.every(i => previas.some(p =>
    p.product_id === i.product_id
    && (p.variant_id ?? null) === (i.variant_id ?? null)
    && mismoPrecio(Number(p.unit_price_override), i.unit_price_override)))
}
