import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { firmarOpinion, readOpinionSettings, rutaOpinion, venceOpinion } from '@/lib/opinion'
import { marcaTicket } from '@/lib/marca-ticket'
import { opinionTokenUserLimiter } from '@/lib/rate-limit'
import type { OpinionPublica } from '@/types/opinion'

/**
 * GET /api/opinion/token?sale=<id> | ?draft=<id> — token de "Pásale la tableta" para una venta YA COBRADA del negocio.
 *   sale  = la venta (panel de éxito del cobro).
 *   draft = la cuenta del Modo Caja/mesero que se acaba de cobrar (la tableta solo conoce el borrador, que muere al cobrar).
 * Entran admin, cajero y mesero (middleware: MESERO_ALLOWED). 404 si el ajuste está apagado o la venta no existe/no está
 * cobrada; 409 si ya opinó; 410 si pasaron los 7 días.
 *
 * Cajero y mesero (la opinión cuenta para quien atendió: nadie debe poder pedirla para cualquier venta y calificarse solo):
 *   - solo una venta en la que participó (la atendió o la cobró) y cobrada hace ≤ 15 min (VENTANA_EQUIPO_MS);
 *   - el mesero solo por `draft`; el cajero también por `sale` (su panel de éxito del cobro), con la misma regla;
 *   - 30 pedidos por hora por usuario (429). Fuera de eso → 404, sin decir si la venta existe.
 * El admin pide el token de cualquier venta del negocio en sus 7 días (QR del ticket, reimpresión).
 */
const ROLES = new Set(['super_admin', 'admin', 'cashier', 'mesero'])
const DUENO = new Set(['super_admin', 'admin'])
const VENTANA_EQUIPO_MS = 15 * 60_000
const id = (v: string | null): number | null => (v && /^\d{1,10}$/.test(v) ? Number(v) : null)
const NO_DISPONIBLE = { error: 'La cuenta aún no está cobrada' }

export async function GET(req: NextRequest) {
  try {
    const { session, db } = await getAuthenticatedTenant()
    if (!ROLES.has(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const saleId = id(req.nextUrl.searchParams.get('sale'))
    const draftId = id(req.nextUrl.searchParams.get('draft'))
    if (!saleId && !draftId) return NextResponse.json({ error: 'Falta la venta' }, { status: 400 })
    const dueno = DUENO.has(session.role)
    if (saleId && session.role === 'mesero') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
    if (!dueno) {
      try {
        await opinionTokenUserLimiter.consume(`${session.businessId}:${session.userId}`)
      } catch {
        return NextResponse.json({ error: 'Demasiados intentos. Espera un momento.' }, { status: 429 })
      }
    }

    const business = await db.business.findUnique({
      where: { id: session.businessId }, select: { settings: true, name: true, logo_path: true, catalog_slug: true, catalog_active: true },
    })
    const ajustes = readOpinionSettings(business?.settings)
    if (!business || !ajustes.activo) return NextResponse.json({ error: 'La opinión del cliente está apagada' }, { status: 404 })

    // business_id inyectado por el tenant layer. Con draft: SOLO la venta nacida de esa cuenta (atencion_draft_id); nunca por
    // id de venta, que podría coincidir con el de una venta vieja. Cajero/mesero: solo ventas suyas de los últimos 15 min.
    const equipo = dueno ? {} : {
      OR:      [{ atendio_id: session.userId }, { cashier_id: session.userId }],
      sold_at: { gte: new Date(Date.now() - VENTANA_EQUIPO_MS) },
    }
    const venta = await db.sale.findFirst({
      where:   { ...(saleId ? { id: saleId } : { atencion_draft_id: draftId as number }), ...equipo },
      select:  { id: true, status: true, sold_at: true, opinion: { select: { id: true } } },
      orderBy: { id: 'desc' },
    })
    if (!venta || (venta.status !== 'paid' && venta.status !== 'partial_return')) {
      return NextResponse.json(NO_DISPONIBLE, { status: 404 })
    }
    if (venta.opinion) return NextResponse.json({ error: 'Este cliente ya opinó' }, { status: 409 })
    const vence = venceOpinion(venta.sold_at)
    if (vence.getTime() < Date.now()) return NextResponse.json({ error: 'Pasaron más de 7 días de esta venta' }, { status: 410 })

    const token = firmarOpinion(venta.id, vence, 'tableta')
    const publica: OpinionPublica = { negocio: business.name, logo_url: marcaTicket(business, session.businessId).logoUrl, google_url: ajustes.google_url }
    return NextResponse.json({ ok: true, token, path: rutaOpinion(token), publica })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
