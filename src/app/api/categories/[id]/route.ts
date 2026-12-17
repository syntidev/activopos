import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { deletedCategoryName, releaseInactiveCategoryName } from '@/lib/categories'
import { z } from 'zod'
import { sortOrder } from '@/lib/product-limits'
import { tenantImageSchema } from '@/lib/product-images'

const patchSchema = z.object({
  name:                 z.string().min(1).max(80).optional(),
  color:                z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  image_url:            z.string().max(500).nullable().optional(),
  sort_order:           sortOrder().optional(),
  requires_preparation: z.boolean().optional(),
})

type RouteContext = { params: { id: string } }

const parseId = (raw: string) => {
  const id = parseInt(raw)
  return isNaN(id) ? null : id
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = parseId(params.id)
    if (!id) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const body = await req.json()
    const data = patchSchema.parse(body)

    const existing = await db.category.findFirst({
      where: { id }, // business_id inyectado por el tenant layer
    })
    if (!existing) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

    // Foto: solo una ruta subida a este negocio; la que ya tenía se conserva (lib/product-images).
    if (data.image_url) {
      const img = tenantImageSchema(session.businessId, new Set(existing.image_url ? [existing.image_url] : [])).safeParse(data.image_url)
      if (!img.success) return NextResponse.json({ error: 'Foto inválida', field: 'image_url', issues: img.error.issues }, { status: 422 })
    }

    if (data.name) await releaseInactiveCategoryName(prisma, session.businessId, data.name)
    const category = await db.category.update({ where: { id }, data }) // business_id inyectado
    return NextResponse.json({ ok: true, category })
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') {
      return NextResponse.json({ error: 'Ya existe una categoría con ese nombre' }, { status: 409 })
    }
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
    }
    console.error('Category patch error:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = parseId(params.id)
    if (!id) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const existing = await db.category.findFirst({
      where: { id }, // business_id inyectado por el tenant layer
    })
    if (!existing) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

    const activeCount = await db.product.count({
      where: { category_id: id, active: true }, // business_id inyectado
    })
    if (activeCount > 0) {
      return NextResponse.json(
        { error: `No se puede eliminar: tiene ${activeCount} producto(s) activo(s)` },
        { status: 409 }
      )
    }

    // Renombrar libera el nombre (unique business_id+name) para crear otra categoría igual.
    await db.category.update({ where: { id }, data: { active: false, name: deletedCategoryName(existing.name, id) } }) // business_id inyectado
    return NextResponse.json({ ok: true })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
