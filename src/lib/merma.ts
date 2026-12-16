import type { Prisma } from '@prisma/client'

/**
 * Merma de lo que cocina ya preparó y luego se anuló (Modo Caja: anular una cuenta marchada; Mesas: cancelar una mesa con
 * platos tachados en estación). Es una SALIDA de inventario, no una venta: no toca ingresos, ventas ni COGS de ventas.
 *
 * Convención del proyecto para merma (la que leen /inventario y Reportes › Inventario, filtro "Ajuste / Merma"):
 * InventoryEntry con quantity = 0 y waste = cantidad, entry_type 'adjustment'. Existencia neta = SUM(quantity) − SUM(waste).
 *   - producto simple sin variante → una fila con waste = cantidad
 *   - con variante → además baja ProductVariant.stock (mismo doble mecanismo que el cobro), sin pasar de 0
 *   - compuesto (receta) → una fila por componente con waste = cantidad × componente (receta actual)
 *   - servicios → nada (no llevan inventario)
 * Bitácora: ActivityLog action 'merma_anulacion' con motivo, origen y las líneas.
 */

export const ACCION_MERMA = 'merma_anulacion'

export interface LineaMerma { product_id: number; variant_id: number | null; quantity: number }

interface MermaArgs {
  businessId: number
  userId:     number
  lineas:     readonly LineaMerma[]
  /** Motivo legible ("Cuenta anulada con platos ya preparados"). */
  motivo:     string
  /** Texto corto para la nota del movimiento ("Cuenta Mesa 4", "Mesa 7 · ORD-00012"). */
  referencia: string
  /** Lo que se anuló, para la bitácora. */
  modelType:  string
  modelId:    number
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000

interface ProductoMerma { id: number; name: string; product_type: string; sale_mode: string; components: Array<{ component_id: number; quantity: number }> }

/**
 * Lo mínimo que la merma usa del cliente de la transacción. Estructural a propósito: sirve igual para la transacción de
 * prisma base (Modo Caja) y para la del cliente tenant (Mesas), cuyos tipos de Prisma no son intercambiables.
 */
export interface MermaTx {
  product:         { findMany(args: { where: { id: { in: number[] }; business_id: number }; select: { id: true; name: true; product_type: true; sale_mode: true; components: { select: { component_id: true; quantity: true } } } }): PromiseLike<ProductoMerma[]> }
  productVariant:  {
    findFirst(args: { where: { id: number; product_id: number }; select: { id: true; stock: true } }): PromiseLike<{ id: number; stock: number } | null>
    update(args: { where: { id: number }; data: { stock: number } }): PromiseLike<unknown>
  }
  inventoryEntry:  { createMany(args: { data: Prisma.InventoryEntryCreateManyInput[] }): PromiseLike<unknown> }
  activityLog:     { create(args: { data: Prisma.ActivityLogUncheckedCreateInput }): PromiseLike<unknown> }
}

/** Registra la merma dentro de la transacción del llamador. Devuelve cuántos movimientos de inventario creó. */
export async function registrarMermaTx(tx: MermaTx, a: MermaArgs): Promise<number> {
  const lineas = a.lineas.filter(l => l.quantity > 0)
  if (lineas.length === 0) return 0
  const productos = await tx.product.findMany({
    where:  { id: { in: Array.from(new Set(lineas.map(l => l.product_id))) }, business_id: a.businessId },
    select: { id: true, name: true, product_type: true, sale_mode: true, components: { select: { component_id: true, quantity: true } } },
  })
  const pMap = new Map(productos.map(p => [p.id, p]))
  const notas = `MERMA · ${a.referencia}`.slice(0, 250)
  const filas: Prisma.InventoryEntryCreateManyInput[] = []
  const detalle: Array<{ product_id: number; variant_id: number | null; nombre: string; cantidad: number }> = []

  for (const l of lineas) {
    const p = pMap.get(l.product_id)
    if (!p || p.sale_mode === 'service') continue // producto ajeno o servicio: sin inventario
    const qty = r3(l.quantity)
    detalle.push({ product_id: p.id, variant_id: l.variant_id, nombre: p.name, cantidad: qty })
    if (p.product_type === 'simple') {
      if (l.variant_id != null) {
        const v = await tx.productVariant.findFirst({ where: { id: l.variant_id, product_id: p.id }, select: { id: true, stock: true } })
        if (v) await tx.productVariant.update({ where: { id: v.id }, data: { stock: Math.max(0, v.stock - Math.ceil(qty)) } })
      }
      filas.push({ business_id: a.businessId, product_id: p.id, quantity: 0, waste: qty, entry_type: 'adjustment', notes: notas, created_by: a.userId })
    } else {
      for (const c of p.components) {
        filas.push({ business_id: a.businessId, product_id: c.component_id, quantity: 0, waste: r3(qty * c.quantity), entry_type: 'adjustment', notes: `${notas} (componente de ${p.name})`.slice(0, 250), created_by: a.userId })
      }
    }
  }
  if (filas.length > 0) await tx.inventoryEntry.createMany({ data: filas })
  if (detalle.length > 0) {
    await tx.activityLog.create({
      data: {
        business_id: a.businessId, user_id: a.userId, action: ACCION_MERMA, model_type: a.modelType, model_id: a.modelId,
        reason: a.motivo.slice(0, 255), new_values: { referencia: a.referencia, lineas: detalle, movimientos: filas.length },
      },
    })
  }
  return filas.length
}
