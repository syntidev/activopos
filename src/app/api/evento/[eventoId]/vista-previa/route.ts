import { NextResponse } from 'next/server'
import { handleEventoError, requireEvento } from '@/lib/evento-admin'
import { eventoDomain } from '@/lib/evento'
import { VISTA_PREVIA_PARAM, firmarVistaPrevia } from '@/lib/evento-preview'
import { siteOrigin } from '@/lib/og/site-url'
import { prisma } from '@/lib/prisma'

interface Ctx { params: { eventoId: string } }

/** Enlace de vista previa (7 días): muestra la landing completa aunque la antesala esté encendida. Crear uno nuevo NO revoca los anteriores. */
export async function POST(_req: Request, { params }: Ctx) {
  try {
    const { evento, session } = await requireEvento(params.eventoId)
    const negocio = await prisma.business.findUnique({ where: { id: session.businessId }, select: { catalog_slug: true } })
    if (!negocio?.catalog_slug) return NextResponse.json({ error: 'El negocio no tiene catálogo público' }, { status: 422 })
    const { token, expira } = firmarVistaPrevia(evento.id, evento.preview_version)
    const dominio = eventoDomain(negocio.catalog_slug)
    const base = dominio ? `https://${dominio.host}/` : `${siteOrigin()}/evento/${negocio.catalog_slug}`
    return NextResponse.json({ ok: true, url: `${base}?${VISTA_PREVIA_PARAM}=${token}`, expira: new Date(expira).toISOString() }, { status: 201 })
  } catch (err) {
    return handleEventoError(err, 'POST vista-previa')
  }
}

/** Revoca TODOS los enlaces de vista previa de este evento. */
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const { db, evento } = await requireEvento(params.eventoId)
    await db.evento.update({ where: { id: evento.id }, data: { preview_version: { increment: 1 } } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleEventoError(err, 'DELETE vista-previa')
  }
}
