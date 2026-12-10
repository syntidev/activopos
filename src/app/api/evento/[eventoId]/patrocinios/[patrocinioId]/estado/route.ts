import { NextResponse } from 'next/server'
import { EventoError, estadoSchema, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { TX_CON_BLOQUEO, exigirCupo, getPatrocinio, serializePatrocinio } from '@/lib/patrocinios'
import { estadoEfectivo, siguienteEstado } from '@/lib/patrocinios-reglas'
import { businessDateKey } from '@/lib/business-day'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const body = estadoSchema.parse(await req.json())
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))
    const destino = siguienteEstado(estadoEfectivo(p, businessDateKey()), body.accion)
    if (!destino) throw new EventoError(422, `No se puede ${body.accion} un patrocinio en estado ${p.estado}`)

    await db.$transaction(async tx => {
      if (body.accion === 'aprobar') await exigirCupo(tx, evento.id, p.nivel_id, p.activos.map(a => a.activo_id))
      // El estado viejo en el where evita pisar un cambio hecho entre la lectura y la escritura.
      const { count } = await tx.patrocinio.updateMany({
        where: { id: p.id, estado: p.estado },
        data:  { estado: destino, ...(body.accion === 'rechazar' ? { motivo_rechazo: body.motivo } : {}) },
      })
      if (count !== 1) throw new EventoError(409, 'El patrocinio cambió mientras tanto; recarga')
    }, TX_CON_BLOQUEO)

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, p.id)) })
  } catch (err) {
    return handleEventoError(err, 'POST estado')
  }
}
