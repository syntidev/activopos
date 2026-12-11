import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { getPatrocinio } from '@/lib/patrocinios'
import { MAX_LOGO_BYTES, convertirLogo, guardarLogo } from '@/lib/evento-logo'
import { uploadLimiter } from '@/lib/rate-limit'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    try {
      await uploadLimiter.consume(`${session.businessId}:${session.userId}`)
    } catch {
      return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
    }
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))

    const file = (await req.formData()).get('file')
    if (!(file instanceof Blob)) throw new EventoError(400, 'Archivo requerido')
    if (file.size > MAX_LOGO_BYTES) throw new EventoError(400, 'El logo no puede superar 2 MB')
    const webp = await convertirLogo(file)
    if (!webp) throw new EventoError(400, 'Solo se aceptan PNG, JPG o WebP')
    const logo_path = await guardarLogo(session.businessId, webp)

    await db.patrocinio.update({ where: { id: p.id }, data: { logo_path, sin_logo: false } })
    return NextResponse.json({ ok: true, logo_path }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST logo')
  }
}
