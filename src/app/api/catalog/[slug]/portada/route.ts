import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'
import { prisma } from '@/lib/prisma'
import { isCatalogLive } from '@/lib/catalog'
import { loadImageBytes } from '@/lib/og/images'

export const runtime = 'nodejs'

const SLUG_RE = /^[a-z0-9-]{3,60}$/
/** Únicos anchos servidos (los del srcset de la banda): nada de tamaños arbitrarios que llenen la caché. */
const ANCHOS = new Set([480, 800, 1200, 1600])
/** Proporción de la banda servida (ancho / alto). Se muestra a ≤ 160 px de alto con object-fit: cover. */
const PROPORCION = 3

/**
 * GET /api/catalog/[slug]/portada?w=480|800|1200|1600&v=<versión>   (público)
 * Banda de portada del catálogo estándar 360: la imagen de portada del negocio recortada a 3:1 y en WebP liviano, para que
 * el LCP no dependa de una foto de 250 KB. La URL lleva la versión (updated_at del negocio): caché larga sin datos viejos.
 */
export async function GET(req: NextRequest, { params }: { params: { slug: string } }): Promise<Response> {
  const w = Number(req.nextUrl.searchParams.get('w'))
  if (!SLUG_RE.test(params.slug) || !ANCHOS.has(w)) return new NextResponse('No encontrado', { status: 404 })

  const business = await prisma.business.findFirst({
    where:  { catalog_slug: params.slug, catalog_active: true, active: true },
    select: { id: true, catalog_cover_path: true, catalog_plan: true, subscription_active: true, subscription_expires_at: true },
  })
  if (!business?.catalog_cover_path || !isCatalogLive(business)) return new NextResponse('No encontrado', { status: 404 })

  // Lectura acotada al propio negocio (loadImageBytes valida la ruta local o el origen permitido).
  const bytes = await loadImageBytes(business.catalog_cover_path, business.id)
  if (!bytes) return new NextResponse('No encontrado', { status: 404 })

  try {
    const webp = await sharp(bytes).rotate()
      .resize(w, Math.round(w / PROPORCION), { fit: 'cover', position: 'attention', withoutEnlargement: false })
      .webp({ quality: 68 })
      .toBuffer()
    return new NextResponse(new Uint8Array(webp), {
      status: 200,
      headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' },
    })
  } catch {
    return new NextResponse('No encontrado', { status: 404 })
  }
}
