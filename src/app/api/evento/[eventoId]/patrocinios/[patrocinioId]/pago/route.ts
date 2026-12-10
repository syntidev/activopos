import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, pagoSchema, parseId, requireEvento } from '@/lib/evento-admin'
import { TX_CON_BLOQUEO, exigirCupo, getPatrocinio, recalcularCuota, serializePatrocinio } from '@/lib/patrocinios'
import { DIAS_TRAS_EVENTO, fechaKey, generarCuotas, keyFecha, resumenPagos } from '@/lib/patrocinios-reglas'
import { shiftDateKey } from '@/lib/business-day'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

/**
 * Registrar un pago o abono. El primero activa el patrocinio, fija la vigencia y genera las cuotas; el cuadro solo se
 * ve cuando la cuota del período queda cubierta completa.
 */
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
        // El cupo se vuelve a verificar con las filas bloqueadas; el propio patrocinio no cuenta.
        await exigirCupo(tx, evento.id, p.nivel_id, p.activos.map(a => a.activo_id), p.id)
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
      // Bloqueo de la cuota: dos abonos a la vez no pueden pasarse del saldo.
      await tx.$queryRaw`SELECT id FROM patrocinio_cuotas WHERE id = ${cuota.id} AND business_id = ${session.businessId} FOR UPDATE`
      const abonos = await tx.patrocinioPago.findMany({ where: { cuota_id: cuota.id } })
      const { saldo } = resumenPagos(Number(cuota.monto_usd), abonos.map(a => ({ monto_usd: Number(a.monto_usd), anulado: a.anulado })))
      if (body.monto > saldo) throw new EventoError(422, `El pago supera el saldo pendiente de USD ${saldo.toFixed(2)}`)

      await tx.patrocinioPago.create({
        data: {
          business_id: session.businessId,
          cuota_id:    cuota.id,
          monto_usd:   body.monto,
          metodo:      body.metodo,
          referencia:  body.referencia ?? null,
          fecha:       keyFecha(body.fecha),
        },
      })
      await recalcularCuota(tx, cuota.id)
    }, TX_CON_BLOQUEO)

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, id)) })
  } catch (err) {
    return handleEventoError(err, 'POST pago')
  }
}
