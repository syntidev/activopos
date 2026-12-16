import { NextRequest, NextResponse } from 'next/server'
import { cancelAccount, cancelAccountSchema, loadAccount } from '@/lib/restaurante-cuenta'
import { badRequest, handleRestauranteError, readJson, requireRestauranteAccess } from '@/lib/restaurante-server'

interface Ctx { params: { id: string } }

// POST /api/restaurante/cuentas/[id]/cancelar — cancela una mesa abierta por error. Las reglas por rol y por estado viven en cancelAccount.
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const access = await requireRestauranteAccess()
    if (access instanceof NextResponse) return access
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 })
    const parsed = cancelAccountSchema.safeParse((await readJson(req)) ?? {})
    if (!parsed.success) return badRequest(parsed.error)
    const r = await cancelAccount(access.db, access.session.businessId, { id: access.session.userId, role: access.session.role }, id, parsed.data.motivo, parsed.data.merma === true)
    return NextResponse.json({ ok: true, merma: r.merma, account: await loadAccount(access.db, id) })
  } catch (err) {
    return handleRestauranteError(err, 'POST /api/restaurante/cuentas/[id]/cancelar')
  }
}
