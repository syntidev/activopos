/**
 * Marca del negocio en el comprobante — un solo helper para TODOS los caminos (ticket HTML, /ticket-data → térmica
 * ESC/POS e imagen PNG). Regla de Carlos (2026-12-15): el comprobante es del NEGOCIO, no de ActivoPOS.
 *
 *   logoUrl → business.logo_path SOLO si es una ruta /uploads/ (regla de CLAUDE.md). Sin logo: solo el nombre; nunca el
 *             triángulo de ActivoPOS como si fuera del negocio. "Powered by ActivoPOS" se queda al pie (lo pone cada camino).
 *   sitio   → si el slug tiene dominio propio en CUSTOM_DOMAINS (búsqueda inversa slug → host, SOLO desde el mapa): ese host
 *             (cafeconbike.com). Si no: activopos.com/c/<slug>, y solo con el catálogo activo (como antes).
 *
 * Solo servidor en la práctica: CUSTOM_DOMAINS es una variable de entorno sin NEXT_PUBLIC (en el cliente el mapa está vacío).
 */
import { getStoreDomains } from './custom-domains'

export interface MarcaTicket {
  nombre:      string
  /** Ruta /uploads/… del logo, o null. */
  logoUrl:     string | null
  /** Texto a imprimir (sin protocolo): "cafeconbike.com" o "activopos.com/c/slug". null = no se imprime. */
  sitio:       string | null
  /** true si `sitio` es el dominio propio del negocio (el QR puede apuntar a https://<sitio>). */
  sitioPropio: boolean
}

export interface NegocioMarca {
  name:            string
  logo_path:       string | null
  catalog_slug:    string | null
  catalog_active?: boolean | null
}

// Ruta local de /uploads/: sin "..", sin protocolo, sin query. Lo demás se descarta.
const LOGO_RE = /^\/uploads\/[A-Za-z0-9._\-/]+$/
const SLUG_RE = /^[a-z0-9-]{3,50}$/

export function logoTicket(logoPath: string | null | undefined): string | null {
  if (!logoPath || !LOGO_RE.test(logoPath) || logoPath.includes('..')) return null
  return logoPath
}

/** Dominio propio del slug (primer dominio de tienda del mapa; nunca el de evento). null = no tiene. */
export function dominioPropioDe(slug: string | null | undefined): string | null {
  if (!slug) return null
  return getStoreDomains().find(d => d.slug === slug)?.host ?? null
}

export function marcaTicket(b: NegocioMarca): MarcaTicket {
  const slug = b.catalog_slug && SLUG_RE.test(b.catalog_slug) ? b.catalog_slug : null
  const host = dominioPropioDe(slug)
  const sitio = host ?? (slug && b.catalog_active !== false ? `activopos.com/c/${slug}` : null)
  return { nombre: b.name, logoUrl: logoTicket(b.logo_path), sitio, sitioPropio: host !== null }
}
