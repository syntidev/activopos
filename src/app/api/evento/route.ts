import { NextResponse } from 'next/server'
import { handleEventoError, requireEventoAccess } from '@/lib/evento-admin'
import { serializeEvento } from '@/lib/evento'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const { db } = await requireEventoAccess()
    const eventos = await db.evento.findMany({
      orderBy: { edicion: 'desc' },
      include: { _count: { select: { patrocinios: { where: { estado: 'solicitud' } } } } },
    })
    return NextResponse.json({
      ok: true,
      eventos: eventos.map(({ _count, ...e }) => ({ ...serializeEvento(e), solicitudes_nuevas: _count.patrocinios })),
    })
  } catch (err) {
    return handleEventoError(err, 'GET /api/evento')
  }
}
