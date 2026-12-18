import { NextResponse } from 'next/server'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { kredixEnv } from '@/lib/kredix/config'
import { reglasCredito } from '@/lib/kredix/clientes'

/** «Probar conexión»: GET /reglas-credito firmado. Solo admin. */
export async function POST() {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    if (!kredixEnv()) return NextResponse.json({ ok: false, conectado: false, mensaje: 'Falta configurar Kredix en el servidor (KREDIX_BASE_URL y KREDIX_HMAC_SECRET).' })
    const r = await reglasCredito(a.session.businessId, true)
    return NextResponse.json({ ok: r.conectado, conectado: r.conectado, mensaje: r.conectado ? 'Conectado con Kredix.' : (r.mensaje ?? 'Kredix no respondió.'), reglas: r.reglas })
  } catch (e) { return respuestaError(e) }
}
