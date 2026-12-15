import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { businessOffsetHours } from '@/lib/business-day'
import { netByProduct, netQtyByProductNearMinute } from '@/lib/sales-returns'
import {
  FAVORITOS_DIAS, FAVORITOS_FRANJA_MIN, componerFavoritos, masVendidosSegunHora, minutoDelDiaNegocio,
  ordenarFijados, rankingPorCantidad, readFavoritosModo, readFavoritosOrden,
} from '@/lib/pos-favoritos'
import type { FavoritosResponse } from '@/types/pos-favoritos'

/**
 * GET /api/pos/favoritos — ids de la pestaña "Favoritos" del POS (clásico y Modo Caja), ya ordenados, con su motivo.
 * Aplica settings.pos_favoritos_modo (lib/pos-favoritos.ts). Solo productos activos y disponibles en el POS
 * (is_available); los agotados SÍ salen (el POS los muestra atenuados). Ventas netas de lib/sales-returns.
 * `?ahora=<epoch ms>` (opcional): reloj del POS, decide SOLO la hora del día de la franja "según la hora"; los 30 días
 * siempre se cuentan desde el reloj del servidor. business_id siempre de la sesión.
 */
const AHORA_RE = /^\d{10,14}$/

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const { session, db } = await getAuthenticatedTenant()
    const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true } })
    if (!business) return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })

    const modo  = readFavoritosModo(business.settings)
    const orden = readFavoritosOrden(business.settings)

    const ahoraParam = req.nextUrl.searchParams.get('ahora')
    const reloj = ahoraParam && AHORA_RE.test(ahoraParam) ? new Date(Number(ahoraParam)) : new Date()
    const desde = new Date(Date.now() - FAVORITOS_DIAS * 24 * 60 * 60 * 1000)
    const minuto = minutoDelDiaNegocio(reloj, businessOffsetHours(reloj))

    const [visibles, mes, franja] = await Promise.all([
      db.product.findMany({
        where:  { active: true, is_available: true }, // business_id inyectado por el tenant layer
        select: { id: true, name: true, is_favorite: true },
      }),
      modo === 'manual' ? Promise.resolve(null) : netByProduct(session.businessId, desde),
      modo === 'manual' ? Promise.resolve(null) : netQtyByProductNearMinute(session.businessId, desde, minuto, FAVORITOS_FRANJA_MIN),
    ])

    const permitidos = new Set(visibles.map(p => p.id))
    const fijados = modo === 'automatico' ? [] : ordenarFijados(visibles.filter(p => p.is_favorite), orden)
    const auto = mes && franja
      ? masVendidosSegunHora(
          rankingPorCantidad(franja, permitidos),
          rankingPorCantidad(new Map(Array.from(mes.entries()).map(([id, d]) => [id, d.netQty])), permitidos),
        )
      : []

    const body: FavoritosResponse = { ok: true, modo, items: componerFavoritos(modo, fijados, auto) }
    return NextResponse.json(body, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
