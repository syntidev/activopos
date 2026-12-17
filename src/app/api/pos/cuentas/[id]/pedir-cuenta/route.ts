import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { alcanceCuentas, puedeEntrarMesero, readModoMesero } from '@/lib/pos-modo-mesero'

/**
 * POST /api/pos/cuentas/[id]/pedir-cuenta { pide: boolean } — Modo mesero: "Pedir la cuenta" (o deshacerlo).
 * Marca el borrador (Sale.pide_cuenta_at) para que la caja lo vea como badge arriba de "Cuentas de hoy". No cobra ni
 * toca líneas ni dinero; la marca muere con el borrador cuando la caja cobra. Queda en la bitácora quién la pidió.
 * 404 sin el Modo mesero activo; business_id siempre de la sesión.
 */
const bodySchema = z.object({ pide: z.boolean() })

type Ctx = { params: { id: string } }

export async function POST(req: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!puedeEntrarMesero(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

  const draftId = Number.parseInt(params.id, 10)
  if (!Number.isInteger(draftId) || draftId <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })

  const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true } })
  if (!readModoMesero(business?.settings)) return NextResponse.json({ error: 'Modo mesero no activo' }, { status: 404 })

  const cuenta = await prisma.sale.findFirst({
    where:  { id: draftId, business_id: session.businessId, status: 'draft', ...alcanceCuentas(session.userId, true) },
    select: { id: true, draft_label: true, _count: { select: { items: true } } },
  })
  if (!cuenta) return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 })
  if (parsed.data.pide && cuenta._count.items === 0) return NextResponse.json({ error: 'La cuenta no tiene platos' }, { status: 422 })

  const pide_cuenta_at = parsed.data.pide ? new Date() : null
  await prisma.$transaction([
    prisma.sale.update({ where: { id: cuenta.id }, data: { pide_cuenta_at } }),
    prisma.activityLog.create({
      data: {
        business_id: session.businessId, user_id: session.userId, action: parsed.data.pide ? 'pos_cuenta_pedida' : 'pos_cuenta_pedida_deshecha',
        model_type: 'sale', model_id: cuenta.id, new_values: { etiqueta: cuenta.draft_label },
      },
    }),
  ])
  return NextResponse.json({ ok: true, pide_cuenta_at: pide_cuenta_at?.toISOString() ?? null })
}
