import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import {
  RESERVA_INCLUDE,
  badRequest,
  buildFlagUpdate,
  handleReservaError,
  patchReservaSchema,
  requireReservasAccess,
  serializeReserva,
} from '@/lib/reservas'
import { hashCodigo, normalizarCedula, normalizarCodigo } from '@/lib/reserva-codigo'
import type { TenantPrisma } from '@/lib/prisma-tenant'

/** 409 con cuándo y quién entregó: el aviso rojo del panel el día del retiro. */
async function yaEntregada(db: TenantPrisma, r: { entregado_at: Date | null; entregado_por: number | null }): Promise<NextResponse> {
  const por = r.entregado_por === null ? null : await db.user.findFirst({ where: { id: r.entregado_por }, select: { name: true } })
  return NextResponse.json(
    { error: 'Esta reserva ya fue entregada', entregado_at: r.entregado_at?.toISOString() ?? null, entregado_por: por?.name ?? null },
    { status: 409 },
  )
}

// PATCH /api/reservas/[id] — cambia CUALQUIERA de las 3 banderas por separado:
//   { armado }  |  { entregado }  |  { pagado, pagado_monto, pagado_metodo }
// más { entregado_foto } (opcional, independiente; null la quita).
// Marcar una nunca toca las otras dos. Entregado NO exige foto; Pagado exige monto.
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const access = await requireReservasAccess()
    if (access instanceof NextResponse) return access
    const { session, db } = access

    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
    }

    let json: unknown
    try {
      json = await req.json()
    } catch {
      return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
    }
    const parsed = patchReservaSchema.safeParse(json)
    if (!parsed.success) return badRequest(parsed.error)

    // El tenant layer filtra por business_id: una reserva de otro negocio da null (404).
    const existing = await db.reserva.findFirst({
      where:  { id },
      select: { pagado_monto: true, pagado_metodo: true, entregado: true, entregado_at: true, entregado_por: true, codigo_retiro_hash: true, cliente_cedula: true },
    })
    if (!existing) return NextResponse.json({ error: 'Reserva no encontrada' }, { status: 404 })

    // Retiro validado: entregar exige el código de retiro, o la cédula + motivo si el cliente perdió el código.
    let entrega: Prisma.ReservaUpdateInput = {}
    if (parsed.data.entregado === true) {
      if (existing.entregado) return yaEntregada(db, existing)
      const codigo = parsed.data.codigo_retiro ? normalizarCodigo(parsed.data.codigo_retiro) : null
      const codigoOk = codigo !== null && existing.codigo_retiro_hash === hashCodigo(session.businessId, codigo)
      const cedulaOk = Boolean(parsed.data.cedula && parsed.data.motivo && existing.cliente_cedula)
        && normalizarCedula(parsed.data.cedula ?? '') === normalizarCedula(existing.cliente_cedula ?? '')
      if (!codigoOk && !cedulaOk) {
        return NextResponse.json(
          { error: 'Código de retiro incorrecto. Si el cliente lo perdió, envía su cédula y el motivo.' },
          { status: 422 },
        )
      }
      entrega = { entregado_at: new Date(), entregado_por: session.userId, entrega_motivo: codigoOk ? null : parsed.data.motivo ?? null }
    } else if (parsed.data.entregado === false) {
      // Deshacer una entrega borra el rastro de quién y cuándo: solo admin (el operador no puede reabrir una reserva entregada).
      if (session.role !== 'admin' && session.role !== 'super_admin') {
        return NextResponse.json({ error: 'Solo un admin puede deshacer una entrega' }, { status: 403 })
      }
      entrega ={ entregado_at: null, entregado_por: null, entrega_motivo: null }
    }

    const update = buildFlagUpdate(
      {
        pagado_monto:   existing.pagado_monto === null ? null : Number(existing.pagado_monto),
        pagado_metodo:  existing.pagado_metodo,
      },
      parsed.data,
      session.businessId,
    )
    if (!update.ok) return NextResponse.json({ error: update.error }, { status: 400 })

    // Independiente de las 3 banderas -- se procesa aparte, no via buildFlagUpdate.
    // Prisma.JsonNull (no `null` de JS) para borrar el desglose explícitamente;
    // omitido del objeto = no tocar la columna.
    const data: Prisma.ReservaUpdateInput = { ...update.data, ...entrega }
    if (parsed.data.componentes_tallas !== undefined) {
      data.componentes_tallas = parsed.data.componentes_tallas === null
        ? Prisma.JsonNull
        : parsed.data.componentes_tallas
    }

    // Entregar es atómico: dos operadores con el mismo QR a la vez → uno gana, el otro recibe 409.
    if (parsed.data.entregado === true) {
      const { count } = await db.reserva.updateMany({ where: { id, entregado: false }, data: data as Prisma.ReservaUpdateManyMutationInput })
      if (count === 0) {
        const actual = await db.reserva.findFirst({ where: { id }, select: { entregado_at: true, entregado_por: true } })
        return yaEntregada(db, actual ?? { entregado_at: null, entregado_por: null })
      }
    }
    const row = parsed.data.entregado === true
      ? await db.reserva.findFirstOrThrow({ where: { id }, include: RESERVA_INCLUDE })
      : await db.reserva.update({ where: { id }, data, include: RESERVA_INCLUDE })

    return NextResponse.json({ ok: true, reserva: serializeReserva(row) })
  } catch (err) {
    if ((err as { code?: string }).code === 'P2025') {
      return NextResponse.json({ error: 'Reserva no encontrada' }, { status: 404 })
    }
    return handleReservaError(err, 'PATCH /api/reservas/[id]')
  }
}
