import { NextResponse } from 'next/server'
import { EventoError, handleEventoError, parseId, patrocinioPatchSchema, requireEvento } from '@/lib/evento-admin'
import { TX_CON_BLOQUEO, activosDeNivel, exigirCupo, getPatrocinio, precioPactado, serializePatrocinio, sincronizarActivos } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string; patrocinioId: string } }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const p = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))
    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(p) })
  } catch (err) {
    return handleEventoError(err, 'GET patrocinio')
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const { nivel_id, modalidad, precio_usd, ...datos } = patrocinioPatchSchema.parse(await req.json())
    const actual = await getPatrocinio(db, evento.id, parseId(params.patrocinioId))

    const cambiaNivel = nivel_id !== undefined && nivel_id !== actual.nivel_id
    const cambiaVenta = cambiaNivel || (modalidad !== undefined && modalidad !== actual.modalidad) || precio_usd !== undefined
    if (cambiaVenta && actual.estado !== 'solicitud' && actual.estado !== 'pendiente_pago') {
      throw new EventoError(422, 'Paquete, modalidad y precio solo se cambian antes del primer pago')
    }

    await db.$transaction(async tx => {
      const nivelFinal = cambiaNivel ? nivel_id : actual.nivel_id
      const modalidadFinal = modalidad ?? actual.modalidad
      // Cambiar paquete o modalidad sin dar precio toma el del paquete.
      const precio = cambiaVenta
        ? await precioPactado(tx, nivelFinal, modalidadFinal, precio_usd)
        : Number(actual.precio_usd)
      const delPaquete = cambiaNivel ? await activosDeNivel(tx, evento.id, nivelFinal) : null
      if (delPaquete && actual.estado === 'pendiente_pago') {
        const yaTiene = new Set(actual.activos.map(a => a.activo_id))
        await exigirCupo(tx, evento.id, nivelFinal, delPaquete.filter(a => !yaTiene.has(a)))
      }
      await tx.patrocinio.update({
        where: { id: actual.id },
        data:  { ...datos, nivel_id: nivelFinal, modalidad: modalidadFinal, precio_usd: precio },
      })
      if (delPaquete) await sincronizarActivos(tx, session.businessId, actual.id, delPaquete)
    }, TX_CON_BLOQUEO)

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, actual.id)) })
  } catch (err) {
    return handleEventoError(err, 'PATCH patrocinio')
  }
}
