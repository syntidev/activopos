import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { badRequest, handleRestauranteError, readJson, requireRestauranteAccess } from '@/lib/restaurante-server'
import { hashPin, MAX_LOCKS, PIN_ROLES, pinClearSchema, pinSetSchema } from '@/lib/tableta'

/** El usuario debe ser de este negocio y de salón, cocina o caja. */
async function pinUser(businessId: number, userId: number): Promise<boolean> {
  const user = await prisma.user.findFirst({ where: { id: userId, business_id: businessId, role: { in: [...PIN_ROLES] } }, select: { id: true } })
  return user !== null
}

// GET /api/restaurante/tabletas/pin — ids de usuarios que ya tienen PIN y de los bloqueados en alguna tableta del local (3 bloqueos seguidos). Nunca el PIN ni su hash.
export async function GET() {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const rows = await prisma.restauranteUserPin.findMany({ where: { business_id: access.session.businessId }, select: { user_id: true } })
    const blocked = await prisma.restauranteTabletAttempt.findMany({
      where: { lock_count: { gte: MAX_LOCKS }, tablet: { business_id: access.session.businessId, revoked_at: null } },
      select: { user_id: true },
    })
    return NextResponse.json({ ok: true, user_ids: rows.map(r => r.user_id), blocked_user_ids: Array.from(new Set(blocked.map(b => b.user_id))) })
  } catch (err) {
    return handleRestauranteError(err, 'GET /api/restaurante/tabletas/pin')
  }
}

// PUT /api/restaurante/tabletas/pin { user_id, pin } — asigna o reinicia el PIN y levanta cualquier bloqueo
export async function PUT(req: NextRequest) {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const parsed = pinSetSchema.safeParse(await readJson(req))
    if (!parsed.success) return badRequest(parsed.error)
    const businessId = access.session.businessId
    if (!(await pinUser(businessId, parsed.data.user_id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    const pin_hash = await hashPin(parsed.data.pin)
    await prisma.restauranteUserPin.upsert({
      where: { user_id: parsed.data.user_id },
      create: { business_id: businessId, user_id: parsed.data.user_id, pin_hash },
      update: { pin_hash },
    })
    await prisma.restauranteTabletAttempt.deleteMany({ where: { user_id: parsed.data.user_id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleRestauranteError(err, 'PUT /api/restaurante/tabletas/pin')
  }
}

// DELETE /api/restaurante/tabletas/pin { user_id } — quita el PIN: esa persona ya no sale en las tabletas
export async function DELETE(req: NextRequest) {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const parsed = pinClearSchema.safeParse(await readJson(req))
    if (!parsed.success) return badRequest(parsed.error)
    const businessId = access.session.businessId
    if (!(await pinUser(businessId, parsed.data.user_id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    await prisma.restauranteUserPin.deleteMany({ where: { user_id: parsed.data.user_id, business_id: businessId } })
    await prisma.restauranteTabletAttempt.deleteMany({ where: { user_id: parsed.data.user_id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleRestauranteError(err, 'DELETE /api/restaurante/tabletas/pin')
  }
}
