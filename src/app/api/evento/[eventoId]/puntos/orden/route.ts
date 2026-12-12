import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, requireEvento } from '@/lib/evento-admin'
import { PUNTO_INCLUDE, puntoOrdenSchema, serializePunto } from '@/lib/evento-puntos'

interface Ctx { params: { eventoId: string } }

/** Reordenar: `ids` en el orden nuevo (el primero queda con orden 1). Los ids deben ser de puntos de este evento. */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const { ids } = puntoOrdenSchema.parse(await req.json())
    if (new Set(ids).size !== ids.length) throw new EventoError(400, 'Ids repetidos')
    const existentes = await db.eventoPunto.count({ where: { evento_id: evento.id, id: { in: ids } } })
    if (existentes !== ids.length) throw new EventoError(404, 'Punto no encontrado')

    const puntos = await db.$transaction(async tx => {
      for (let i = 0; i < ids.length; i++) await tx.eventoPunto.update({ where: { id: ids[i] }, data: { orden: i + 1 } })
      return tx.eventoPunto.findMany({ where: { evento_id: evento.id }, include: PUNTO_INCLUDE, orderBy: [{ orden: 'asc' }, { numero: 'asc' }] })
    })
    return NextResponse.json({ ok: true, puntos: puntos.map(p => serializePunto(p)) })
  } catch (err) {
    return handleEventoError(err, 'PUT puntos/orden')
  }
}
