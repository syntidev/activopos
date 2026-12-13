import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { eventoDomain } from '@/lib/evento'
import { VISTA_PREVIA_PARAM, firmarVistaPrevia } from '@/lib/evento-preview'
import { siteOrigin } from '@/lib/og/site-url'
import { handleReservaError, requireReservasAccess } from '@/lib/reservas'

/**
 * Enlace de vista previa del KIT apagado (Configuración › Kit 200K). Es el mismo token firmado del sitio del evento (7 días,
 * revocable con preview_version), así que revocar aquí o en Evento › Sitio invalida los dos. business_id sale de la sesión.
 */
async function eventoDelNegocio(businessId: number) {
  return prisma.evento.findFirst({ where: { business_id: businessId, activo: true }, orderBy: { edicion: 'desc' }, select: { id: true, preview_version: true } })
}

export async function POST() {
  try {
    const access = await requireReservasAccess()
    if (access instanceof NextResponse) return access
    const { session } = access
    if (session.role !== 'admin' && session.role !== 'super_admin') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const [negocio, evento] = await Promise.all([
      prisma.business.findUnique({ where: { id: session.businessId }, select: { catalog_slug: true } }),
      eventoDelNegocio(session.businessId),
    ])
    if (!negocio?.catalog_slug) return NextResponse.json({ error: 'El negocio no tiene catálogo público' }, { status: 422 })
    if (!evento) return NextResponse.json({ error: 'El negocio no tiene un evento activo: la vista previa se firma con él' }, { status: 422 })

    const { token, expira } = firmarVistaPrevia(evento.id, evento.preview_version)
    const dominio = eventoDomain(negocio.catalog_slug)
    const base = dominio ? `https://${dominio.host}/kit` : `${siteOrigin()}/evento/${negocio.catalog_slug}/kit`
    return NextResponse.json({ ok: true, url: `${base}?${VISTA_PREVIA_PARAM}=${token}`, expira: new Date(expira).toISOString() }, { status: 201 })
  } catch (err) {
    return handleReservaError(err, 'POST /api/config/kit200k/vista-previa')
  }
}

/** Revoca TODOS los enlaces de vista previa del evento (kit y sitio). */
export async function DELETE() {
  try {
    const access = await requireReservasAccess()
    if (access instanceof NextResponse) return access
    const { session } = access
    if (session.role !== 'admin' && session.role !== 'super_admin') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const evento = await eventoDelNegocio(session.businessId)
    if (!evento) return NextResponse.json({ error: 'El negocio no tiene un evento activo' }, { status: 422 })
    await prisma.evento.update({ where: { id: evento.id }, data: { preview_version: { increment: 1 } } })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleReservaError(err, 'DELETE /api/config/kit200k/vista-previa')
  }
}
