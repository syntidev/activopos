import { NextResponse } from 'next/server'
import { z } from 'zod'
import { EventoError, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { getPatrocinio, serializePatrocinio } from '@/lib/patrocinios'
import { DIAS_TRAS_EVENTO, fechaKey, keyFecha } from '@/lib/patrocinios-reglas'
import { shiftDateKey } from '@/lib/business-day'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

const diaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)), 'Fecha inválida')

/** Activar exige la nota (quién lo autorizó); sin `hasta` rige hasta 15 días después del evento. */
const publicacionSchema = z.discriminatedUnion('publicado', [
  z.object({ publicado: z.literal(true), hasta: diaSchema.optional(), nota: z.string().trim().min(1).max(200) }).strict(),
  z.object({ publicado: z.literal(false) }).strict(),
])

/**
 * Publicación por acuerdo del organizador: el logo se muestra en toda la web sin pago registrado hasta `hasta`.
 * La cobranza de L2 no cambia. No hay tabla de auditoría en el proyecto: quedan fecha y nota en el propio patrocinio.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const body = publicacionSchema.parse(await req.json())
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))
    if (body.publicado && (p.estado === 'rechazado' || p.estado === 'retirado')) {
      throw new EventoError(422, `No se publica un patrocinio ${p.estado}`)
    }
    const data = body.publicado
      ? {
          publicado_organizador: true,
          publicado_hasta:       keyFecha(body.hasta ?? shiftDateKey(fechaKey(evento.fecha_evento), DIAS_TRAS_EVENTO)),
          publicado_nota:        body.nota,
        }
      : { publicado_organizador: false, publicado_hasta: null, publicado_nota: null }
    await db.patrocinio.update({ where: { id: p.id }, data })
    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, p.id)) })
  } catch (err) {
    return handleEventoError(err, 'POST publicacion')
  }
}
