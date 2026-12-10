import { NextResponse } from 'next/server'
import { handleEventoError, requireEventoAccess } from '@/lib/evento-admin'
import { serializeEvento } from '@/lib/evento'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const { db } = await requireEventoAccess()
    const eventos = await db.evento.findMany({ orderBy: { edicion: 'desc' } })
    return NextResponse.json({ ok: true, eventos: eventos.map(serializeEvento) })
  } catch (err) {
    return handleEventoError(err, 'GET /api/evento')
  }
}
