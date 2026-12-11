import { cache } from 'react'
import type { Metadata } from 'next'
import type { Evento } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { parseKitConfig, type KitConfig } from '@/lib/kit-config'
import { getCustomDomains, type CustomDomain } from '@/lib/custom-domains'
import { siteOrigin } from '@/lib/og/site-url'
import { fechaKey } from '@/lib/patrocinios-reglas'
import type { PagoDestino } from '@/types/patrocinios'

/** Sitio público del evento (/evento/[slug]). Lo enciende el módulo del negocio y Evento.activo; la venta del kit va aparte. */
const SLUG_RE = /^[a-z0-9-]{3,50}$/

export interface EventoPublico {
  nombre: string
  config: KitConfig
  /** WhatsApp del evento; si no tiene, el teléfono del negocio. */
  telefono: string | null
  eventoId: number
  businessId: number
  /** Formas de pago que se muestran al patrocinante. */
  datosPago: PagoDestino[]
  /** false = venta del kit pausada: solo /kit lo dice; el resto del sitio sigue en pie. */
  ventaKit: boolean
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

/** null = 404: negocio o catálogo apagados, módulo Evento apagado o sin evento activo. La config del kit NO apaga el sitio. */
export const loadEvento = cache(async (slug: string): Promise<EventoPublico | null> => {
  if (!SLUG_RE.test(slug)) return null
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: slug, catalog_active: true, active: true, evento_enabled: true },
    select: { id: true, phone: true, kit200k_config: true, reservas_enabled: true },
  })
  if (!business) return null
  const evento = await prisma.evento.findFirst({ where: { business_id: business.id, activo: true }, orderBy: { edicion: 'desc' } })
  if (!evento) return null
  const config = parseKitConfig(business.kit200k_config)
  const kit = config.activo && business.reservas_enabled
    ? await prisma.product.findFirst({ where: { business_id: business.id, product_type: 'combo', active: true }, select: { id: true } })
    : null
  return {
    nombre:     evento.nombre,
    config:     { ...config, fecha_texto: fechaLarga(evento.fecha_evento) },
    telefono:   evento.whatsapp_contacto || business.phone,
    eventoId:   evento.id,
    businessId: business.id,
    datosPago:  (evento.datos_pago as PagoDestino[] | null) ?? [],
    ventaKit:   kit !== null,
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
