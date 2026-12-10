import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, pagoSchema, parseId, requireEvento } from '@/lib/evento-admin'
import { getPatrocinio, serializePatrocinio } from '@/lib/patrocinios'
import { DIAS_TRAS_EVENTO, fechaKey, generarCuotas, keyFecha } from '@/lib/patrocinios-reglas'
import { shiftDateKey } from '@/lib/business-day'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

/** Registrar un pago. El primero activa el patrocinio, fija la vigencia y genera las cuotas. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const body = pagoSchema.parse(await req.json())
    const id = parseId(params.patrocinioId)

    await db.$transaction(async tx => {
      const p = await getPatrocinio(tx, evento.id, id)
      const activar = p.estado === 'pendiente_pago'
      if (!activar && p.estado !== 'activo') throw new EventoError(422, `No se registran pagos en estado ${p.estado}`)
      if (!activar && (body.vigente_desde || body.vigente_hasta)) throw new EventoError(422, 'La vigencia solo se fija al activar')

      if (activar) {
        const desde = body.vigente_desde ?? body.fecha
        const hasta = body.vigente_hasta ?? shiftDateKey(fechaKey(evento.fecha_evento), DIAS_TRAS_EVENTO)
        const cuotas = generarCuotas(p.modalidad, desde, hasta, Number(p.precio_usd))
        if (cuotas.length === 0) throw new EventoError(422, 'La vigencia termina antes de empezar')
        await tx.patrocinioCuota.createMany({ data: cuotas.map(c => ({ ...c, business_id: session.businessId, patrocinio_id: p.id })) })
        const { count } = await tx.patrocinio.updateMany({
          where: { id: p.id, estado: 'pendiente_pago' },
          data:  { estado: 'activo', vigente_desde: keyFecha(desde), vigente_hasta: keyFecha(hasta) },
        })
        if (count !== 1) throw new EventoError(409, 'El patrocinio cambió mientras tanto; recarga')
      }

      const cuota = await tx.patrocinioCuota.findFirst({
        where:   { patrocinio_id: p.id, ...(body.periodo ? { periodo: body.periodo } : { pagado: false }) },
        orderBy: { periodo: 'asc' },
      })
      if (!cuota) throw new EventoError(422, 'No hay una cuota por cobrar con ese periodo')
      // Quien no paga completo no aparece: no hay abonos. Un descuento se pacta cambiando el precio antes de activar.
      if (body.monto < Number(cuota.monto_usd)) {
        throw new EventoError(422, `El pago no cubre la cuota de USD ${Number(cuota.monto_usd).toFixed(2)}`)
      }
      const { count } = await tx.patrocinioCuota.updateMany({
        where: { id: cuota.id, pagado: false },
        data:  {
          pagado:        true,
          pagado_monto:  body.monto,
          pagado_metodo: body.metodo,
          pagado_ref:    body.referencia ?? null,
          // Mediodía UTC: la fecha escrita no se corre de día en Caracas.
          pagado_at:     new Date(`${body.fecha}T12:00:00.000Z`),
        },
      })
      if (count !== 1) throw new EventoError(409, 'Esa cuota ya está pagada')
    })

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, id)) })
  } catch (err) {
    return handleEventoError(err, 'POST pago')
  }
}
