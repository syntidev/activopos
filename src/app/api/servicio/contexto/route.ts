import { NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { contextoServicio, puedeUsarServicio } from '@/lib/servicio/server'

/**
 * GET /api/servicio/contexto — lo que el motor de tips (el asistente) necesita en /mesero y en el Modo Caja: si sale para este
 * usuario, los ajustes, los rituales activos del negocio, el tipo de cada producto (plato fuerte, postre, bebida) y los
 * productos REALES que se pueden sugerir (más vendidos, nunca agotados). Solo lectura; business_id de la sesión.
 */
export async function GET(): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!puedeUsarServicio(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  return NextResponse.json(await contextoServicio(session.businessId, session.userId), { headers: { 'Cache-Control': 'no-store' } })
}
