import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, nivelPatchSchema, parseId, requireEvento } from '@/lib/evento-admin'
import { exigirActivos } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string; nivelId: string } }

async function cargar(params: Ctx['params']) {
  const access = await requireEvento(params.eventoId)
  const nivel = await access.db.patrocinioNivel.findFirst({ where: { id: parseId(params.nivelId), evento_id: access.evento.id } })
  if (!nivel) throw new EventoError(404, 'Paquete no encontrado')
  return { ...access, nivel }
}

/** Cambiar los activos de un paquete NO toca lo ya vendido: cada patrocinio conserva lo que compró. */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento, nivel } = await cargar(params)
    const { activo_ids, ...data } = nivelPatchSchema.parse(await req.json())
    if (activo_ids) await exigirActivos(db, evento.id, activo_ids)
    await db.$transaction(async tx => {
      await tx.patrocinioNivel.update({ where: { id: nivel.id }, data })
      if (!activo_ids) return
      await tx.patrocinioNivelActivo.deleteMany({ where: { nivel_id: nivel.id } })
      await tx.patrocinioNivelActivo.createMany({
        data: activo_ids.map(activo_id => ({ business_id: session.businessId, nivel_id: nivel.id, activo_id })),
      })
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleEventoError(err, 'PATCH nivel')
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { db, nivel } = await cargar(params)
    if (await db.patrocinio.count({ where: { nivel_id: nivel.id } })) {
      throw new EventoError(422, 'Hay patrocinantes en este paquete; no se puede borrar')
    }
    await db.patrocinioNivel.delete({ where: { id: nivel.id } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleEventoError(err, 'DELETE nivel')
  }
}
