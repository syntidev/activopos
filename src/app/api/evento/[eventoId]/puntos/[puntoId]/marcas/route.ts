import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { PUNTO_INCLUDE, asignarMarcas, marcasSchema, serializePunto } from '@/lib/evento-puntos'

interface Ctx { params: { eventoId: string; puntoId: string } }

/**
 * Reemplaza las marcas del punto: asignar, quitar, ordenar y elegir la principal en una sola llamada.
 * Una marca se muestra solo si su patrocinio está al día o publicado por el organizador (ver /publicacion).
 */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const { patrocinio_ids, principal_id = null } = marcasSchema.parse(await req.json())
    const id = parseId(params.puntoId)
    if (!(await db.eventoPunto.count({ where: { id, evento_id: evento.id } }))) throw new EventoError(404, 'Punto no encontrado')

    const punto = await db.$transaction(async tx => {
      await asignarMarcas(tx, session.businessId, evento.id, id, patrocinio_ids, principal_id)
      return tx.eventoPunto.findUniqueOrThrow({ where: { id }, include: PUNTO_INCLUDE })
    })
    return NextResponse.json({ ok: true, punto: serializePunto(punto) })
  } catch (err) {
    return handleEventoError(err, 'PUT punto marcas')
  }
}
