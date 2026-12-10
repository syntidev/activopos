import { NextResponse } from 'next/server'
import { createHash, randomBytes } from 'crypto'
import { handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { getPatrocinio } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

/** Genera o regenera el token del reporte (invalida el anterior). El claro sale UNA vez; en DB queda el hash. */
export async function POST(_req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))
    const token = randomBytes(32).toString('base64url')
    await db.patrocinio.update({
      where: { id: p.id },
      data:  { reporte_token_hash: createHash('sha256').update(token).digest('hex') },
    })
    return NextResponse.json({ ok: true, token }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST token')
  }
}
