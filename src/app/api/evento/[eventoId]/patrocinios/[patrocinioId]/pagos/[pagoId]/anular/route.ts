import { NextResponse } from 'next/server'
import { EventoError, anulacionSchema, handleEventoError, parseId, requireEvento } from '@/lib/evento-admin'
import { TX_CON_BLOQUEO, getPatrocinio, recalcularCuota, serializePatrocinio } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string; patrocinioId: string; pagoId: string } }

/** Anular un pago mal registrado: la fila queda con su motivo y la cuota se recalcula (puede dejar de verse). */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const { motivo } = anulacionSchema.parse(await req.json())
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))
    const pagoId = parseId(params.pagoId)
    const cuota = p.cuotas.find(c => c.pagos.some(g => g.id === pagoId))
    if (!cuota) throw new EventoError(404, 'Pago no encontrado')

    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM patrocinio_cuotas WHERE id = ${cuota.id} AND business_id = ${session.businessId} FOR UPDATE`
      const { count } = await tx.patrocinioPago.updateMany({
        where: { id: pagoId, anulado: false },
        data:  { anulado: true, motivo_anulacion: motivo },
      })
      if (count !== 1) throw new EventoError(409, 'Ese pago ya estaba anulado')
      await recalcularCuota(tx, cuota.id)
    }, TX_CON_BLOQUEO)

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, p.id)) })
  } catch (err) {
    return handleEventoError(err, 'POST anular pago')
  }
}
