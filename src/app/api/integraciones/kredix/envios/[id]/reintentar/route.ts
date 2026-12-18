import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { enviarEnvio } from '@/lib/kredix/outbox'

/** «Reintentar» de la bandeja (admin): envía ya, aunque esté en espera o rechazado. Misma referencia: Kredix no duplica. */
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
    const own = await prisma.kredixEnvio.findFirst({ where: { id, business_id: a.session.businessId }, select: { estado: true } })
    if (!own) return NextResponse.json({ error: 'Envío no encontrado' }, { status: 404 })
    if (own.estado === 'enviado') return NextResponse.json({ ok: true, estado: 'enviado', mensaje: 'Ya estaba en Kredix.' })
    const r = await enviarEnvio(id, true)
    return NextResponse.json({ ok: true, ...r })
  } catch (e) { return respuestaError(e) }
}
