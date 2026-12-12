import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { PUNTO_INCLUDE, distanciaEventoKm, puntoPatchSchema, serializePunto } from '@/lib/evento-puntos'

interface Ctx { params: { eventoId: string; puntoId: string } }

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const data = puntoPatchSchema.parse(await req.json())
    const id = parseId(params.puntoId)
    const actual = await db.eventoPunto.findFirst({ where: { id, evento_id: evento.id } })
    if (!actual) throw new EventoError(404, 'Punto no encontrado')

    const distancia = distanciaEventoKm(evento.cifras)
    if (data.km !== undefined && data.km > distancia) throw new EventoError(422, `El kilómetro no puede pasar de ${distancia} (distancia del evento)`)
    // Un punto sin lugar (siembra) no se publica: nadie inventa ubicaciones.
    if ((data.visible ?? actual.visible) && !(data.lugar ?? actual.lugar).trim()) throw new EventoError(422, 'Completa el lugar antes de mostrar el punto')

    const punto = await db.eventoPunto.update({ where: { id }, data, include: PUNTO_INCLUDE })
    return NextResponse.json({ ok: true, punto: serializePunto(punto) })
  } catch (err) {
    return handleEventoError(err, 'PATCH punto')
  }
}

/** Borra el punto y sus asignaciones de marca. Los patrocinios no se tocan. */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const { count } = await db.eventoPunto.deleteMany({ where: { id: parseId(params.puntoId), evento_id: evento.id } })
    if (count === 0) throw new EventoError(404, 'Punto no encontrado')
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleEventoError(err, 'DELETE punto')
  }
}
