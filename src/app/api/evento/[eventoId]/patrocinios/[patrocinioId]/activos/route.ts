import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, parseId, requireEvento, sueltoSchema } from '@/lib/evento-admin'
import { TX_CON_BLOQUEO, exigirActivos, exigirCupo, getPatrocinio, serializePatrocinio } from '@/lib/patrocinios'
import { ocupaCupo } from '@/lib/patrocinios-reglas'
import { businessDateKey } from '@/lib/business-day'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

/** Vender un activo suelto a un patrocinante. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const { activo_id } = sueltoSchema.parse(await req.json())
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))
    if (p.estado === 'rechazado' || p.estado === 'retirado') throw new EventoError(422, `No se asignan activos en estado ${p.estado}`)

    await db.$transaction(async tx => {
      await exigirActivos(tx, evento.id, [activo_id])
      if (p.activos.some(a => a.activo_id === activo_id)) throw new EventoError(409, 'Ya tiene ese activo')
      if (ocupaCupo(p, businessDateKey())) await exigirCupo(tx, evento.id, null, [activo_id])
      await tx.patrocinioActivo.create({ data: { business_id: session.businessId, patrocinio_id: p.id, activo_id, suelto: true } })
    }, TX_CON_BLOQUEO)

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, p.id)) }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST activo suelto')
  }
}
