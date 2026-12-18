import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'

const Schema = z.strictObject({ lleva_serial: z.boolean() })

/** Interruptor «Se registra en Kredix con su serial» del editor de producto (admin). */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const p = await prisma.product.findFirst({ where: { id: Number(params.id) || 0, business_id: a.session.businessId }, select: { id: true, lleva_serial: true } })
    return p ? NextResponse.json({ ok: true, ...p }) : NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })
  } catch (e) { return respuestaError(e) }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const body = Schema.parse(await req.json())
    const r = await prisma.product.updateMany({ where: { id: Number(params.id) || 0, business_id: a.session.businessId }, data: { lleva_serial: body.lleva_serial } })
    return r.count === 1 ? NextResponse.json({ ok: true, lleva_serial: body.lleva_serial }) : NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })
  } catch (e) { return respuestaError(e) }
}
