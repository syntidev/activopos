import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { businessDateKey } from '@/lib/business-day'
import { metricasEquipo, semanaDelEquipo } from '@/lib/servicio/equipo'
import { diasDeSemana, lunesDe, lunesSemanaPasada } from '@/lib/servicio/semana'
import { puedeUsarServicio } from '@/lib/servicio/server'
import { asistenteDe } from '@/lib/servicio/momentos'
import type { MiTurnoDTO } from '@/types/servicio'

/**
 * GET /api/servicio/mi-turno?periodo=hoy|semana — "Mi turno" de quien pide (mesero, cajero o el propio dueño).
 * user_id y business_id SIEMPRE de la sesión: no hay parámetro para pedir a otra persona, así que nadie ve los números de
 * otro. De los demás solo llega el nombre en un reconocimiento (sin su número), y solo si el dueño los muestra al equipo.
 * Datos internos únicamente (lib/servicio/equipo.ts): nada de reseñas de Google.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!puedeUsarServicio(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

  const periodo: MiTurnoDTO['periodo'] = req.nextUrl.searchParams.get('periodo') === 'semana' ? 'semana' : 'hoy'
  const hoy = businessDateKey()
  const desde = periodo === 'hoy' ? hoy : lunesDe(hoy)
  const hasta = periodo === 'hoy' ? hoy : diasDeSemana(desde).hasta

  const semana = lunesSemanaPasada(hoy)
  const [[yo], equipo] = await Promise.all([
    metricasEquipo(session.businessId, desde, hasta, session.userId),
    semanaDelEquipo(session.businessId, semana),
  ])
  const visibles = equipo.ajustes.equipo_reconocimientos
  // Del resto del equipo solo el nombre y el título: el detalle (su número) es solo de la propia persona.
  const lista = !visibles ? [] : equipo.reconocimientos.map(r => (
    r.user_id === session.userId ? r : { ...r, detalle: null }
  ))

  const body: MiTurnoDTO = { periodo, desde, hasta, yo, reconocimientos: { semana, visibles, lista }, asistente: asistenteDe(equipo.ajustes) }
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
}
