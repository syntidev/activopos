import { prisma } from '@/lib/prisma'
import { CATALOG_WHERE_FILTER } from '@/lib/catalog'
import { deportesConMinimo } from '@/lib/catalog-deportes'
import { garminGuideEnabled } from '@/lib/garmin-guide'
import { parseKitConfig, etiquetaMenuKit } from '@/lib/kit-config'
import { paginasPublicadas } from '@/lib/paginas-legales'
import { NAV_NEGOCIO_BASE, type NavNegocio } from '@/lib/catalog/nav'

/** Qué hay para mostrar en menú, pie, barra y sitemap (datos de lib/catalog/nav.ts) + la razón social para el pie. */
export interface CatalogNavData extends NavNegocio {
  razonSocial: string | null
  /** Nombre del Evento activo del negocio (título de la columna del evento en el pie); null si no hay. */
  eventoNombre: string | null
}

export async function loadCatalogNav(slug: string): Promise<CatalogNavData> {
  const sin: CatalogNavData = { ...NAV_NEGOCIO_BASE, hayMarcas: false, razonSocial: null, eventoNombre: null }
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: slug, catalog_active: true, active: true },
    select: { id: true, legal_name: true, settings: true, kit200k_config: true, catalog_template: true, evento_enabled: true },
  })
  if (!business) return sin
  // Mismo criterio que loadEvento (lib/evento.ts): módulo Evento encendido + el evento activo de mayor edición.
  const evento = business.evento_enabled
    ? await prisma.evento.findFirst({ where: { business_id: business.id, activo: true }, orderBy: { edicion: 'desc' }, select: { nombre: true } })
    : null
  const products = await prisma.product.findMany({
    where:  { business_id: business.id, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER },
    select: { description: true, brand: { select: { visible: true } } },
  })
  const kit = parseKitConfig(business.kit200k_config)
  return {
    deportes:    deportesConMinimo(products.map(p => p.description)),
    hayMarcas:   products.some(p => p.brand?.visible),
    kit:         kit.activo,
    kitMenu:     kit.mostrar_en_header,
    kitEtiqueta: etiquetaMenuKit(kit),
    paginas:     paginasPublicadas(business.settings),
    tienda:      business.catalog_template !== 'carta',
    garmin:      business.catalog_template === 'premium' && garminGuideEnabled(business.settings),
    razonSocial: business.legal_name?.trim() || null,
    eventoNombre: evento?.nombre.trim() || kit.nombre_evento.trim() || null,
  }
}
