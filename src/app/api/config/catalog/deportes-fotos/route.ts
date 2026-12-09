import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { requireAdminConCatalogo } from '@/lib/catalog-admin-auth'
import { CATALOG_WHERE_FILTER, revalidateCatalogCache } from '@/lib/catalog'
import { deportesDeProductos, parseDeportes } from '@/lib/catalog-deportes'
import { readDeporteFotos } from '@/lib/catalog-deportes-fotos'
import { imagePath } from '@/lib/landing-sections'
import type { DeporteFotoAdmin } from '@/types/deportes'

/**
 * Fotos propias de "¿Qué practicas?". Admin con plan de catálogo; business_id SIEMPRE de la sesión.
 * Columna propia business.catalog_deportes_fotos: no se toca ningún otro ajuste.
 */

const patchSchema = z.strictObject({
  deporte:   z.string().regex(/^[a-z0-9-]{1,80}$/, 'Deporte inválido'),
  image_url: imagePath().nullable(),
})

/** Las tarjetas por deporte solo existen en el catálogo premium: fuera de él, la foto no se vería. */
async function esPremium(businessId: number): Promise<boolean> {
  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { catalog_template: true } })
  return b?.catalog_template === 'premium'
}

export async function GET(): Promise<NextResponse> {
  const auth = await requireAdminConCatalogo()
  if (auth instanceof NextResponse) return auth
  if (!(await esPremium(auth.businessId))) return NextResponse.json({ ok: true, deportes: [] })
  const [business, products] = await Promise.all([
    prisma.business.findUnique({ where: { id: auth.businessId }, select: { catalog_deportes_fotos: true } }),
    prisma.product.findMany({
      where:  { business_id: auth.businessId, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER },
      select: { description: true },
    }),
  ])
  const fotos = readDeporteFotos(business?.catalog_deportes_fotos)
  const counts = new Map<string, number>()
  for (const p of products) for (const d of parseDeportes(p.description)) counts.set(d.slug, (counts.get(d.slug) ?? 0) + 1)
  const deportes: DeporteFotoAdmin[] = deportesDeProductos(products.map(p => p.description))
    .map(d => ({ ...d, count: counts.get(d.slug) ?? 0, foto: fotos[d.slug] ?? null }))
  return NextResponse.json({ ok: true, deportes })
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const auth = await requireAdminConCatalogo()
  if (auth instanceof NextResponse) return auth
  try {
    const parsed = patchSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })
    }
    const { deporte, image_url } = parsed.data
    // Una ruta de storage solo puede ser del propio negocio.
    if (image_url?.startsWith('/storage/') && !image_url.startsWith(`/storage/tenants/${auth.businessId}/`)) {
      return NextResponse.json({ error: 'La imagen no pertenece a este negocio' }, { status: 400 })
    }
    if (!(await esPremium(auth.businessId))) {
      return NextResponse.json({ error: 'Tu catálogo no usa fotos por deporte' }, { status: 403 })
    }
    // Una sola sentencia por deporte: dos subidas a la vez no se pisan entre sí.
    const ruta = `$."${deporte}"`
    if (image_url) {
      await prisma.$executeRaw`UPDATE businesses SET catalog_deportes_fotos = JSON_SET(COALESCE(catalog_deportes_fotos, '{}'), ${ruta}, ${image_url}), updated_at = ${new Date()} WHERE id = ${auth.businessId}`
    } else {
      await prisma.$executeRaw`UPDATE businesses SET catalog_deportes_fotos = JSON_REMOVE(catalog_deportes_fotos, ${ruta}), updated_at = ${new Date()} WHERE id = ${auth.businessId}`
    }
    await revalidateCatalogCache(auth.businessId)
    return NextResponse.json({ ok: true })
  } catch (error: unknown) {
    console.error('config/catalog/deportes-fotos PATCH', error)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
