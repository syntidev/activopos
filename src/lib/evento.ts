import { cache } from 'react'
import type { Metadata } from 'next'
import type { Evento } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { parseKitConfig, type KitConfig } from '@/lib/kit-config'
import { getCustomDomains, type CustomDomain } from '@/lib/custom-domains'
import { siteOrigin } from '@/lib/og/site-url'
import { fechaKey } from '@/lib/patrocinios-reglas'
import { vistaPreviaValida } from '@/lib/evento-preview'
import { distanciaEventoKm } from '@/lib/evento-puntos'
import type { PagoDestino } from '@/types/patrocinios'

/** Sitio público del evento (/evento/[slug]). Lo enciende el módulo del negocio y Evento.activo; la venta del kit va aparte. */
const SLUG_RE = /^[a-z0-9-]{3,50}$/

/** Imágenes del sitio, subidas desde el panel (Evento › Imágenes). Sin ellas la landing muestra "Muy pronto". */
export const IMAGENES_EVENTO = ['portada', 'kit', 'kit_detalle'] as const
export type ImagenEvento = (typeof IMAGENES_EVENTO)[number]
export type ImagenesEvento = Partial<Record<ImagenEvento, string>>
const RUTA_IMAGEN_RE = /^\/storage\/tenants\/\d+\/evento\/[0-9a-f-]+\.webp$/

/** Solo rutas propias de /storage: lo guardado en la base nunca se confía tal cual. */
export function parseImagenesEvento(json: unknown): ImagenesEvento {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const salida: ImagenesEvento = {}
  for (const k of IMAGENES_EVENTO) {
    const v = o[k]
    if (typeof v === 'string' && RUTA_IMAGEN_RE.test(v)) salida[k] = v
  }
  return salida
}

/** srcset de una foto del sitio: base de 1920 px y sus variantes -768 / -1280 (lib/evento-logo.ts). */
export const srcSetImagen = (ruta: string): string => {
  const base = ruta.replace(/.webp$/, '')
  return `${base}-768.webp 768w, ${base}-1280.webp 1280w, ${ruta} 1920w`
}

/** Cifras de la franja oscura: kilómetros (por defecto 200); ciclistas y ediciones solo si el organizador las cargó. */
export interface CifrasEvento { kilometros: number; ciclistas: string | null; ediciones: string | null }

function cifrasDe(json: unknown): CifrasEvento {
  const c = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const texto = (v: unknown): string | null => (typeof v === 'number' || typeof v === 'string' ? String(v).trim() || null : null)
  return { kilometros: distanciaEventoKm(json), ciclistas: texto(c.ciclistas), ediciones: texto(c.ediciones) }
}

export interface EventoPublico {
  nombre: string
  /** Organizador (nombre del negocio) y su dirección, para el kicker y el pie de la landing. */
  organizador: string
  direccion: string | null
  tema: 'clasico' | 'vdv2027'
  /** Fecha del evento AAAA-MM-DD (para la cuenta regresiva). */
  fecha: string
  imagenes: ImagenesEvento
  cifras: CifrasEvento
  /** Versión vigente de los enlaces de vista previa (lib/evento-preview.ts). */
  previewVersion: number
  config: KitConfig
  /** WhatsApp del evento; si no tiene, el teléfono del negocio. */
  telefono: string | null
  eventoId: number
  businessId: number
  /** Formas de pago que se muestran al patrocinante. */
  datosPago: PagoDestino[]
  /** Nombres de salida y meta (Evento › Sitio); null = "Salida" / "Meta" a secas. */
  salidaNombre: string | null
  metaNombre: string | null
  /** false = venta del kit pausada: solo /kit lo dice; el resto del sitio sigue en pie. */
  ventaKit: boolean
}

/** Fila del evento como la ve el panel. */
export const serializeEvento = (e: Evento) => ({ ...e, fecha_evento: fechaKey(e.fecha_evento) })

const fechaLarga = (d: Date): string =>
  new Intl.DateTimeFormat('es-VE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d)

/** Textos del telón (portada del evento y reserva del kit apagado). */
export const ANTESALA_TITULO = '200K · Gran Fondo Virgen del Valle 2027 · Muy pronto'
export const ANTESALA_DESCRIPCION = 'Detrás de este telón se está cosiendo algo grande. Muy pronto se levanta.'

/** Antesala temporal ("se levanta el telón"): se enciende por variables de entorno, sin migración. null = portada normal. */
export function antesala(ahora: number): { revelacion: number | null } | null {
  if (process.env.EVENTO_200K_ANTESALA !== '1') return null
  return { revelacion: fechaRevelacion(ahora) }
}

/** Fecha de revelación (EVENTO_200K_REVELACION) si todavía no llegó; null = "Muy pronto". La usa también el telón del kit apagado. */
export function fechaRevelacion(ahora: number): number | null {
  const fecha = Date.parse(process.env.EVENTO_200K_REVELACION ?? '')
  return fecha > ahora ? fecha : null
}

/** null = 404: negocio o catálogo apagados, módulo Evento apagado o sin evento activo. La config del kit NO apaga el sitio. */
export const loadEvento = cache(async (slug: string): Promise<EventoPublico | null> => {
  if (!SLUG_RE.test(slug)) return null
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: slug, catalog_active: true, active: true, evento_enabled: true },
    select: { id: true, name: true, address: true, phone: true, kit200k_config: true, reservas_enabled: true },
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
    organizador: business.name,
    direccion:  business.address?.trim() || null,
    tema:       evento.tema,
    fecha:      fechaKey(evento.fecha_evento),
    imagenes:   parseImagenesEvento(evento.imagenes),
    cifras:     cifrasDe(evento.cifras),
    previewVersion: evento.preview_version,
    config:     { ...config, fecha_texto: fechaLarga(evento.fecha_evento) },
    telefono:   evento.whatsapp_contacto || business.phone,
    eventoId:   evento.id,
    businessId: business.id,
    datosPago:  (evento.datos_pago as PagoDestino[] | null) ?? [],
    salidaNombre: evento.salida_nombre,
    metaNombre:   evento.meta_nombre,
    ventaKit:   kit !== null,
  }
})

/**
 * Quién puede ver la reserva del kit de `slug`:
 *  - 'publico'      el kit está activo (Configuración › Kit 200K): todos.
 *  - 'previa'       kit apagado + vista previa firmada válida (la misma de La Ruta): solo quien trae el enlace.
 *  - 'oculto'       kit apagado y sin token: el público ve el telón (las APIs responden 404).
 *  - 'invalida'     kit apagado y token vencido, revocado o falso: 404 (fail-closed).
 */
export type KitAcceso = 'publico' | 'previa' | 'oculto' | 'invalida'

export async function kitAcceso(slug: string, token?: string): Promise<KitAcceso> {
  if (!SLUG_RE.test(slug)) return 'oculto'
  const negocio = await prisma.business.findFirst({ where: { catalog_slug: slug, active: true }, select: { kit200k_config: true } })
  if (!negocio) return 'oculto'
  if (parseKitConfig(negocio.kit200k_config).activo) return 'publico'
  if (!token) return 'oculto'
  const evento = await loadEvento(slug)
  return evento && vistaPreviaValida(token, evento.eventoId, evento.previewVersion) ? 'previa' : 'invalida'
}

export const eventoDomain = (slug: string): CustomDomain | undefined =>
  getCustomDomains().find(d => d.kind === 'evento' && d.slug === slug)

/** SEO de una página del evento. `ruta` limpia ('/' o '/kit'): el canonical apunta al subdominio si existe. */
export function eventoMetadata(slug: string, ruta: '/' | '/kit' | '/ruta' | '/patrocinantes', title: string, description: string): Metadata {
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
