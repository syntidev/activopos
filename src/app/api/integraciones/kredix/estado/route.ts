import { NextResponse } from 'next/server'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { kredixEnv, puedeVenderCredito } from '@/lib/kredix/config'

/** Estado del puente para la sesión: 404 si el negocio no tiene el módulo (así la UI sabe que no existe). */
export async function GET() {
  try {
    const a = await requireKredixAccess({ cajero: true })
    if (a instanceof NextResponse) return a
    return NextResponse.json({ ok: true, configurado: kredixEnv() !== null, puede_credito: puedeVenderCredito(a.session.role, a.settings) })
  } catch (e) { return respuestaError(e) }
}
