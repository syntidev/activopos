import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'

/** Acción masiva de Productos: marcas con cuántos productos llevan serial; marcar/quitar «lleva serial» a toda una marca (admin). */
export async function GET() {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const bid = a.session.businessId
    const [marcas, conteo] = await Promise.all([
      prisma.brand.findMany({ where: { business_id: bid }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      prisma.product.groupBy({ by: ['brand_id', 'lleva_serial'], where: { business_id: bid, active: true, brand_id: { not: null } }, _count: { _all: true } }),
    ])
    return NextResponse.json({
      ok: true,
      marcas: marcas.map(m => ({
        id: m.id, name: m.name,
        total: conteo.filter(c => c.brand_id === m.id).reduce((s, c) => s + c._count._all, 0),
        con_serial: conteo.find(c => c.brand_id === m.id && c.lleva_serial)?._count._all ?? 0,
      })).filter(m => m.total > 0),
    })
  } catch (e) { return respuestaError(e) }
}

const Schema = z.strictObject({ brand_id: z.number().int().positive(), lleva_serial: z.boolean() })

export async function POST(req: NextRequest) {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const body = Schema.parse(await req.json())
    const marca = await prisma.brand.findFirst({ where: { id: body.brand_id, business_id: a.session.businessId }, select: { id: true } })
    if (!marca) return NextResponse.json({ error: 'Marca no encontrada' }, { status: 404 })
    const r = await prisma.product.updateMany({ where: { business_id: a.session.businessId, brand_id: body.brand_id, active: true }, data: { lleva_serial: body.lleva_serial } })
    return NextResponse.json({ ok: true, actualizados: r.count })
  } catch (e) { return respuestaError(e) }
}
