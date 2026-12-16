import type { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient

/** Una línea vendida que vuelve al inventario (devolución o anulación). */
export interface RestoreLine {
  product_id:      number
  qty:             number
  recipe_snapshot: string | null
}

/** Cuánto stock vuelve a cada producto. */
export interface RestoreTarget {
  product_id: number
  quantity:   number
  /** true = es componente de un combo o fabricable (la venta descontó este producto, no el combo). */
  component:  boolean
}

interface RecipeComponent { component_id: number; quantity: number }

function parseSnapshot(raw: string | null): RecipeComponent[] | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    return parsed
      .filter((c): c is RecipeComponent =>
        typeof c === 'object' && c !== null
        && typeof (c as RecipeComponent).component_id === 'number'
        && typeof (c as RecipeComponent).quantity === 'number')
  } catch {
    return null
  }
}

/**
 * Espejo de lo que descontó la venta, para reponerlo.
 * - Producto simple: vuelve el propio producto.
 * - Combo / fabricable: la venta descontó sus COMPONENTES (sales/route.ts, pay/route.ts), así que vuelven
 *   los componentes, con la receta congelada en la línea (`recipe_snapshot`). Si la línea no la tiene
 *   (ventas viejas), se usa la receta actual, igual que el fallback de pay/route.ts.
 * - Combo sin componentes: la venta no descontó nada, no se repone nada.
 */
export async function stockRestoreTargets(tx: Tx, businessId: number, lines: RestoreLine[]): Promise<RestoreTarget[]> {
  const noSnapshot = Array.from(new Set(lines.filter(l => !l.recipe_snapshot).map(l => l.product_id)))
  const products = noSnapshot.length === 0 ? [] : await tx.product.findMany({
    where:  { id: { in: noSnapshot }, business_id: businessId },
    select: { id: true, product_type: true, components: { select: { component_id: true, quantity: true } } },
  })
  const byId = new Map(products.map(p => [p.id, p]))

  return lines.flatMap((l): RestoreTarget[] => {
    const snapshot = parseSnapshot(l.recipe_snapshot)
    const p = byId.get(l.product_id)
    const recipe = snapshot ?? (p && p.product_type !== 'simple'
      ? p.components.map(c => ({ component_id: c.component_id, quantity: Number(c.quantity) }))
      : null)
    if (recipe === null) return [{ product_id: l.product_id, quantity: l.qty, component: false }]
    return recipe.map(c => ({ product_id: c.component_id, quantity: l.qty * c.quantity, component: true }))
  })
}
