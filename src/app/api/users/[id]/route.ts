import { NextResponse } from 'next/server'
import { z } from 'zod'
import { readModoMesero } from '@/lib/pos-modo-mesero'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@prisma/client'
import { isRestauranteEnabled } from '@/lib/restaurante-server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import type { TenantPrisma } from '@/lib/prisma-tenant'

type RouteContext = { params: { id: string } }

const PatchSchema = z.object({
  name: z.string().min(2).max(255).optional(),
  email: z.string().email().max(255).optional(),
  role: z.enum(['admin', 'cashier', 'operador_reservas', 'waiter', 'kitchen', 'mesero']).optional(),
  is_active: z.boolean().optional(),
})

const USER_SELECT = {
  id: true,
  business_id: true,
  name: true,
  email: true,
  role: true,
  is_active: true,
  created_at: true,
  updated_at: true,
} as const

async function resolveUser(db: TenantPrisma, id: number) {
  // business_id inyectado por el tenant layer
  return db.user.findFirst({ where: { id } })
}

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = parseInt(params.id, 10)
    if (isNaN(id)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const body: unknown = await request.json()

    let data: z.infer<typeof PatchSchema>
    try {
      data = PatchSchema.parse(body)
    } catch (err) {
      if (err instanceof z.ZodError) return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
      throw err
    }

    if (session.userId === id) {
      if (data.role !== undefined) return NextResponse.json({ error: 'No puedes cambiar tu propio rol' }, { status: 409 })
      if (data.is_active === false) return NextResponse.json({ error: 'No puedes desactivarte a ti mismo' }, { status: 409 })
    }

    const target = await resolveUser(db, id)
    if (!target) return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404 })

    if ((data.role === 'waiter' || data.role === 'kitchen') && !(await isRestauranteEnabled(session.businessId))) {
      return NextResponse.json({ error: 'El módulo Restaurante no está habilitado para este negocio' }, { status: 422 })
    }
    if (data.role === 'mesero') {
      const b = await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true } })
      if (!readModoMesero(b?.settings)) {
        return NextResponse.json({ error: 'Activa el Modo mesero en Configuración › Vender y cobrar › Punto de venta' }, { status: 422 })
      }
    }

    const user = await db.user.update({
      where: { id }, // business_id inyectado por el tenant layer
      data,
      select: USER_SELECT,
    })

    return NextResponse.json({ ok: true, user })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    // El email de User es @@unique global — puede colisionar con otro negocio al editar
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return NextResponse.json({ error: 'Ese email ya está en uso en otro negocio' }, { status: 409 })
    }
    throw e
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = parseInt(params.id, 10)
    if (isNaN(id)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    if (session.userId === id) return NextResponse.json({ error: 'No puedes eliminarte a ti mismo' }, { status: 409 })

    const target = await resolveUser(db, id)
    if (!target) return NextResponse.json({ error: 'Usuario no encontrado' }, { status: 404 })

    const user = await db.user.update({
      where: { id }, // business_id inyectado por el tenant layer
      data: { is_active: false },
      select: USER_SELECT,
    })

    return NextResponse.json({ ok: true, user })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
