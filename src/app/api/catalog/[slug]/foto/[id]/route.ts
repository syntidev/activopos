import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { prisma } from '@/lib/prisma'
import { CATALOG_WHERE_FILTER, isCatalogLive } from '@/lib/catalog'
import { loadImageBytes } from '@/lib/og/images'
import { catalogFotoLimiter, getClientIp } from '@/lib/rate-limit'
import { FOTO_ANCHOS } from '@/lib/catalog/v2'

export const runtime = 'nodejs'

const SLUG_RE = /^[a-z0-9-]{3,60}$/
const ID_RE = /^\d{1,9}$/
/** Hasta 12 fotos por producto (índice 0-11). */
const MAX_FOTOS = 12

/**
 * GET /api/catalog/[slug]/foto/[id]?i=<índice>&w=400|720|1080&v=<versión>   (público)
 * Foto del producto redimensionada (sin recortar, WebP liviano) para el srcset de la ficha del catálogo 360: el LCP no depende
 * de la foto original de 1-3 MB. Solo productos visibles del catálogo de ESE negocio (business_id sale del slug, nunca del
 * cliente) y solo rutas propias del negocio o los orígenes permitidos (loadImageBytes). Anchos fijos: nada arbitrario en caché.
 */
export async function GET(req: NextRequest, { params }: { params: { slug: string; id: string } }): Promise<Response> {
  const sp = req.nextUrl.searchParams
  const w = Number(sp.get('w'))
  const i = Number(sp.get('i') ?? 0)
  if (!SLUG_RE.test(params.slug) || !ID_RE.test(params.id) || !(FOTO_ANCHOS as readonly number[]).includes(w)
    || !Number.isInteger(i) || i < 0 || i >= MAX_FOTOS) {
    return new NextResponse('No encontrado', { status: 404 })
  }
  try {
    await catalogFotoLimiter.consume(getClientIp(req))
  } catch {
    return new NextResponse('Demasiadas solicitudes', { status: 429 })
  }

  const business = await prisma.business.findFirst({
    where:  { catalog_slug: params.slug, catalog_active: true, active: true },
    select: { id: true, catalog_plan: true, subscription_active: true, subscription_expires_at: true },
  })
  if (!business || !isCatalogLive(business)) return new NextResponse('No encontrado', { status: 404 })

  const product = await prisma.product.findFirst({
    where:  { id: Number(params.id), business_id: business.id, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER },
    select: { images: true },
  })
  let src: unknown = null
  try { src = (JSON.parse(product?.images ?? '[]') as unknown[])[i] } catch { src = null }
  if (typeof src !== 'string') return new NextResponse('No encontrado', { status: 404 })

  const bytes = await loadImageBytes(src, business.id)
  if (!bytes) return new NextResponse('No encontrado', { status: 404 })

  try {
    const webp = await sharp(bytes).rotate()
      .resize(w, Math.round(w * 1.25), { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 72 })
      .toBuffer()
    return new NextResponse(new Uint8Array(webp), {
      status: 200,
      headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' },
    })
  } catch {
    return new NextResponse('No encontrado', { status: 404 })
  }
}
