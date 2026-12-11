import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { EventoError, altaSchema, handleEventoError, requireEvento } from '@/lib/evento-admin'
import {
  PATROCINIO_INCLUDE, TX_CON_BLOQUEO, activosDeNivel, exigirActivos, exigirCupo, getPatrocinio, precioPactado, serializePatrocinio, sincronizarActivos,
} from '@/lib/patrocinios'
import { parseSearchParam } from '@/lib/reservas'

interface Ctx { params: { eventoId: string } }

/** Búsqueda híbrida (CLAUDE.md): cada palabra debe aparecer en alguno de los campos. */
function filtroBusqueda(tokens: string[]): Prisma.PatrocinioWhereInput[] {
  return tokens.map(t => {
    const digitos = t.replace(/[^\d]/g, '')
    const numero = /^(?:p200k-?)?(\d{1,9})$/i.exec(t)
    return {
      OR: [
        { empresa: { contains: t } },
        { contacto_nombre: { contains: t } },
        { email: { contains: t } },
        { rif: { contains: t } },
        ...(numero ? [{ id: Number(numero[1]) }] : []),
        ...(digitos.length >= 3 ? [{ telefono: { contains: digitos } }] : []),
      ],
    }
  })
}

export async function GET(req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    const q = new URL(req.url).searchParams.get('q')
    let and: Prisma.PatrocinioWhereInput[] = []
    if (q?.trim()) {
      const parsed = parseSearchParam(q)
      if (!parsed.ok) throw new EventoError(400, parsed.error)
      and = filtroBusqueda(parsed.tokens)
    }
    const filas = await db.patrocinio.findMany({
      where:   { evento_id: evento.id, AND: and },
      include: PATROCINIO_INCLUDE,
      orderBy: { created_at: 'desc' },
      take:    500,
    })
    return NextResponse.json({ ok: true, patrocinios: filas.map(p => serializePatrocinio(p)) })
  } catch (err) {
    return handleEventoError(err, 'GET patrocinios')
  }
}

/** Alta manual (patrocinante que llega por teléfono): entra directo en pendiente_pago. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { session, db, evento } = await requireEvento(params.eventoId)
    const { activo_ids = [], nivel_id = null, precio_usd, ...data } = altaSchema.parse(await req.json())

    const id = await db.$transaction(async tx => {
      const delPaquete = await activosDeNivel(tx, evento.id, nivel_id)
      const sueltos = activo_ids.filter(a => !delPaquete.includes(a))
      await exigirActivos(tx, evento.id, sueltos)
      const precio = await precioPactado(tx, nivel_id, data.modalidad, precio_usd)
      await exigirCupo(tx, evento.id, nivel_id, [...delPaquete, ...sueltos])
      const p = await tx.patrocinio.create({
        data: { ...data, business_id: session.businessId, evento_id: evento.id, nivel_id, precio_usd: precio, estado: 'pendiente_pago' },
      })
      await sincronizarActivos(tx, session.businessId, p.id, delPaquete)
      if (sueltos.length) {
        await tx.patrocinioActivo.createMany({
          data: sueltos.map(activo_id => ({ business_id: session.businessId, patrocinio_id: p.id, activo_id, suelto: true })),
        })
      }
      return p.id
    }, TX_CON_BLOQUEO)

    return NextResponse.json({ ok: true, patrocinio: serializePatrocinio(await getPatrocinio(db, evento.id, id)) }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST patrocinios')
  }
}
