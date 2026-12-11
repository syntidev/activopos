import { NextResponse } from 'next/server'
import { handleEventoError, pagoSchema, parseId, requireEvento } from '@/lib/evento-admin'
import { registrarPago } from '@/lib/patrocinio-pagos'
import { TX_CON_BLOQUEO, getPatrocinio, serializePatrocinio } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

/** Registrar un pago o abono (las reglas están en registrarPago). */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const pago = pagoSchema.parse(await req.json())
    const id = parseId(params.patrocinioId)

    await db.$transaction(tx => registrarPago(tx, { businessId: session.businessId, evento, patrocinioId: id, pago }), TX_CON_BLOQUEO)

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, id)) })
  } catch (err) {
    return handleEventoError(err, 'POST pago')
  }
}
