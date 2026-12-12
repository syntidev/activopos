import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, requireEvento } from '@/lib/evento-admin'
import { MAX_PUNTOS, PUNTO_INCLUDE, crearPunto, distanciaEventoKm, puntoSchema, serializePunto } from '@/lib/evento-puntos'

interface Ctx { params: { eventoId: string } }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const puntos = await db.eventoPunto.findMany({ where: { evento_id: evento.id }, include: PUNTO_INCLUDE, orderBy: [{ orden: 'asc' }, { numero: 'asc' }] })
    return NextResponse.json({ ok: true, puntos: puntos.map(p => serializePunto(p)), max: MAX_PUNTOS, distancia_km: distanciaEventoKm(evento.cifras) })
  } catch (err) {
    return handleEventoError(err, 'GET puntos')
  }
}

/** Crea un punto informativo (nace oculto salvo `visible: true`). Las marcas se asignan aparte. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const data = puntoSchema.parse(await req.json())
    const distancia = distanciaEventoKm(evento.cifras)
    if (data.km > distancia) throw new EventoError(422, `El kilómetro no puede pasar de ${distancia} (distancia del evento)`)
    const punto = await db.$transaction(tx => crearPunto(tx, session.businessId, evento.id, data))
    return NextResponse.json({ ok: true, punto: serializePunto(punto) }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST puntos')
  }
}
