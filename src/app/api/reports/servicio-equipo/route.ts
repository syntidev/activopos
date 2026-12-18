import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { businessDateKey } from '@/lib/business-day'
import { asegurarResumenSemanal, semanaDelEquipo } from '@/lib/servicio/equipo'
import { diasDeSemana, esDia, lunesDe } from '@/lib/servicio/semana'
import { esDueno } from '@/lib/servicio/server'
import type { DesempenoEquipoDTO, MetricasPersona } from '@/types/servicio'

/**
 * GET /api/reports/servicio-equipo?semana=YYYY-MM-DD[&formato=csv] — Equipo › Desempeño del servicio. SOLO el dueño
 * (admin / super_admin; el middleware ya corta /api/reports al cajero y al mesero). Una semana de lunes a domingo (cualquier
 * día de esa semana sirve; por defecto, la actual): métricas por persona y reconocimientos. `formato=csv` lo exporta.
 * Base del incentivo del personal: solo datos internos y, para el ranking, solo lo verificable (opinión privada, rituales que
 * el cliente confirmó, venta sugerida cobrada, postres vendidos); lo marcado va aparte, informativo. Nunca Google.
 */
const ROL: Record<string, string> = { admin: 'Administrador', super_admin: 'Administrador', cashier: 'Cajero', mesero: 'Mesero' }
const n2 = (x: number): string => x.toFixed(2)
const celda = (v: string | number): string => {
  const t = String(v)
  return /[",;\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

/**
 * CSV de incentivos: primero lo VERIFICADO (lo único que debe pagar un incentivo) y al final lo marcado por la persona,
 * rotulado como informativo.
 */
function csv(d: DesempenoEquipoDTO): string {
  const cab = [
    'Semana', 'Persona', 'Rol',
    'Opinión interna promedio', 'Opiniones', 'Rituales confirmados por clientes', 'Rituales que el cliente no notó',
    'Sugerencias cobradas', 'Generado por sugerencias USD', 'Generado por sugerencias Bs', 'Mesas con postre vendido',
    'Mesas con bebida vendida', 'Mesas perfectas', 'Mesas atendidas', 'Vendido neto USD', 'Vendido neto Bs',
    'Ticket promedio USD', 'Ticket promedio Bs', 'Reconocimientos',
    'Rituales marcados Hecho (informativo)', 'Rituales marcados Ahora no (informativo)', 'Sugerencias mostradas (informativo)',
    'Sugerencias agregadas con el toque (informativo)',
  ]
  const filas = d.personas.map((p: MetricasPersona) => [
    d.semana, p.nombre, ROL[p.rol] ?? p.rol,
    p.opinion.promedio === null ? '' : n2(p.opinion.promedio), p.opinion.cantidad, p.verificado.confirmados, p.verificado.negados,
    p.sugerencias.cobradas, n2(p.sugerencias.generado.usd), n2(p.sugerencias.generado.bs), p.postres,
    p.bebidas, p.mesas_perfectas, p.mesas, n2(p.vendido.usd), n2(p.vendido.bs),
    p.ticket ? n2(p.ticket.usd) : '', p.ticket ? n2(p.ticket.bs) : '',
    d.reconocimientos.filter(r => r.user_id === p.user_id).map(r => r.titulo).join(' / '),
    p.rituales.hechos, p.rituales.ahora_no, p.sugerencias.mostradas, p.sugerencias.agregadas,
  ])
  return '\uFEFF' + [cab, ...filas].map(f => f.map(celda).join(';')).join('\r\n') + '\r\n'
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!esDueno(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  const businessId = session.businessId

  const q = req.nextUrl.searchParams
  const dia = q.get('semana')
  if (dia !== null && !esDia(dia)) return NextResponse.json({ error: 'Semana inválida (YYYY-MM-DD)' }, { status: 400 })
  const semana = lunesDe(dia ?? businessDateKey())
  const { desde, hasta } = diasDeSemana(semana)

  void asegurarResumenSemanal(businessId)
  const { personas, reconocimientos } = await semanaDelEquipo(businessId, semana)
  const body: DesempenoEquipoDTO = { semana, desde, hasta, personas, reconocimientos }

  if (q.get('formato') === 'csv') {
    return new NextResponse(csv(body), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="desempeno-servicio-${semana}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  }
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
}
