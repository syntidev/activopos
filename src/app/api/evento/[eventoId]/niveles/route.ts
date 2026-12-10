import { NextResponse } from 'next/server'
import { handleEventoError, nivelSchema, requireEvento } from '@/lib/evento-admin'
import { exigirActivos, ocupacion } from '@/lib/patrocinios'

interface Ctx { params: { eventoId: string } }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const [niveles, usados] = await Promise.all([
      db.patrocinioNivel.findMany({
        where:   { evento_id: evento.id },
        include: { activos: { select: { activo_id: true } } },
        orderBy: [{ orden: 'asc' }, { id: 'asc' }],
      }),
      ocupacion(db, evento.id),
    ])
    return NextResponse.json({
      ok: true,
      niveles: niveles.map(({ activos, ...n }) => ({
        ...n,
        precio_temporada_usd: Number(n.precio_temporada_usd),
        precio_mensual_usd:   n.precio_mensual_usd === null ? null : Number(n.precio_mensual_usd),
        activo_ids:           activos.map(a => a.activo_id),
        ocupados:             usados.niveles.get(n.id) ?? 0,
      })),
    })
  } catch (err) {
    return handleEventoError(err, 'GET niveles')
  }
}

export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const { activo_ids, ...data } = nivelSchema.parse(await req.json())
    await exigirActivos(db, evento.id, activo_ids)
    const nivel = await db.patrocinioNivel.create({
      data: {
        ...data,
        business_id: session.businessId,
        evento_id:   evento.id,
        // Las escrituras anidadas no reciben business_id automático (prisma-tenant).
        activos: { create: activo_ids.map(activo_id => ({ business_id: session.businessId, activo_id })) },
      },
    })
    return NextResponse.json({ ok: true, id: nivel.id }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST niveles')
  }
}
