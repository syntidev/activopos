import { NextResponse } from 'next/server'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { enviosDeVenta } from '@/lib/kredix/envios'

/** Envíos a Kredix de UNA venta (badge de la ficha de la venta en Historial). */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
    return NextResponse.json({ ok: true, envios: await enviosDeVenta(a.session.businessId, id) })
  } catch (e) { return respuestaError(e) }
}
