import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { obtenerDeKredix, vincularClienteLocal } from '@/lib/kredix/clientes'

const Schema = z.strictObject({ kredix_cliente_id: z.number().int().positive(), client_id: z.number().int().positive().optional() })

/**
 * Vincula un cliente de Kredix con el cliente local (el del ticket o, si no hay, el de la misma cédula o uno nuevo) y refresca
 * nombre/cédula/teléfono locales con lo de Kredix. Respeta fusionado_desde.
 */
export async function POST(req: NextRequest) {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const body = Schema.parse(await req.json())
    const r = await obtenerDeKredix(a.session.businessId, body.kredix_cliente_id)
    if ('error' in r) return NextResponse.json({ error: r.error }, { status: r.status })
    const local = await vincularClienteLocal(a.session.businessId, r.cliente, body.client_id)
    if (!local) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })
    return NextResponse.json({ ok: true, kredix: r.cliente, cliente: local })
  } catch (e) { return respuestaError(e) }
}
