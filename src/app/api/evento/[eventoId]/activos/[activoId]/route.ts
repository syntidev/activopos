import { NextResponse } from 'next/server'
import { EventoError, activoPatchSchema, exigirUbicacion, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'

interface Ctx { params: { eventoId: string; activoId: string } }

async function cargar(params: Ctx['params']) {
  const access = await requireEvento(params.eventoId)
  const activo = await access.db.activoPatrocinio.findFirst({ where: { id: parseId(params.activoId), evento_id: access.evento.id } })
  if (!activo) throw new EventoError(404, 'Activo no encontrado')
  return { ...access, activo }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { db, activo } = await cargar(params)
    const data = activoPatchSchema.parse(await req.json())
    exigirUbicacion(data.tipo ?? activo.tipo, data.ubicacion === undefined ? activo.ubicacion : data.ubicacion)
    const actualizado = await db.activoPatrocinio.update({ where: { id: activo.id }, data })
    return NextResponse.json({ ok: true, activo: { ...actualizado, precio_usd: Number(actualizado.precio_usd) } })
  } catch (err) {
    return handleEventoError(err, 'PATCH activo')
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { db, activo } = await cargar(params)
    if (await db.patrocinioActivo.count({ where: { activo_id: activo.id } })) {
      throw new EventoError(422, 'Ya está vendido a un patrocinante. Desactívalo en vez de borrarlo.')
    }
    await db.activoPatrocinio.delete({ where: { id: activo.id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleEventoError(err, 'DELETE activo')
  }
}
