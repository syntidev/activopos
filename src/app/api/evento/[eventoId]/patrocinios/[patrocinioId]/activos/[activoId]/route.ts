import { NextResponse } from 'next/server'
import { EventoError, entregaSchema, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { getPatrocinio, serializePatrocinio } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string; patrocinioId: string; activoId: string } }

async function cargar(params: Ctx['params']) {
  const access = await requireEvento(params.eventoId)
  const p = await getPatrocinio(access.db, access.evento.id, parseId(params.patrocinioId))
  const asignado = p.activos.find(a => a.activo_id === parseId(params.activoId))
  if (!asignado) throw new EventoError(404, 'Ese patrocinante no tiene ese activo')
  return { ...access, p, asignado }
}

/** Marcar la entrega de un activo físico. */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { db, evento, p, asignado } = await cargar(params)
    const data = entregaSchema.parse(await req.json())
    if (asignado.activo.tipo !== 'fisico') throw new EventoError(422, 'Solo los activos físicos se marcan como entregados')
    await db.patrocinioActivo.update({ where: { id: asignado.id }, data })
    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, p.id)) })
  } catch (err) {
    return handleEventoError(err, 'PATCH entrega')
  }
}

/** Quitar un activo vendido suelto. Los del paquete se cambian cambiando de paquete. */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { db, evento, p, asignado } = await cargar(params)
    if (!asignado.suelto) throw new EventoError(422, 'Ese activo viene con el paquete')
    await db.patrocinioActivo.delete({ where: { id: asignado.id } })
    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, p.id)) })
  } catch (err) {
    return handleEventoError(err, 'DELETE activo suelto')
  }
}
