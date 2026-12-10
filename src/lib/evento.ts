import { cache } from 'react'
import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { parseKitConfig, type KitConfig } from '@/lib/kit-config'
import { getCustomDomains, type CustomDomain } from '@/lib/custom-domains'
import { siteOrigin } from '@/lib/og/site-url'

/** Sitio público del evento (/evento/[slug]). L0: el evento sale de la config del kit; la tabla Evento llega en L1. */
const SLUG_RE = /^[a-z0-9-]{3,50}$/

export interface EventoPublico {
  nombre: string
  config: KitConfig
  /** Teléfono del negocio: el mismo WhatsApp que usa la reserva del kit. */
  telefono: string | null
}

/** Antesala temporal ("se levanta el telón"): se enciende por variables de entorno, sin migración. null = portada normal. */
export function antesala(ahora: number): { revelacion: number | null } | null {
  if (process.env.EVENTO_200K_ANTESALA !== '1') return null
  const fecha = Date.parse(process.env.EVENTO_200K_REVELACION ?? '')
  return { revelacion: fecha > ahora ? fecha : null }
}

/** null = 404. Mismas condiciones que la reserva: negocio y catálogo activos, kit activo y combo del kit existente. */
export const loadEvento = cache(async (slug: string): Promise<EventoPublico | null> => {
  if (!SLUG_RE.test(slug)) return null
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: slug, catalog_active: true, active: true },
    select: { id: true, name: true, phone: true, kit200k_config: true },
  })
  if (!business) return null
  const config = parseKitConfig(business.kit200k_config)
  if (!config.activo) return null
  const kit = await prisma.product.findFirst({
    where:  { business_id: business.id, product_type: 'combo', active: true },
    select: { id: true },
  })
  return kit ? { nombre: config.nombre_evento || business.name, config, telefono: business.phone } : null
})

export const eventoDomain = (slug: string): CustomDomain | undefined =>
  getCustomDomains().find(d => d.kind === 'evento' && d.slug === slug)

/** SEO de una página del evento. `ruta` limpia ('/' o '/kit'): el canonical apunta al subdominio si existe. */
export function eventoMetadata(slug: string, ruta: '/' | '/kit', title: string, description: string): Metadata {
  const domain = eventoDomain(slug)
  const url = domain ? `https://${domain.host}${ruta}` : `${siteOrigin()}/evento/${slug}${ruta === '/' ? '' : ruta}`
  return {
    title:      { absolute: title },
    description,
    alternates: { canonical: url },
    robots:     { index: true, follow: true },
    openGraph:  { title, description, url, type: 'website' },
  }
}
