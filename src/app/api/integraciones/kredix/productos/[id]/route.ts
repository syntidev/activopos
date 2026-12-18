import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'

/** Valor guardado de «Lleva serial (garantía)» para el editor de producto (admin). Se guarda con el PATCH de /api/products/[id]. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const p = await prisma.product.findFirst({ where: { id: Number(params.id) || 0, business_id: a.session.businessId }, select: { id: true, lleva_serial: true } })
    return p ? NextResponse.json({ ok: true, ...p }) : NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })
  } catch (e) { return respuestaError(e) }
}
