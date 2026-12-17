import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { findBarcodeConflict } from '@/lib/product-barcodes'
import { z } from 'zod'
import { canSeeCosts } from '@/lib/redact'
import { priceUsd, sortOrder, stockQty } from '@/lib/product-limits'

const variantSchema = z.object({
  tipo:          z.enum(['talla', 'color', 'personalizado']),
  valor:         z.string().min(1).max(50),
  sku:           z.string().max(50).nullable().optional(),
  barcode:       z.string().trim().max(50).nullable().optional(),
  precio_extra:  priceUsd().default(0),
  stock:         stockQty().int().default(0),
  color_hex:     z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(),
  sort_order:    sortOrder().default(0),
  price_usd:     priceUsd().nullable().optional(),
  // Divisa propio de la talla (nulo = usa el Divisa del producto si no tiene Full propio; ver lib/pricing.ts variantBases).
  divisa_price_usd: priceUsd().nullable().optional(),
  cost_usd:      priceUsd().nullable().optional(),
  variant_group: z.string().max(30).nullable().optional(),
}).strict()

type RouteContext = { params: { id: string } }

const parseId = (raw: string) => { const n = parseInt(raw); return isNaN(n) ? null : n }

export async function GET(_req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    const id = parseId(params.id)
    if (!id) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const product = await db.product.findFirst({
      where:  { id }, // business_id inyectado por el tenant layer
      select: { id: true },
    })
    if (!product) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })

    // ProductVariant no tiene business_id — aislado por el chequeo de propiedad del producto
    const variants = await db.productVariant.findMany({
      // Solo activas: DELETE desactiva (is_active=false) y el editor y el POS no deben mostrar una talla dada de baja.
      where:   { product_id: id, is_active: true },
      orderBy: [{ sort_order: 'asc' }, { valor: 'asc' }],
    })

    return NextResponse.json({
      ok:       true,
      // Solo admin ve el costo de la talla (canSeeCosts): ni el cajero ni el mesero lo reciben.
      variants: variants.map(v => ({ ...v, precio_extra: Number(v.precio_extra), ...(!canSeeCosts(session.role) ? { cost_usd: null } : {}) })),
    })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = parseId(params.id)
    if (!id) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const product = await db.product.findFirst({
      where:  { id }, // business_id inyectado por el tenant layer
      select: { id: true },
    })
    if (!product) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })

    const body = variantSchema.parse(await req.json())

    // Un barcode lo usa UN producto o UNA variante del negocio (sin eso el POS no sabría cuál abrir).
    const barcode = body.barcode?.trim() || null
    if (barcode) {
      const conflict = await findBarcodeConflict(session.businessId, barcode)
      if (conflict) return NextResponse.json({ error: conflict, field: 'barcode' }, { status: 409 })
    }

    // ProductVariant no tiene business_id — se aísla por product_id ya validado.
    // $transaction en prisma base: crea la variante y su InventoryEntry inicial
    // atómicamente (business_id manual — la extension tenant no propaga al tx).
    const variant = await prisma.$transaction(async (tx) => {
      const v = await tx.productVariant.create({
        data: {
          product_id:   id,
          tipo:         body.tipo,
          valor:        body.valor,
          sku:          body.sku          ?? null,
          barcode,
          precio_extra: body.precio_extra,
          stock:        body.stock,
          color_hex:    body.color_hex    ?? null,
          sort_order:   body.sort_order,
          price_usd:    body.price_usd    ?? null,
          divisa_price_usd: body.divisa_price_usd ?? null,
          cost_usd:     body.cost_usd     ?? null,
          variant_group: body.variant_group ?? null,
        },
      })
      // Sincroniza net_inventory con el stock inicial de la variante.
      if (v.stock > 0) {
        await tx.inventoryEntry.create({
          data: {
            business_id: session.businessId,
            product_id:  id,
            quantity:    v.stock,
            waste:       0,
            entry_type:  'adjustment',
            notes:       `Stock inicial variante ${v.valor}`,
            created_by:  session.userId,
          },
        })
      }
      return v
    })

    return NextResponse.json(
      { ok: true, variant: { ...variant, precio_extra: Number(variant.precio_extra) } },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
    }
    console.error('Variant create error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
