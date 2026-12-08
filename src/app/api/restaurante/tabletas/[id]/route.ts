import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { badRequest, handleRestauranteError, readJson, requireRestauranteAccess } from '@/lib/restaurante-server'
import { tabletPatchSchema } from '@/lib/tableta'

const parseId = (raw: string): number | null => (/^\d{1,9}$/.test(raw) ? Number(raw) : null)

// PATCH /api/restaurante/tabletas/[id] { name?, idle_minutes? } — renombra o cambia la inactividad (solo admin)
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const id = parseId(params.id)
    const parsed = tabletPatchSchema.safeParse(await readJson(req))
    if (id === null) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    if (!parsed.success) return badRequest(parsed.error)
    const res = await prisma.restauranteTablet.updateMany({ where: { id, business_id: access.session.businessId, revoked_at: null }, data: parsed.data })
    if (res.count === 0) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleRestauranteError(err, 'PATCH /api/restaurante/tabletas/[id]')
  }
}

// DELETE /api/restaurante/tabletas/[id] — revoca la tableta: su cookie deja de servir y las sesiones por PIN se cierran al próximo aviso
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const id = parseId(params.id)
    if (id === null) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    const res = await prisma.restauranteTablet.updateMany({ where: { id, business_id: access.session.businessId, revoked_at: null }, data: { revoked_at: new Date() } })
    if (res.count === 0) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleRestauranteError(err, 'DELETE /api/restaurante/tabletas/[id]')
  }
}
