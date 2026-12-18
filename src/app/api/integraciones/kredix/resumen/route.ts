import { NextResponse } from 'next/server'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { contarProblemas } from '@/lib/kredix/envios'

/** Aviso del Escritorio (admin): envíos a Kredix en error o rechazados. */
export async function GET() {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    return NextResponse.json({ ok: true, ...(await contarProblemas(a.session.businessId)) })
  } catch (e) { return respuestaError(e) }
}
