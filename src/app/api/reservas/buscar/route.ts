import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import {
  RESERVA_INCLUDE,
  handleReservaError,
  parseSearchParam,
  requireReservasAccess,
  reservasBySearch,
  serializeReserva,
} from '@/lib/reservas'
import { hashCodigo, normalizarCodigo } from '@/lib/reserva-codigo'
import { resumenPedido } from '@/lib/reserva-pedido'

const BUSCAR_LIMIT = 20

// GET /api/reservas/buscar?q= — búsqueda del día de retiro, en UN solo texto: número de registro, cédula, nombre,
// teléfono, código de retiro o lo que lee el QR (el código). Devuelve los PEDIDOS completos: si el cliente reservó 3
// kits, salen los 3 aunque solo uno coincida, con el resumen (qué pidió, cuánto, si ya pagó/retiró y quién entregó).
export async function GET(req: NextRequest) {
  try {
    const access = await requireReservasAccess()
    if (access instanceof NextResponse) return access
    const { session, db } = access

    const param = parseSearchParam(req.nextUrl.searchParams.get('q'))
    if (!param.ok) return NextResponse.json({ error: param.error }, { status: 400 })

    // El código o el QR es una sola palabra: se compara por su hash. Sin esto "ABC234" no aparece en ningún texto.
    const codigo = param.tokens.length === 1 ? normalizarCodigo(param.tokens[0]) : null
    const where: Prisma.ReservaWhereInput = codigo
      ? { OR: [{ codigo_retiro_hash: hashCodigo(session.businessId, codigo) }, reservasBySearch(param.tokens)] }
      : reservasBySearch(param.tokens)

    const hallazgos = await db.reserva.findMany({ where, select: { id: true, grupo_pedido: true }, orderBy: { id: 'asc' }, take: BUSCAR_LIMIT })
    const grupos = Array.from(new Set(hallazgos.flatMap(h => (h.grupo_pedido ? [h.grupo_pedido] : []))))
    const sueltas = hallazgos.filter(h => !h.grupo_pedido).map(h => h.id)
    const filas = hallazgos.length === 0 ? [] : await db.reserva.findMany({
      where:   { OR: [{ id: { in: sueltas } }, ...(grupos.length ? [{ grupo_pedido: { in: grupos } }] : [])] },
      include: RESERVA_INCLUDE,
      orderBy: { id: 'asc' },
    })

    // Un pedido por tarjeta: las que comparten grupo_pedido van juntas.
    const pedidos = new Map<string, typeof filas>()
    filas.forEach(f => {
      const clave = f.grupo_pedido ?? `solo-${f.id}`
      pedidos.set(clave, [...(pedidos.get(clave) ?? []), f])
    })
    const nombres = new Map(
      (await db.user.findMany({ where: { id: { in: filas.flatMap(f => (f.entregado_por === null ? [] : [f.entregado_por])) } }, select: { id: true, name: true } }))
        .map(u => [u.id, u.name]),
    )
    const resultado = await Promise.all(Array.from(pedidos.values()).map(async rows => ({
      reservas: rows.map(r => ({ ...serializeReserva(r), entregado_por_nombre: r.entregado_por === null ? null : nombres.get(r.entregado_por) ?? null })),
      pedido:   await resumenPedido(session.businessId, rows),
    })))

    return NextResponse.json({ ok: true, pedidos: resultado })
  } catch (err) {
    return handleReservaError(err, 'GET /api/reservas/buscar')
  }
}
