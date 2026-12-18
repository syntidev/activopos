import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { kredixEnv, puedeVenderCredito } from '@/lib/kredix/config'
import type { KredixCobroContexto } from '@/types/kredix'

const ids = (v: string | null): number[] => (v ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 200)

/** Lo que el cobro necesita para el panel Kredix: qué productos del ticket llevan serial y el cliente local con su vínculo. */
export async function GET(req: NextRequest) {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const bid = a.session.businessId
    const productIds = ids(req.nextUrl.searchParams.get('product_ids'))
    const clientId = Number(req.nextUrl.searchParams.get('client_id') ?? '')
    const [serial, cliente] = await Promise.all([
      productIds.length > 0 ? prisma.product.findMany({ where: { id: { in: productIds }, business_id: bid, lleva_serial: true }, select: { id: true } }) : Promise.resolve([]),
      Number.isInteger(clientId) && clientId > 0
        ? prisma.client.findFirst({ where: { id: clientId, business_id: bid }, select: { id: true, name: true, cedula: true, phone: true, kredix_cliente_id: true } })
        : Promise.resolve(null),
    ])
    const ctx: KredixCobroContexto = {
      configurado: kredixEnv() !== null,
      puede_credito: puedeVenderCredito(a.session.role, a.settings),
      productos_serial: serial.map(p => p.id),
      cliente,
    }
    return NextResponse.json({ ok: true, ...ctx })
  } catch (e) { return respuestaError(e) }
}
