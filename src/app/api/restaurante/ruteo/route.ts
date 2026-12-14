import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { loadRouting, routingSchema, setRouting } from '@/lib/restaurante-kds'
import type { RoutingDTO } from '@/types/restaurante'
import { badRequest, handleRestauranteError, readJson, requireRestauranteAccess } from '@/lib/restaurante-server'

/** El ruteo + si el negocio vende con la plantilla Carta (ahí una categoría sin "Hay que prepararlo" deja los pedidos fuera de la cocina). */
async function ruteoConCarta(db: Parameters<typeof loadRouting>[0], businessId: number): Promise<RoutingDTO> {
  const [routing, business] = await Promise.all([loadRouting(db), prisma.business.findUnique({ where: { id: businessId }, select: { catalog_template: true } })])
  return { ...routing, is_carta: business?.catalog_template === 'carta' }
}

// GET /api/restaurante/ruteo — estación de cada categoría y productos con estación propia
export async function GET() {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    return NextResponse.json({ ok: true, routing: await ruteoConCarta(access.db, access.session.businessId) })
  } catch (err) {
    return handleRestauranteError(err, 'GET /api/restaurante/ruteo')
  }
}

// PUT /api/restaurante/ruteo — { category_id, station_id|null, requires_preparation? } o { product_id, station_id|null }
export async function PUT(req: NextRequest) {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const parsed = routingSchema.safeParse(await readJson(req))
    if (!parsed.success) return badRequest(parsed.error)
    await setRouting(access.db, parsed.data)
    return NextResponse.json({ ok: true, routing: await ruteoConCarta(access.db, access.session.businessId) })
  } catch (err) {
    return handleRestauranteError(err, 'PUT /api/restaurante/ruteo')
  }
}
