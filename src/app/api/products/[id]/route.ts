import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { kredixActivo } from '@/lib/kredix/acceso'
import { getActiveRate } from '@/lib/bcv'
import { revalidateCatalogCache } from '@/lib/catalog'
import { prisma } from '@/lib/prisma'
import { createStockAdjustment, getNetStock } from '@/lib/stock-adjust'
import { z } from 'zod'
import { priceUsd, sortOrder, stockQty, MAX_NOTES } from '@/lib/product-limits'
import { cleanSubcategory } from '@/lib/subcategory'
import { GENEROS } from '@/lib/genero'
import { Prisma } from '@prisma/client'
import { logError } from '@/lib/safe-log'
import { CARTA_ALLERGENS, CARTA_TAGS } from '@/lib/carta/vocab'
import { todayDateValue } from '@/lib/carta/options'
import { storedImages, tenantImagesSchema } from '@/lib/product-images'

const patchSchema = z.object({
  name:               z.string().min(1).max(120).optional(),
  category_id:        z.number().int().nullable().optional(),
  // Marca (tabla brands) del negocio; null la quita. Se valida que sea suya antes de guardar.
  brand_id:           z.number().int().positive().nullable().optional(),
  barcode:            z.string().max(50).nullable().optional(),
  sku:                z.string().max(50).nullable().optional(),
  description:        z.string().max(5000).nullable().optional(),
  sale_mode:          z.enum(['weight', 'unit', 'service', 'length', 'volume', 'package']).optional(),
  product_type:       z.enum(['simple', 'combo', 'fabricable']).optional(),
  unit_type:          z.enum(['unit', 'weight', 'volume', 'length']).optional(),
  unit_label:         z.string().max(20).optional(),
  unit_step:          z.number().positive().optional(),
  base_unit_label:    z.string().max(20).optional(),
  cost_per_unit_usd:  priceUsd().nullable().optional(),
  margin:             z.number().min(0).max(99.99).optional(),
  price_per_unit_usd: priceUsd().nullable().optional(),
  price_per_kg_usd:   priceUsd().nullable().optional(),
  wholesale_price_usd:        priceUsd().nullable().optional(),
  wholesale_price_per_kg_usd: priceUsd().nullable().optional(),
  location:                   z.string().max(120).nullable().optional(),
  notes:                      z.string().max(MAX_NOTES).nullable().optional(),
  min_stock:          stockQty().optional(),
  is_favorite:        z.boolean().optional(),
  is_available:       z.boolean().optional(),
  show_in_catalog:    z.boolean().optional(),
  has_variants:       z.boolean().optional(),
  images:             z.array(z.string()).nullable().optional(),
  badge:              z.enum(['none', 'popular', 'nuevo', 'promo', 'recomendado']).nullable().optional(),
  subcategory:        z.string().max(60).nullable().optional()
    .transform(v => (v == null ? v : cleanSubcategory(v) || null)),
  gender:             z.enum(GENEROS).nullable().optional(),
  is_featured:        z.boolean().optional(),
  // Carta: etiquetas y alérgenos (vocabulario cerrado) y "agotado hoy" (true = hoy, false = quitar).
  carta_tags:         z.array(z.enum(CARTA_TAGS)).max(CARTA_TAGS.length).nullable().optional(),
  allergens:          z.array(z.enum(CARTA_ALLERGENS)).max(CARTA_ALLERGENS.length).nullable().optional(),
  sold_out_today:     z.boolean().optional(),
  is_fixed_price:     z.boolean().optional(),
  cost_unknown:       z.boolean().optional(),
  active:             z.boolean().optional(),
  is_active:          z.boolean().optional(),
  sort_order:             sortOrder().optional(),
  availability:           z.enum(['in_stock', 'low_stock', 'out_of_stock', 'discontinued']).optional(),
  catalog_visibility:     z.enum(['visible', 'hidden', 'on_request']).optional(),
  stock_alert_threshold:  stockQty().int().optional(),
  financing_eligible:     z.boolean().optional(),
  financing_excluded:     z.boolean().optional(),
  // Puente Kredix: «Lleva serial (garantía)» por defecto en el cobro. Solo se guarda con Business.kredix_enabled.
  lleva_serial:           z.boolean().optional(),
  // Existencia objetivo: el servidor calcula delta y lo registra como ajuste (nunca escribe stock directo).
  stock_quantity:         stockQty().optional(),
})

type RouteContext = { params: { id: string } }

const parseId = (raw: string) => {
  const id = parseInt(raw)
  return isNaN(id) ? null : id
}

export async function GET(_req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    // El detalle expone cost_per_unit_usd y profit_usd. Es dato financiero: solo
    // admin/super_admin. El POS del cashier usa /api/products/search (redactado),
    // nunca este detalle. Sin este guard, un cashier lo saca por API directa.
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = parseId(params.id)
    if (!id) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const [product, stockAgg, rate] = await Promise.all([
      db.product.findFirst({
        where: { id }, // business_id inyectado por el tenant layer
        include: { category: true },
      }),
      db.inventoryEntry.aggregate({
        where: { product_id: id }, // business_id inyectado por el tenant layer
        _sum: { quantity: true, waste: true },
      }),
      getActiveRate(session.businessId).then(r => r.rate),
    ])

    if (!product) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

    const qty = Number(stockAgg._sum.quantity ?? 0)
    const waste = Number(stockAgg._sum.waste ?? 0)
    const priceUsd = Number(product.price_per_unit_usd ?? product.price_per_kg_usd ?? 0) || null
    const costUsd = product.cost_per_unit_usd ? Number(product.cost_per_unit_usd) : null

    return NextResponse.json({
      ok: true,
      product: {
        ...product,
        price_per_unit_usd: product.price_per_unit_usd ? Number(product.price_per_unit_usd) : null,
        price_per_kg_usd: product.price_per_kg_usd ? Number(product.price_per_kg_usd) : null,
        wholesale_price_usd: product.wholesale_price_usd != null ? Number(product.wholesale_price_usd) : null,
        wholesale_price_per_kg_usd: product.wholesale_price_per_kg_usd != null ? Number(product.wholesale_price_per_kg_usd) : null,
        cost_per_unit_usd: costUsd,
        min_stock: Number(product.min_stock),
        stock_alert_threshold: product.stock_alert_threshold,
        stock: { quantity: qty, waste, net_qty: qty - waste },
        price_bs: priceUsd ? priceUsd * rate : null,
        profit_usd: priceUsd && costUsd ? priceUsd - costUsd : null,
        is_low_stock: (qty - waste) < Number(product.min_stock),
      },
    })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = parseId(params.id)
    if (!id) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const body = await req.json()
    const { margin, is_active, stock_quantity, sold_out_today, carta_tags, allergens, ...data } = patchSchema.parse(body)
    if (is_active !== undefined) data.active = is_active

    const existing = await db.product.findFirst({
      where: { id }, // business_id inyectado por el tenant layer
    })
    if (!existing) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

    // Fotos: solo rutas subidas a este negocio, máx. 6; las que el producto ya tenía se conservan (lib/product-images).
    const imgs = tenantImagesSchema(session.businessId, storedImages(existing.images)).safeParse(data.images)
    if (!imgs.success) return NextResponse.json({ error: 'Foto inválida', field: 'images', issues: imgs.error.issues }, { status: 422 })

    // Marca: el id llega del body, así que debe pertenecer a este negocio.
    if (data.brand_id) {
      const brand = await db.brand.findFirst({ where: { id: data.brand_id }, select: { id: true } }) // business_id inyectado
      if (!brand) return NextResponse.json({ error: 'Marca no encontrada', field: 'brand_id' }, { status: 422 })
    }

    // Categoría: el id llega del body; sin esto un producto podía enlazar (y leer vía include) la categoría de otro negocio.
    if (data.category_id) {
      const cat = await db.category.findFirst({ where: { id: data.category_id }, select: { id: true } }) // business_id inyectado
      if (!cat) return NextResponse.json({ error: 'Categoría no encontrada', field: 'category_id' }, { status: 422 })
    }

    // service sale_mode always available in_stock
    if (data.sale_mode === 'service') {
      data.availability = 'in_stock'
    }

    // Recalculate price if margin provided and no explicit price override
    const { images, lleva_serial, ...rest } = data
    const patchData: Record<string, unknown> = { ...rest }
    if (lleva_serial !== undefined && (await kredixActivo(session.businessId)).activo) patchData.lleva_serial = lleva_serial
    if (carta_tags !== undefined) patchData.carta_tags = carta_tags === null ? Prisma.DbNull : carta_tags
    if (allergens !== undefined) patchData.allergens = allergens === null ? Prisma.DbNull : allergens
    if (sold_out_today !== undefined) patchData.sold_out_date = sold_out_today ? todayDateValue() : null
    if (margin !== undefined && rest.price_per_unit_usd === undefined) {
      const cost = rest.cost_per_unit_usd ?? Number(existing.cost_per_unit_usd ?? 0)
      patchData.price_per_unit_usd = cost / (1 - margin / 100)
    }
    if (rest.cost_unknown === true) {
      patchData.cost_per_unit_usd = null
    }
    if (images !== undefined) {
      patchData.images = images ? JSON.stringify(images) : null
    }

    const product = await db.product.update({
      where: { id }, // business_id inyectado por el tenant layer
      data: patchData,
      include: { category: true },
    })

    // Con variantes el stock vive en cada variante (PATCH /variants/[variantId]).
    // Lectura y escritura en la MISMA transacción, con la fila del producto bloqueada (FOR UPDATE): dos ajustes a la vez
    // se ordenan y el segundo calcula su delta sobre lo que dejó el primero (antes sumaban deltas de una lectura vieja).
    if (stock_quantity !== undefined && !product.has_variants) {
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM products WHERE id = ${id} AND business_id = ${session.businessId} FOR UPDATE`
        const current = await getNetStock(tx, session.businessId, id)
        const delta   = stock_quantity - current
        if (delta !== 0) {
          await createStockAdjustment(tx, {
            businessId: session.businessId,
            productId:  id,
            userId:     session.userId,
            quantity:   delta,
            notes:      'Ajuste desde edición de producto',
          })
        }
      })
    }

    await revalidateCatalogCache(session.businessId)

    return NextResponse.json({ ok: true, product })
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
    }
    console.error('Product patch error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}

/**
 * Historial del producto = todo lo que borrarlo dejaría sin referencia o rompería. Ninguna de estas tablas
 * tiene business_id: la propiedad del producto ya se validó antes (db.product.findFirst, capa de tenant).
 * El stock inicial / ajustes manuales (inventory_entries 'adjustment') NO cuentan: se van con el producto.
 */
async function productHistory(id: number): Promise<{ total: number; detail: string[] }> {
  const [sales, orders, quotes, returns, purchases, reservas, kits, movements] = await Promise.all([
    prisma.saleItem.count({ where: { product_id: id } }),
    prisma.orderItem.count({ where: { product_id: id } }),
    prisma.quotationItem.count({ where: { product_id: id } }),
    prisma.returnItem.count({ where: { product_id: id } }),
    prisma.purchaseItem.count({ where: { product_id: id } }),
    prisma.reserva.count({ where: { kit_id: id } }),
    prisma.productComponent.count({ where: { OR: [{ parent_id: id }, { component_id: id }] } }),
    prisma.inventoryEntry.count({ where: { product_id: id, entry_type: { not: 'adjustment' } } }),
  ])
  const parts: Array<[number, string]> = [
    [sales, 'ventas'], [orders, 'pedidos'], [quotes, 'cotizaciones'], [returns, 'devoluciones'],
    [purchases, 'compras'], [reservas, 'reservas'], [kits, 'kits'], [movements, 'movimientos de inventario'],
  ]
  return { total: parts.reduce((s, [n]) => s + n, 0), detail: parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`) }
}

const deleteError = (status: number, code: string, message: string) =>
  NextResponse.json({ ok: false, code, error: message, message }, { status })

/**
 * DELETE /api/products/[id]
 *  - sin historial → se borra (con su stock inicial, variantes y vínculos de colección): 200 { action: 'deleted' }
 *  - con historial → NO se borra, se DESACTIVA (active=false: sale del POS y del catálogo): 200 { action: 'deactivated' }
 * Toda respuesta trae `code` y `message` (español, listo para mostrar tal cual); los errores además `error`.
 */
/** Bitácora de borrar/desactivar un producto: quién, cuál. Un fallo al registrar no debe romper la operación ya hecha. */
async function logProductRemoval(
  session: { businessId: number; userId: number },
  action: 'product_deleted' | 'product_deactivated',
  productId: number,
  name: string,
  history: string[],
): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        business_id: session.businessId,
        user_id:     session.userId,
        action,
        model_type:  'Product',
        model_id:    productId,
        old_values:  { name, ...(history.length > 0 ? { history } : {}) },
      },
    })
  } catch (e) {
    logError('Product removal activity log failed', e)
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return deleteError(403, 'FORBIDDEN', 'No tienes permiso para eliminar productos.')

    const id = parseId(params.id)
    if (!id) return deleteError(400, 'INVALID_ID', 'El identificador del producto no es válido.')

    const existing = await db.product.findFirst({ where: { id }, select: { id: true, name: true } }) // business_id inyectado
    if (!existing) return deleteError(404, 'NOT_FOUND', 'No encontramos ese producto. Puede que ya se haya eliminado.')

    const history = await productHistory(id)
    if (history.total > 0) {
      await db.product.update({ where: { id }, data: { active: false } }) // business_id inyectado
      await logProductRemoval(session, 'product_deactivated', id, existing.name, history.detail)
      await revalidateCatalogCache(session.businessId)
      return NextResponse.json({
        ok: true,
        action: 'deactivated',
        code: 'HAS_HISTORY',
        message: `"${existing.name}" ya tiene historial (${history.detail.join(', ')}), por eso no se borró: se desactivó y ya no aparece en el POS ni en el catálogo.`,
        history: history.detail,
      })
    }

    await prisma.$transaction([
      prisma.inventoryEntry.deleteMany({ where: { product_id: id, business_id: session.businessId } }),
      prisma.productVariant.deleteMany({ where: { product_id: id } }),
      prisma.productCollection.deleteMany({ where: { product_id: id } }),
      prisma.product.deleteMany({ where: { id, business_id: session.businessId } }),
    ])
    await logProductRemoval(session, 'product_deleted', id, existing.name, [])
    await revalidateCatalogCache(session.businessId)
    return NextResponse.json({ ok: true, action: 'deleted', code: 'DELETED', message: `"${existing.name}" se eliminó.` })
  } catch (e) {
    if (e instanceof TenantError) return deleteError(e.status, e.code, e.status === 401 ? 'Tu sesión venció. Entra de nuevo.' : 'No tienes permiso para eliminar productos.')
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
      // Una FK que productHistory no cubre: nunca un 500 mudo.
      logError('Product delete blocked by FK', e)
      return deleteError(409, 'IN_USE', 'Este producto está en uso en otros registros y no se puede eliminar. Desactívalo para ocultarlo.')
    }
    logError('Product delete error', e)
    return deleteError(500, 'SERVER_ERROR', 'No se pudo eliminar el producto. Intenta de nuevo en unos segundos.')
  }
}
