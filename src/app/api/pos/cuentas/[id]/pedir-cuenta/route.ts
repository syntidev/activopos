import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { SIN_PERMISO_ACCIONES, alcanceCuentas, permiteAccionesCuenta, puedeEntrarMesero, readModoMesero } from '@/lib/pos-modo-mesero'
import { PARTES_MAX, PARTES_MIN } from '@/lib/pos-partes'

/**
 * POST /api/pos/cuentas/[id]/pedir-cuenta { pide: boolean, partes?: 2–10 } — Modo mesero: "Pedir la cuenta" (o deshacerlo).
 * `partes`: «Partes iguales» desde la tableta. El mesero NO cobra: deja dicho en cuántas partes (Sale.pide_cuenta_partes) y la
 * caja abre Partes iguales con ese número. Es una acción de la cuenta: 403 si el dueño la apagó para el mesero.
 * Marca el borrador (Sale.pide_cuenta_at) para que la caja lo vea como badge arriba de "Cuentas de hoy". No cobra ni
 * toca líneas ni dinero; la marca muere con el borrador cuando la caja cobra. Queda en la bitácora quién la pidió.
 * 404 sin el Modo mesero activo; business_id siempre de la sesión.
 */
const bodySchema = z.object({ pide: z.boolean(), partes: z.number().int().min(PARTES_MIN).max(PARTES_MAX).optional() })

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
  if (parsed.data.partes !== undefined) {
    if (!parsed.data.pide) return NextResponse.json({ error: 'Las partes van con «Pedir la cuenta»' }, { status: 400 })
    if (!permiteAccionesCuenta(session.role, business?.settings)) return NextResponse.json({ error: SIN_PERMISO_ACCIONES }, { status: 403 })
  }

  const cuenta = await prisma.sale.findFirst({
    where:  { id: draftId, business_id: session.businessId, status: 'draft', ...alcanceCuentas(session.userId, true) },
    select: { id: true, draft_label: true, _count: { select: { items: true } } },
  })
  if (!cuenta) return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 })
  if (parsed.data.pide && cuenta._count.items === 0) return NextResponse.json({ error: 'La cuenta no tiene platos' }, { status: 422 })

  const pide_cuenta_at = parsed.data.pide ? new Date() : null
  // Sin partes (o al deshacer) la marca de partes se borra: la caja cobra la cuenta entera como siempre.
  const pide_cuenta_partes = parsed.data.pide ? (parsed.data.partes ?? null) : null
  await prisma.$transaction([
    prisma.sale.update({ where: { id: cuenta.id }, data: { pide_cuenta_at, pide_cuenta_partes } }),
    prisma.activityLog.create({
      data: {
        business_id: session.businessId, user_id: session.userId, action: parsed.data.pide ? 'pos_cuenta_pedida' : 'pos_cuenta_pedida_deshecha',
        model_type: 'sale', model_id: cuenta.id, new_values: { etiqueta: cuenta.draft_label, partes: pide_cuenta_partes },
      },
    }),
  ])
  return NextResponse.json({ ok: true, pide_cuenta_at: pide_cuenta_at?.toISOString() ?? null, pide_cuenta_partes })
}
