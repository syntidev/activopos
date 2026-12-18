import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { kredixEnv, puedeVenderCredito } from '@/lib/kredix/config'
import type { KredixCobroContexto, KredixLineaVenta } from '@/types/kredix'

const ids = (v: string | null): number[] => (v ?? '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 200)
const id = (v: string | null): number | null => { const n = Number(v ?? ''); return Number.isInteger(n) && n > 0 ? n : null }

/**
 * Lo que el cobro necesita para el panel Kredix: qué productos llevan serial por defecto y el cliente local con su vínculo.
 * Cobro de un documento ya creado (`sale_id`: mesa/venta pendiente; `order_id`: pedido del catálogo): devuelve además sus líneas en
 * el orden del servidor (por id), que es el `indice` con que el cobro manda la casilla «Lleva serial», y su cliente si no se pasa otro.
 */
export async function GET(req: NextRequest) {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const bid = a.session.businessId
    const sp = req.nextUrl.searchParams
    const saleId = id(sp.get('sale_id'))
    const orderId = id(sp.get('order_id'))
    let clientId = id(sp.get('client_id'))
    let lineas: KredixLineaVenta[] | undefined
    if (saleId) {
      const v = await prisma.sale.findFirst({
        where: { id: saleId, business_id: bid },
        select: { client_id: true, items: { select: { product_id: true, product_name: true, quantity: true }, orderBy: { id: 'asc' } } },
      })
      if (!v) return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 })
      lineas = v.items.map(i => ({ product_id: i.product_id, name: i.product_name, qty: Number(i.quantity) }))
      clientId ??= v.client_id
    } else if (orderId) {
      const o = await prisma.order.findFirst({
        where: { id: orderId, business_id: bid },
        select: {
          client_id: true,
          items: { where: { OR: [{ kds_status: null }, { kds_status: { not: 'void' } }] }, select: { product_id: true, product_name: true, quantity: true }, orderBy: { id: 'asc' } },
        },
      })
      if (!o) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })
      lineas = o.items.map(i => ({ product_id: i.product_id, name: i.product_name, qty: Number(i.quantity) }))
      clientId ??= o.client_id
    }
    const productIds = lineas ? Array.from(new Set(lineas.map(l => l.product_id))) : ids(sp.get('product_ids'))
    const [serial, cliente] = await Promise.all([
      productIds.length > 0 ? prisma.product.findMany({ where: { id: { in: productIds }, business_id: bid, lleva_serial: true }, select: { id: true } }) : Promise.resolve([]),
      clientId
        ? prisma.client.findFirst({ where: { id: clientId, business_id: bid }, select: { id: true, name: true, cedula: true, phone: true, kredix_cliente_id: true } })
        : Promise.resolve(null),
    ])
    const ctx: KredixCobroContexto = {
      configurado: kredixEnv() !== null,
      puede_credito: puedeVenderCredito(a.session.role, a.settings),
      mora_sugerida: a.settings.mora_sugerida,
      productos_serial: serial.map(p => p.id),
      cliente,
      ...(lineas ? { lineas } : {}),
    }
    return NextResponse.json({ ok: true, ...ctx })
  } catch (e) { return respuestaError(e) }
}
