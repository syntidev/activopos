import { NextResponse } from 'next/server'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { reglasCredito } from '@/lib/kredix/clientes'

/** Frecuencias, plazos sugeridos por monto y modalidades de Kredix (caché 10 min). Si Kredix no responde, valores por defecto. */
export async function GET() {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    const r = await reglasCredito(a.session.businessId)
    return NextResponse.json({ ok: true, ...r, modalidad_defecto: a.settings.modalidad })
  } catch (e) { return respuestaError(e) }
}
