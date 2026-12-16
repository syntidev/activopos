import { NextRequest, NextResponse } from 'next/server'
import { getActiveRate } from '@/lib/bcv'
import { moveItems, moveSchema } from '@/lib/restaurante-cobro'
import { loadAccount } from '@/lib/restaurante-cuenta'
import { badRequest, handleRestauranteError, readJson, requireRestauranteAccess } from '@/lib/restaurante-server'

interface Ctx { params: { id: string } }

// POST /api/restaurante/cuentas/[id]/pasar — "Pasar a otra cuenta":
//   { lineas: [{ item_id, quantity }], destino: { account_id } | { table_id } } → los platos pasan a otra cuenta abierta o a una
//   cuenta nueva en una mesa libre. Sin cobros en ninguna de las dos. Devuelve la cuenta de origen y el id de la destino.
export async function POST(req: NextRequest, { params }: Ctx) {
  try {
    const access = await requireRestauranteAccess()
    if (access instanceof NextResponse) return access
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 })
    const parsed = moveSchema.safeParse(await readJson(req))
    if (!parsed.success) return badRequest(parsed.error)
    const { session, db } = access
    const { rate } = await getActiveRate(session.businessId)
    const r = await moveItems(db, session.businessId, session.userId, session.role, id, parsed.data, Math.round(rate * 10000) / 10000)
    return NextResponse.json({ ok: true, target_id: r.targetId, account: await loadAccount(db, id) })
  } catch (err) {
    return handleRestauranteError(err, 'POST /api/restaurante/cuentas/[id]/pasar')
  }
}
