import { NextRequest, NextResponse } from 'next/server'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { listarEnvios } from '@/lib/kredix/envios'

/** Bandeja de envíos a Kredix (admin): ?estado=pendiente|enviado|error|rechazado & ?q= */
export async function GET(req: NextRequest) {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const p = req.nextUrl.searchParams
    return NextResponse.json({ ok: true, envios: await listarEnvios(a.session.businessId, { estado: p.get('estado'), q: p.get('q') }) })
  } catch (e) { return respuestaError(e) }
}
