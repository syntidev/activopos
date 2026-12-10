import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { eventoPatchSchema, handleEventoError, requireEvento } from '@/lib/evento-admin'
import { serializeEvento } from '@/lib/evento'
import { keyFecha } from '@/lib/patrocinios-reglas'

interface Ctx { params: { eventoId: string } }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { evento } = await requireEvento(params.eventoId)
    return NextResponse.json({ ok: true, evento: serializeEvento(evento) })
  } catch (err) {
    return handleEventoError(err, 'GET /api/evento/[eventoId]')
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const { fecha_evento, cifras, datos_pago, ...resto } = eventoPatchSchema.parse(await req.json())
    const actualizado = await db.evento.update({
      where: { id: evento.id },
      data:  {
        ...resto,
        ...(fecha_evento ? { fecha_evento: keyFecha(fecha_evento) } : {}),
        ...(cifras !== undefined ? { cifras: cifras ?? Prisma.DbNull } : {}),
        ...(datos_pago !== undefined ? { datos_pago: datos_pago ?? Prisma.DbNull } : {}),
      },
    })
    return NextResponse.json({ ok: true, evento: serializeEvento(actualizado) })
  } catch (err) {
    return handleEventoError(err, 'PATCH /api/evento/[eventoId]')
  }
}
