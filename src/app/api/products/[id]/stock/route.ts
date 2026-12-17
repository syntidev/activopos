import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { priceUsd, stockDelta } from '@/lib/product-limits'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { createStockAdjustment } from '@/lib/stock-adjust'

type Context = { params: { id: string } }

const stockSchema = z.object({
  type:          z.enum(['adjust', 'entry']),
  quantity:      stockDelta().refine(n => n !== 0, { message: 'quantity no puede ser cero' }),
  cost_per_unit: priceUsd().nullable().optional(),
  supplier:      z.string().max(120).optional(),
  notes:         z.string().max(500).optional(),
})

export async function POST(req: NextRequest, { params }: Context) {
  const productId = Number(params.id)
  if (!Number.isFinite(productId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  let body: z.infer<typeof stockSchema>
  try {
    body = stockSchema.parse(await req.json())
  } catch (err) {
    // 422: fuera de rango (p. ej. quantity 1e20) es un dato inválido, no un fallo del servidor.
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 422 })
    }
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }

  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    // Validación (fuera del $transaction) → tenant layer
    const product = await db.product.findFirst({
      where: { id: productId, active: true }, // business_id inyectado
      select: { id: true },
    })
    if (!product) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })

    const notes = body.notes?.trim() || (body.type === 'entry' ? 'Entrada de inventario' : 'Ajuste manual')

    // $transaction en prisma base: business_id manual adentro
    const entry = await prisma.$transaction(async tx => {
    const newEntry = await createStockAdjustment(tx, {
      businessId:  session.businessId,
      productId,
      userId:      session.userId,
      quantity:    body.quantity,
      notes,
      costPerUnit: body.cost_per_unit,
      supplier:    body.supplier?.trim() || null,
    })

    if (body.cost_per_unit != null && body.cost_per_unit > 0) {
      await tx.product.update({
        where: { id: productId, business_id: session.businessId },
        data:  { cost_per_unit_usd: body.cost_per_unit },
      })
    }

    return newEntry
  })

    return NextResponse.json(
      {
        ok: true,
        entry: {
          ...entry,
          quantity:          Number(entry.quantity),
          waste:             Number(entry.waste),
          cost_per_unit_usd: entry.cost_per_unit_usd ? Number(entry.cost_per_unit_usd) : null,
        },
      },
      { status: 201 }
    )
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
