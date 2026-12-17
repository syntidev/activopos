import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { createStockAdjustment } from '@/lib/stock-adjust'
import { findBarcodeConflict } from '@/lib/product-barcodes'
import { z } from 'zod'
import { priceUsd, sortOrder, stockQty } from '@/lib/product-limits'

const patchSchema = z.object({
  // El editor antiguo (ProductModal) manda `tipo`; con .strict() hay que declararlo.
  tipo:          z.enum(['talla', 'color', 'personalizado']).optional(),
  valor:         z.string().min(1).max(50).optional(),
  sku:           z.string().max(50).nullable().optional(),
  barcode:       z.string().trim().max(50).nullable().optional(),
  precio_extra:  priceUsd().optional(),
  stock:         stockQty().int().optional(),
  color_hex:     z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(),
  is_active:     z.boolean().optional(),
  sort_order:    sortOrder().optional(),
  price_usd:     priceUsd().nullable().optional(),
  // Divisa propio de la talla (nulo = usa el Divisa del producto si no tiene Full propio; ver lib/pricing.ts variantBases).
  divisa_price_usd: priceUsd().nullable().optional(),
  cost_usd:      priceUsd().nullable().optional(),
  variant_group: z.string().max(30).nullable().optional(),
}).strict()

type RouteContext = { params: { id: string; variantId: string } }

const parseId = (raw: string) => { const n = parseInt(raw); return isNaN(n) ? null : n }

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const productId = parseId(params.id)
    const variantId = parseId(params.variantId)
    if (!productId || !variantId) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    // Guard de propiedad: business_id inyectado por el tenant layer
    const product = await db.product.findFirst({ where: { id: productId }, select: { id: true } })
    if (!product) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })

    // ProductVariant no tiene business_id — aislado vía product_id del producto ya validado
    const existing = await db.productVariant.findFirst({
      where: { id: variantId, product_id: productId },
    })
    if (!existing) return NextResponse.json({ error: 'Variante no encontrada' }, { status: 404 })

    const body     = patchSchema.parse(await req.json())

    // Barcode: vacío lo borra; uno nuevo no puede ser de otro producto/variante del negocio.
    const barcode = body.barcode?.trim() || null
    if (body.barcode !== undefined && barcode && barcode !== existing.barcode) {
      const conflict = await findBarcodeConflict(session.businessId, barcode, { variantId })
      if (conflict) return NextResponse.json({ error: conflict, field: 'barcode' }, { status: 409 })
    }

    // $transaction en prisma base: update de la variante + InventoryEntry de ajuste
    // atómicos (business_id manual — la extension tenant no propaga al tx).
    // El stock anterior se lee DENTRO de la transacción con la fila bloqueada (FOR UPDATE): dos ajustes a la vez se
    // ordenan y cada delta sale del stock que dejó el anterior (antes se leía afuera y los movimientos se desviaban).
    const variant = await prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ stock: number }>>`SELECT stock FROM product_variants WHERE id = ${variantId} AND product_id = ${productId} FOR UPDATE`
      const oldStock = Number(locked?.stock ?? existing.stock)
      const v = await tx.productVariant.update({
        where: { id: variantId },
        data:  { ...body, ...(body.barcode !== undefined && { barcode }) },
      })
      // Sincroniza net_inventory con el cambio manual de stock de la variante.
      if (body.stock !== undefined) {
        const delta = body.stock - oldStock
        if (delta !== 0) {
          await createStockAdjustment(tx, {
            businessId: session.businessId,
            productId,
            userId:     session.userId,
            quantity:   delta,
            notes:      `Ajuste manual variante ${variantId}`,
          })
        }
      }
      return v
    })

    return NextResponse.json({ ok: true, variant: { ...variant, precio_extra: Number(variant.precio_extra) } })
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
    }
    console.error('Variant patch error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const productId = parseId(params.id)
    const variantId = parseId(params.variantId)
    if (!productId || !variantId) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const product = await db.product.findFirst({ where: { id: productId }, select: { id: true } })
    if (!product) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })

    const existing = await db.productVariant.findFirst({
      where: { id: variantId, product_id: productId },
    })
    if (!existing) return NextResponse.json({ error: 'Variante no encontrada' }, { status: 404 })

    await db.productVariant.update({ where: { id: variantId }, data: { is_active: false } })

    return NextResponse.json({ ok: true })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
