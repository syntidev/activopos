export const dynamic = 'force-dynamic'
import { MetadataRoute } from 'next'
import { prisma } from '@/lib/prisma'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { KIT_CLEAN, nativeToClean, type CustomDomain } from '@/lib/custom-domains'
import { catalogSitemap } from '@/lib/catalog-sitemap'
import { parseKitConfig } from '@/lib/kit-config'

const BASE = 'https://activopos.com'

/** Sitemap de un dominio propio: SOLO las rutas públicas de ese tenant, con sus URLs limpias (inicio, tienda, categorías, fichas, guía, kit y legales). */
async function tenantSitemap(domain: CustomDomain): Promise<MetadataRoute.Sitemap> {
  const base = `https://${domain.host}`
  if (domain.kind === 'evento') {
    // /kit solo existe para el público con el kit encendido; apagado muestra el telón (noindex) y no se anuncia.
    const kit = await prisma.business.findFirst({ where: { catalog_slug: domain.slug, active: true }, select: { kit200k_config: true } })
    return [{ url: `${base}/` }, ...(kit && parseKitConfig(kit.kit200k_config).activo ? [{ url: `${base}/kit` }] : [])]
  }
  const kit = domain.kind === 'premium'
    ? await prisma.business.findFirst({ where: { catalog_slug: domain.slug, catalog_active: true, active: true }, select: { kit200k_config: true } })
    : null
  const kitUrl = kit && parseKitConfig(kit.kit200k_config).activo ? `${base}${KIT_CLEAN}` : undefined
  return catalogSitemap(domain.slug, suffix => {
    const clean = nativeToClean(domain.kind, suffix)
    return clean === null ? null : `${base}${clean}`
  }, kitUrl)
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const domain = currentCustomDomain()
  if (domain) return tenantSitemap(domain)

  const [segments, posts] = await Promise.all([
    prisma.segment.findMany({
      where:  { active: true },
      select: { slug: true, created_at: true },
    }),
    prisma.blogPost.findMany({
      where:  { status: 'published' },
      select: { slug: true, updated_at: true },
    }),
  ])

  const segmentUrls: MetadataRoute.Sitemap = segments.map(s => ({
    url:             `${BASE}/para-${s.slug}`,
    lastModified:    s.created_at,
    changeFrequency: 'monthly',
    priority:        0.8,
  }))

  const blogUrls: MetadataRoute.Sitemap = posts.map(p => ({
    url:             `${BASE}/blog/${p.slug}`,
    lastModified:    p.updated_at,
    changeFrequency: 'monthly',
    priority:        0.8,
  }))

  // Fecha del ultimo cambio real de contenido, NO build time: con new Date()
  // cada deploy movia el lastmod de todas las paginas aunque nada cambiara, y
  // los crawlers terminan ignorando la senal. Actualizar a mano al editar
  // contenido de estas paginas.
  const CONTENT_UPDATED = '2026-12-01' // lanzamiento de planes (Negocio Activo/Operación) y de Cocina en pantalla: portada, /planes, FAQ y llms

  // Solo rutas públicas que existen realmente en (marketing) + /registro.
  const staticUrls: MetadataRoute.Sitemap = [
    { url: BASE,                    lastModified: CONTENT_UPDATED, changeFrequency: 'weekly',  priority: 1.0 },
    { url: `${BASE}/blog`,          lastModified: CONTENT_UPDATED, changeFrequency: 'weekly',  priority: 0.9 },
    { url: `${BASE}/planes`,        lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/como-funciona`, lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/segmentos`,     lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${BASE}/recursos`,      lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${BASE}/registro`,      lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/nosotros`,      lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/faq`,           lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${BASE}/soporte`,       lastModified: CONTENT_UPDATED, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${BASE}/contacto`,      lastModified: CONTENT_UPDATED, changeFrequency: 'yearly',  priority: 0.5 },
    { url: `${BASE}/privacidad`,    lastModified: CONTENT_UPDATED, changeFrequency: 'yearly',  priority: 0.3 },
    { url: `${BASE}/terminos`,      lastModified: CONTENT_UPDATED, changeFrequency: 'yearly',  priority: 0.3 },
  ]

  return [...staticUrls, ...segmentUrls, ...blogUrls]
}
