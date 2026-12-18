import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { obtenerDeKredix } from '@/lib/kredix/clientes'

/** Ficha del cliente en Kredix (saldo, mora). Si Kredix lo fusionó, los clientes locales vinculados pasan al sobreviviente. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
    const r = await obtenerDeKredix(a.session.businessId, id)
    if ('error' in r) return NextResponse.json({ error: r.error, conectado: r.status !== 503 }, { status: r.status })
    if (r.cliente.fusionado_desde) {
      await prisma.client.updateMany({ where: { business_id: a.session.businessId, kredix_cliente_id: r.cliente.fusionado_desde }, data: { kredix_cliente_id: r.cliente.id } })
    }
    return NextResponse.json({ ok: true, cliente: r.cliente })
  } catch (e) { return respuestaError(e) }
}
