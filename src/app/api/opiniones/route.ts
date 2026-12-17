import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { businessDateKey, fromBound, shiftDateKey, toBoundExclusive } from '@/lib/business-day'
import { chipsValidos, turnoDe } from '@/lib/opinion'
import { OPINION_CHIPS, type OpinionChip, type OpinionesResumen, type OpinionFila, type Turno } from '@/types/opinion'

/**
 * GET /api/opiniones?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&turno=manana|tarde|noche&atendio=<userId>
 * Panel del dueño (Reportes › Opiniones): promedio, distribución, tendencia por día, chips y comentarios. SOLO admin:
 * cajero y mesero reciben 403 (la opinión es dato interno del equipo; nunca una cuota ni un ranking público).
 * Por defecto, los últimos 30 días del negocio. Máximo 500 comentarios en la lista (los más recientes).
 */
const DIA = /^\d{4}-\d{2}-\d{2}$/
const TURNOS: readonly Turno[] = ['manana', 'tarde', 'noche']
const MAX_FILAS = 500

export async function GET(req: NextRequest) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (session.role !== 'admin' && session.role !== 'super_admin') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const q = req.nextUrl.searchParams
    const hoy = businessDateKey()
    const hasta = DIA.test(q.get('hasta') ?? '') ? q.get('hasta') as string : hoy
    const desde = DIA.test(q.get('desde') ?? '') ? q.get('desde') as string : shiftDateKey(hasta, -29)
    if (desde > hasta) return NextResponse.json({ error: 'La fecha inicial va después de la final' }, { status: 400 })
    const turnoQ = q.get('turno')
    const turno = TURNOS.includes(turnoQ as Turno) ? turnoQ as Turno : null
    const atendioQ = q.get('atendio')
    const atendio = atendioQ && /^\d{1,10}$/.test(atendioQ) ? Number(atendioQ) : null

    // business_id inyectado por el tenant layer.
    const rows = await db.customerFeedback.findMany({
      where:   { created_at: { gte: fromBound(desde), lt: toBoundExclusive(hasta) } },
      select:  { id: true, rating: true, comentario: true, chips: true, mesa: true, atendio_id: true, origen: true, created_at: true, sale: { select: { ticket_number: true } } },
      orderBy: { created_at: 'desc' },
    })

    // Quienes atendieron en el rango (alimenta el filtro por mesero; se calcula antes de filtrar): solo usuarios del negocio.
    const ids = Array.from(new Set(rows.map(r => r.atendio_id).filter((x): x is number => x !== null)))
    const users = ids.length > 0 ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []
    const nombre = new Map(users.map(u => [u.id, u.name]))

    const filas: OpinionFila[] = rows
      .map(r => ({
        id: r.id, rating: r.rating, comentario: r.comentario, chips: chipsValidos(r.chips), mesa: r.mesa,
        atendio: r.atendio_id !== null ? nombre.get(r.atendio_id) ?? null : null, ticket: r.sale.ticket_number,
        origen: r.origen === 'tableta' ? 'tableta' as const : 'qr' as const, created_at: r.created_at.toISOString(), turno: turnoDe(r.created_at),
      }))
      .filter((f, i) => (!turno || f.turno === turno) && (!atendio || rows[i].atendio_id === atendio))

    const distribucion: OpinionesResumen['distribucion'] = [0, 0, 0, 0, 0]
    const chips = Object.fromEntries(OPINION_CHIPS.map(c => [c, 0])) as Record<OpinionChip, number>
    const porDia = new Map<string, { suma: number; total: number }>()
    for (const f of filas) {
      distribucion[f.rating - 1] += 1
      for (const c of f.chips) chips[c] += 1
      const dia = businessDateKey(new Date(f.created_at))
      const d = porDia.get(dia) ?? { suma: 0, total: 0 }
      d.suma += f.rating; d.total += 1
      porDia.set(dia, d)
    }
    const suma = filas.reduce((a, f) => a + f.rating, 0)
    const tendencia: OpinionesResumen['tendencia'] = []
    for (let dia = desde; dia <= hasta; dia = shiftDateKey(dia, 1)) {
      const d = porDia.get(dia)
      tendencia.push({ dia, promedio: d ? Math.round((d.suma / d.total) * 10) / 10 : 0, total: d?.total ?? 0 })
      if (tendencia.length > 366) break
    }

    const resumen: OpinionesResumen = {
      total: filas.length,
      promedio: filas.length > 0 ? Math.round((suma / filas.length) * 10) / 10 : null,
      distribucion, tendencia, chips,
      filas: filas.slice(0, MAX_FILAS),
      personal: users.map(u => ({ id: u.id, nombre: u.name })).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    }
    return NextResponse.json({ ok: true, desde, hasta, ...resumen })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
