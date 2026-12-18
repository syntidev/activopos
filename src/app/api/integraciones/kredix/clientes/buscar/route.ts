import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { buscarEnKredix } from '@/lib/kredix/clientes'

/** Búsqueda híbrida en Kredix (un solo input: nombre, cédula o teléfono). Marca cuáles ya están vinculados a un cliente local. */
export async function GET(req: NextRequest) {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const q = (req.nextUrl.searchParams.get('q') ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 60)
    if (q.length < 2) return NextResponse.json({ ok: true, conectado: true, clientes: [] })
    const lista = await buscarEnKredix(a.session.businessId, q)
    if (lista === null) return NextResponse.json({ ok: true, conectado: false, clientes: [] })
    const locales = lista.length > 0
      ? await prisma.client.findMany({ where: { business_id: a.session.businessId, kredix_cliente_id: { in: lista.map(c => c.id) } }, select: { id: true, kredix_cliente_id: true } })
      : []
    const local = new Map(locales.map(l => [l.kredix_cliente_id, l.id]))
    return NextResponse.json({ ok: true, conectado: true, clientes: lista.map(c => ({ ...c, client_id_local: local.get(c.id) ?? null })) })
  } catch (e) { return respuestaError(e) }
}
