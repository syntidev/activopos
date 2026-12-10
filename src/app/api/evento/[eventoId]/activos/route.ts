import { NextResponse } from 'next/server'
import { activoSchema, exigirUbicacion, handleEventoError, requireEvento } from '@/lib/evento-admin'
import { ocupacion } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string } }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const [activos, usados] = await Promise.all([
      db.activoPatrocinio.findMany({ where: { evento_id: evento.id }, orderBy: [{ orden: 'asc' }, { id: 'asc' }] }),
      ocupacion(db, evento.id),
    ])
    return NextResponse.json({
      ok: true,
      activos: activos.map(a => ({ ...a, precio_usd: Number(a.precio_usd), ocupados: usados.activos.get(a.id) ?? 0 })),
    })
  } catch (err) {
    return handleEventoError(err, 'GET activos')
  }
}

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const data = activoSchema.parse(await req.json())
    exigirUbicacion(data.tipo, data.ubicacion)
    const activo = await db.activoPatrocinio.create({ data: { ...data, business_id: session.businessId, evento_id: evento.id } })
    return NextResponse.json({ ok: true, activo: { ...activo, precio_usd: Number(activo.precio_usd), ocupados: 0 } }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST activos')
  }
}
