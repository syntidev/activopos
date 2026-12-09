import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { catalogLimiter, getClientIp } from '@/lib/rate-limit'
import { CATALOG_WHERE_FILTER, isCatalogLive } from '@/lib/catalog'
import { logError } from '@/lib/safe-log'

/**
 * GET /api/catalog/[slug]/cart-check?ids=1,2,3   (público, sin sesión)
 * Cuáles de esos productos todavía se pueden pedir (visibles y con precio publicado), para limpiar un carrito
 * guardado antes de que el pedido falle. Sin caché: un cambio a "Solo consulta" cuenta al instante.
 *   { ok, available: number[], phone }
 */
const slugSchema = z.string().regex(/^[a-z0-9-]{3,50}$/)
const idsSchema  = z.string().regex(/^\d{1,10}(,\d{1,10}){0,99}$/)

export async function GET(req: NextRequest, { params }: { params: { slug: string } }): Promise<NextResponse> {
  try {
    await catalogLimiter.consume(getClientIp(req))
  } catch {
    return NextResponse.json({ error: 'Demasiados intentos. Intenta más tarde.' }, { status: 429 })
  }

  const slug = slugSchema.safeParse(params.slug)
  const ids  = idsSchema.safeParse(req.nextUrl.searchParams.get('ids'))
  if (!slug.success || !ids.success) return NextResponse.json({ error: 'Solicitud inválida' }, { status: 400 })

  try {
    const business = await prisma.business.findFirst({
      where:  { catalog_slug: slug.data, catalog_active: true, active: true },
      select: { id: true, phone: true, catalog_plan: true, subscription_active: true, subscription_expires_at: true },
    })
    if (!business || !isCatalogLive(business)) return NextResponse.json({ error: 'Catálogo no encontrado' }, { status: 404 })

    const rows = await prisma.product.findMany({
      where: {
        business_id:      business.id,
        id:               { in: ids.data.split(',').map(Number) },
        active:           true,
        available_in_pos: true,
        ...CATALOG_WHERE_FILTER,
      },
      select: { id: true, catalog_visibility: true },
    })
    return NextResponse.json({
      ok:        true,
      available: rows.filter(p => p.catalog_visibility !== 'on_request').map(p => p.id),
      phone:     business.phone ?? '',
    })
  } catch (err) {
    logError('cart check error', err)
    return NextResponse.json({ error: 'No se pudo revisar el carrito.' }, { status: 500 })
  }
}
