import { cache } from 'react'
import type { Metadata } from 'next'
import type { Evento } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { parseKitConfig, type KitConfig } from '@/lib/kit-config'
import { getCustomDomains, type CustomDomain } from '@/lib/custom-domains'
import { siteOrigin } from '@/lib/og/site-url'
import { fechaKey } from '@/lib/patrocinios-reglas'

/** Sitio público del evento (/evento/[slug]). Los datos salen de la tabla Evento; sin fila, de la config del kit. */
const SLUG_RE = /^[a-z0-9-]{3,50}$/

export interface EventoPublico {
  nombre: string
  config: KitConfig
  /** WhatsApp del evento; si no tiene, el teléfono del negocio. */
  telefono: string | null
  /** null = sin fila en Evento o módulo apagado: no hay patrocinantes. */
  eventoId: number | null
}

/** Fila del evento como la ve el panel. */
export const serializeEvento = (e: Evento) => ({ ...e, fecha_evento: fechaKey(e.fecha_evento) })

const fechaLarga = (d: Date): string =>
  new Intl.DateTimeFormat('es-VE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d)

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
    select: { id: true, name: true, phone: true, kit200k_config: true, evento_enabled: true },
  })
  if (!business) return null
  const config = parseKitConfig(business.kit200k_config)
  if (!config.activo) return null
  const kit = await prisma.product.findFirst({
    where:  { business_id: business.id, product_type: 'combo', active: true },
    select: { id: true },
  })
  if (!kit) return null

  // Sin módulo o sin fila (entre el deploy y la siembra) el sitio sigue con la config del kit.
  const evento = business.evento_enabled
    ? await prisma.evento.findFirst({ where: { business_id: business.id }, orderBy: [{ activo: 'desc' }, { edicion: 'desc' }] })
    : null
  if (!evento) return { nombre: config.nombre_evento || business.name, config, telefono: business.phone, eventoId: null }
  if (!evento.activo) return null
  return {
    nombre:   evento.nombre,
    config:   { ...config, fecha_texto: fechaLarga(evento.fecha_evento) },
    telefono: evento.whatsapp_contacto || business.phone,
    eventoId: evento.id,
  }
})

export const eventoDomain = (slug: string): CustomDomain | undefined =>
  getCustomDomains().find(d => d.kind === 'evento' && d.slug === slug)

/** SEO de una página del evento. `ruta` limpia ('/' o '/kit'): el canonical apunta al subdominio si existe. */
export function eventoMetadata(slug: string, ruta: '/' | '/kit' | '/patrocinantes', title: string, description: string): Metadata {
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
