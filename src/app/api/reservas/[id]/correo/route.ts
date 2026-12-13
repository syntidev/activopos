import { NextRequest, NextResponse } from 'next/server'
import { RESERVA_INCLUDE, handleReservaError, requireReservasAccess } from '@/lib/reservas'
import { enviarCorreoReserva, reservasDelPedido } from '@/lib/reserva-pedido'

// POST /api/reservas/[id]/correo — "Reenviar correo": vuelve a mandar la confirmación del PEDIDO completo (todos los
// kits del grupo, con su QR) y deja el resultado en correo_estado. Las reservas anteriores a la v2 reciben su código aquí.
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const access = await requireReservasAccess()
    if (access instanceof NextResponse) return access
    const { session, db } = access

    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const row = await db.reserva.findFirst({ where: { id }, include: RESERVA_INCLUDE })
    if (!row) return NextResponse.json({ error: 'Reserva no encontrada' }, { status: 404 })
    if (!row.cliente_correo) return NextResponse.json({ error: 'La reserva no tiene correo' }, { status: 422 })

    const resultado = await enviarCorreoReserva(session.businessId, await reservasDelPedido(session.businessId, row))
    return NextResponse.json(
      { ok: resultado.ok, correo_estado: resultado.ok ? 'enviado' : 'fallo', ...(resultado.ok ? {} : { error: 'No se pudo enviar el correo. Intenta de nuevo o revisa la configuración SMTP.' }) },
      { status: resultado.ok ? 200 : 502 },
    )
  } catch (err) {
    return handleReservaError(err, 'POST /api/reservas/[id]/correo')
  }
}
