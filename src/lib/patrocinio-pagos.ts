/** Registro de un pago de patrocinio: lo usan el panel (POST …/pago) y los scripts del equipo. */
import type { z } from 'zod'
import { shiftDateKey } from '@/lib/business-day'
import { EventoError, type pagoSchema } from '@/lib/evento-admin'
import { exigirCupo, getPatrocinio, recalcularCuota } from '@/lib/patrocinios'
import type { TenantPrisma } from '@/lib/prisma-tenant'
import { DIAS_TRAS_EVENTO, fechaKey, generarCuotas, keyFecha, resumenPagos } from '@/lib/patrocinios-reglas'

type Tx = Parameters<typeof exigirCupo>[0] & Pick<TenantPrisma, 'patrocinioCuota' | 'patrocinioPago'>

interface Datos {
  businessId: number
  evento: { id: number; fecha_evento: Date }
  patrocinioId: number
  pago: z.infer<typeof pagoSchema>
}

/**
 * Registrar un pago o abono. El primero activa el patrocinio, fija la vigencia y genera las cuotas; el cuadro solo se
 * ve cuando la cuota del período queda cubierta completa. Va dentro de una transacción abierta con TX_CON_BLOQUEO.
 */
export async function registrarPago(tx: Tx, { businessId, evento, patrocinioId, pago }: Datos): Promise<void> {
  const p = await getPatrocinio(tx, evento.id, patrocinioId)
  const activar = p.estado === 'pendiente_pago'
  if (!activar && p.estado !== 'activo') throw new EventoError(422, `No se registran pagos en estado ${p.estado}`)
  if (!activar && (pago.vigente_desde || pago.vigente_hasta)) throw new EventoError(422, 'La vigencia solo se fija al activar')

  if (activar) {
    // El cupo se vuelve a verificar con las filas bloqueadas; el propio patrocinio no cuenta.
    await exigirCupo(tx, evento.id, p.nivel_id, p.activos.map(a => a.activo_id), p.id)
    const desde = pago.vigente_desde ?? pago.fecha
    const hasta = pago.vigente_hasta ?? shiftDateKey(fechaKey(evento.fecha_evento), DIAS_TRAS_EVENTO)
    const cuotas = generarCuotas(p.modalidad, desde, hasta, Number(p.precio_usd))
    if (cuotas.length === 0) throw new EventoError(422, 'La vigencia termina antes de empezar')
    await tx.patrocinioCuota.createMany({ data: cuotas.map(c => ({ ...c, business_id: businessId, patrocinio_id: p.id })) })
    const { count } = await tx.patrocinio.updateMany({
      where: { id: p.id, estado: 'pendiente_pago' },
      data:  { estado: 'activo', vigente_desde: keyFecha(desde), vigente_hasta: keyFecha(hasta) },
    })
    if (count !== 1) throw new EventoError(409, 'El patrocinio cambió mientras tanto; recarga')
  }

  const cuota = await tx.patrocinioCuota.findFirst({
    where:   { patrocinio_id: p.id, ...(pago.periodo ? { periodo: pago.periodo } : { pagado: false }) },
    orderBy: { periodo: 'asc' },
  })
  if (!cuota) throw new EventoError(422, 'No hay una cuota por cobrar con ese periodo')
  // Bloqueo de la cuota: dos abonos a la vez no pueden pasarse del saldo.
  await tx.$queryRaw`SELECT id FROM patrocinio_cuotas WHERE id = ${cuota.id} AND business_id = ${businessId} FOR UPDATE`
  const abonos = await tx.patrocinioPago.findMany({ where: { cuota_id: cuota.id } })
  const { saldo } = resumenPagos(Number(cuota.monto_usd), abonos.map(a => ({ monto_usd: Number(a.monto_usd), anulado: a.anulado })))
  if (pago.monto > saldo) throw new EventoError(422, `El pago supera el saldo pendiente de USD ${saldo.toFixed(2)}`)

  await tx.patrocinioPago.create({
    data: {
      business_id: businessId,
      cuota_id:    cuota.id,
      monto_usd:   pago.monto,
      metodo:      pago.metodo,
      referencia:  pago.referencia ?? null,
      fecha:       keyFecha(pago.fecha),
    },
  })
  await recalcularCuota(tx, cuota.id)
}
