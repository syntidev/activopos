import { prisma } from '@/lib/prisma'
import { CATALOG_WHERE_FILTER } from '@/lib/catalog'
import { deportesConMinimo, type Deporte } from '@/lib/catalog-deportes'

export interface CatalogNavData { deportes: Deporte[]; hayMarcas: boolean }

/** Qué entradas tiene el menú del catálogo: los deportes con suficientes productos y si hay marcas que mostrar. */
export async function loadCatalogNav(slug: string): Promise<CatalogNavData> {
  const business = await prisma.business.findFirst({ where: { catalog_slug: slug, catalog_active: true, active: true }, select: { id: true } })
  if (!business) return { deportes: [], hayMarcas: false }
  const products = await prisma.product.findMany({
    where:  { business_id: business.id, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER },
    select: { description: true, brand: { select: { visible: true } } },
  })
  return { deportes: deportesConMinimo(products.map(p => p.description)), hayMarcas: products.some(p => p.brand?.visible) }
}
