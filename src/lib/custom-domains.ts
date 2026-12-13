/**
 * Dominios propios de tenants (onbikemargarita.com, cafeconbike.com…). SIN cambio de esquema: el mapa vive en la variable de entorno
 * CUSTOM_DOMAINS y el middleware no consulta la DB.
 *
 *   CUSTOM_DOMAINS="onbikemargarita.com=onbike:premium,cafeconbike.com=cafeconbike:carta"
 *   formato: dominio=slug[:plantilla]  (plantilla = premium | carta | evento; por defecto premium)
 *   `evento` = sitio del evento del negocio (200k.onbikemargarita.com): nunca sirve la tienda ni el panel.
 *
 * La plantilla va en la variable porque el middleware (Edge) no puede leer la DB para saber qué ruta interna servir.
 * Módulo puro (sin next/headers ni Node): lo usan el middleware, los componentes de cliente y los metadatos.
 *
 * SEGURIDAD: el host de la petición solo se COMPARA contra esta lista; ningún redirect se arma con el host recibido
 * (siempre sale del mapa) y el tenant sale del mapa, nunca de la URL ni del body.
 */

export type DomainKind = 'premium' | 'carta' | 'evento'

export interface CustomDomain {
  host: string
  slug: string
  kind: DomainKind
}

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const SLUG_RE = /^[a-z0-9-]{3,50}$/
const ID_RE = /^\d{1,9}$/
const MARCA_RE = /^[a-z0-9][a-z0-9-]{0,79}$/i

/** Lee y VALIDA el valor de CUSTOM_DOMAINS: lo inválido (host, slug o plantilla) se ignora; no se repiten hosts ni se acepta "www.". */
export function parseCustomDomains(raw: string | undefined | null): CustomDomain[] {
  const out: CustomDomain[] = []
  for (const part of (raw ?? '').split(',')) {
    const [host, rest] = part.trim().toLowerCase().split('=')
    if (!host || !rest) continue
    const [slug, kind = 'premium'] = rest.split(':')
    if (!HOST_RE.test(host) || host.startsWith('www.') || !SLUG_RE.test(slug) || (kind !== 'premium' && kind !== 'carta' && kind !== 'evento')) continue
    if (out.some(d => d.host === host)) continue
    out.push({ host, slug, kind })
  }
  return out
}

let cache: { raw: string; list: CustomDomain[] } | null = null

export function getCustomDomains(): CustomDomain[] {
  const raw = process.env.CUSTOM_DOMAINS ?? ''
  if (!cache || cache.raw !== raw) cache = { raw, list: parseCustomDomains(raw) }
  return cache.list
}

/** Dominios que sirven un CATÁLOGO. El de evento comparte slug con la tienda: nunca debe elegirse como "el dominio del negocio". */
export const getStoreDomains = (): CustomDomain[] => getCustomDomains().filter(d => d.kind !== 'evento')

/** Host de la petición sin puerto, en minúsculas y sin punto final. Toma el primero si el proxy manda una lista. */
export function normalizeHost(raw: string | null | undefined): string {
  return (raw ?? '').split(',')[0].trim().toLowerCase().replace(/:\d{1,5}$/, '').replace(/\.$/, '')
}

/**
 * Host de la petición. En PRODUCCIÓN solo cuenta el `Host` real (nginx debe pasar `proxy_set_header Host $host;`): `x-forwarded-host`
 * lo puede mandar cualquier cliente y no es fuente fiable. En desarrollo y pruebas se acepta para simular dominios con curl/Playwright.
 */
export function requestHost(get: (name: string) => string | null): string | null {
  return process.env.NODE_ENV === 'production' ? get('host') : (get('x-forwarded-host') ?? get('host'))
}

export interface DomainMatch { domain: CustomDomain; www: boolean }

/** Dominio propio al que pertenece el host (o su variante www). null = no es un dominio propio. */
export function matchHost(rawHost: string | null | undefined, list: readonly CustomDomain[] = getCustomDomains()): DomainMatch | null {
  const host = normalizeHost(rawHost)
  if (!host) return null
  for (const domain of list) {
    if (host === domain.host) return { domain, www: false }
    if (host === `www.${domain.host}`) return { domain, www: true }
  }
  return null
}

/* ── Tabla de rutas LIMPIAS ↔ rutas nativas de cada plantilla (una sola fuente) ─────────────────────────────
   premium: /  /tienda  /marcas  /tienda/marca/:m  /p/:id  /guia/garmin  (+ /200k → /kit-200k)
   carta:   /  /p/:id
   evento:  /  /kit  /ruta  /patrocinantes  /se-patrocinante  /preparacion[/:x]  /galeria[/:x]  /r/:id  /reporte/:token  (y nada más)
   "nativa" = lo que va después de /catalogo-premium/<slug> o /catalogo-carta/<slug> ('' = inicio). */


/** Rutas que viven solo en activopos.com (mantener alineada con PROTECTED_PREFIXES de middleware.ts). En un dominio propio la plantilla gana
 *  cualquier colisión (hoy solo /productos, que es de la tienda premium); el resto se manda al panel con un 301. */
export const PANEL_PREFIXES: readonly string[] = [
  '/analytics', '/ayuda', '/caja', '/catalogo-digital', '/clientes', '/configuracion', '/cotizaciones', '/devoluciones', '/escritorio',
  '/finanzas', '/inventario', '/kds', '/metricas', '/onboarding', '/pedidos', '/pos', '/productos', '/proveedores', '/reportes',
  '/reservas', '/tu-dia', '/usuarios', '/ventas', '/admin', '/blog-admin', '/businesses', '/invoices', '/settings', '/stats', '/tickets',
  '/login', '/registro',
]

export const KIT_NATIVE = '/kit-200k'
export const KIT_CLEAN = '/200k'

const NATIVE_BASE: Record<DomainKind, string> = { premium: '/catalogo-premium', carta: '/catalogo-carta', evento: '/evento' }

/** Prefijos nativos que pertenecen a un dominio. /c/<slug> es del catálogo: jamás del sitio del evento. */
export const nativePrefixes = (kind: DomainKind): string[] =>
  kind === 'evento' ? [`${NATIVE_BASE[kind]}/`] : ['/c/', `${NATIVE_BASE[kind]}/`]

// Mismas rutas limpias y nativas: la nativa solo antepone /evento/<slug>. Lista cerrada.
const EVENTO_RE = /^\/(?:kit|ruta|patrocinantes|se-patrocinante|(?:preparacion|galeria)(?:\/[a-z0-9][a-z0-9-]{0,79})?|r\/\d{1,9}|reporte\/[A-Za-z0-9_-]{16,128})$/

const stripSlash = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p) || '/'

/** Ruta limpia → ruta nativa (sufijo). null = fuera del mapa. */
export function cleanToNative(kind: DomainKind, pathname: string): string | null {
  const p = stripSlash(pathname)
  if (p === '/') return ''
  if (kind === 'evento') return EVENTO_RE.test(p) ? p : null
  const id = /^\/p\/([^/]+)$/.exec(p)
  if (id) return ID_RE.test(id[1]) ? `/p/${id[1]}` : null
  if (p === '/privacidad' || p === '/terminos') return p // páginas legales: premium y carta
  if (kind === 'carta') return null
  // /productos y /marca/:m son rutas nativas de la tienda premium: también se sirven (200) en el dominio propio, aunque colisionen con el panel.
  if (p === '/tienda' || p === '/productos') return '/productos'
  if (p === '/guia/garmin') return '/guia/garmin'
  if (p === '/marcas') return '/marcas'
  const marca = /^\/(?:tienda\/)?marca\/([^/]+)$/.exec(p)
  return marca && MARCA_RE.test(marca[1]) ? `/marca/${marca[1]}` : null
}

/**
 * Enlace GUARDADO en la DB (cta_link de slides/hero…) → relativo y limpio cuando se está en el dominio propio de ese tenant.
 * Convierte /c/<slug>…, /catalogo-premium|carta/<slug>…, /kit-200k y las absolutas a activopos.com o al propio dominio.
 * Lo demás (wa.me, redes, rutas ya limpias, otros slugs) queda igual. Sin migrar datos.
 */
export function normalizeStoredHref(d: CustomDomain, href: string): string {
  let path = href.trim()
  const abs = /^https?:\/\/([^/?#]+)(.*)$/i.exec(path)
  if (abs) {
    const host = normalizeHost(abs[1])
    if (host !== d.host && host !== 'activopos.com' && host !== 'www.activopos.com') return href
    path = abs[2] || '/'
  }
  if (!path.startsWith('/')) return href
  const m = /^([^?#]*)([?#].*)?$/.exec(path)
  const clean = legacyToClean(d, m?.[1] || '/')
  return clean ? `${clean}${m?.[2] ?? ''}` : href
}

/** Ruta nativa (sufijo) → ruta limpia. null = no tiene equivalente limpio. Admite query/hash al final. */
export function nativeToClean(kind: DomainKind, suffix: string): string | null {
  const m = /^([^?#]*)([?#].*)?$/.exec(suffix)
  const base = stripSlash(m?.[1] || '/')
  const tail = m?.[2] ?? ''
  if (base === '/') return `/${tail}`
  if (kind === 'evento') return EVENTO_RE.test(base) ? `${base}${tail}` : null
  const id = /^\/p\/([^/]+)$/.exec(base)
  if (id) return ID_RE.test(id[1]) ? `/p/${id[1]}${tail}` : null
  if (base === '/privacidad' || base === '/terminos') return `${base}${tail}`
  if (kind === 'carta') return null
  if (base === '/productos') return `/tienda${tail}`
  if (base === '/guia/garmin') return `/guia/garmin${tail}`
  if (base === '/marcas') return `/marcas${tail}`
  const marca = /^\/marca\/([^/]+)$/.exec(base)
  return marca && MARCA_RE.test(marca[1]) ? `/tienda/marca/${marca[1]}${tail}` : null
}

/** Ruta interna a la que se REESCRIBE una petición a un dominio propio (null = 404). */
export function rewriteTarget(d: CustomDomain, pathname: string): string | null {
  const p = stripSlash(pathname)
  if (d.kind === 'premium' && p === KIT_CLEAN) return KIT_NATIVE
  const native = cleanToNative(d.kind, p)
  return native === null ? null : `${NATIVE_BASE[d.kind]}/${d.slug}${native}`
}

/** Ruta limpia equivalente a una ruta nativa/legada del PROPIO tenant (/catalogo-premium/<slug>/…, /c/<slug>/…, /kit-200k). */
export function legacyToClean(d: CustomDomain, pathname: string): string | null {
  const p = stripSlash(pathname)
  if (d.kind === 'premium' && p === KIT_NATIVE) return KIT_CLEAN
  for (const prefix of nativePrefixes(d.kind)) {
    if (!p.startsWith(prefix)) continue
    const [slug, ...tail] = p.slice(prefix.length).split('/')
    if (slug !== d.slug) return null
    return nativeToClean(d.kind, tail.length ? `/${tail.join('/')}` : '')
  }
  return null
}

/** Enlaces del catálogo en un dominio propio: `ruta` es la nativa (''; '/productos'; '/p/5'; '/marca/x'; '/guia/garmin'; '#marcas'; con query). */
export function cleanHref(kind: DomainKind, ruta: string): string {
  if (ruta.startsWith('#')) return `/${ruta}`
  return nativeToClean(kind, ruta || '') ?? `/${ruta.replace(/^\//, '')}`
}

/** Enlace del catálogo: limpio en un dominio propio (`clean`), el de siempre en activopos.com. `ruta` es la nativa ('' = inicio). */
export function catalogLink(kind: DomainKind, clean: boolean, slug: string, ruta = ''): string {
  return clean ? cleanHref(kind, ruta) : `${NATIVE_BASE[kind]}/${slug}${ruta}`
}

/** Bandera de redirección de lo viejo (CUSTOM_DOMAINS_REDIRECT=on). Apagada por defecto. */
export const redirectFlagOn = (): boolean => (process.env.CUSTOM_DOMAINS_REDIRECT ?? '').trim().toLowerCase() === 'on'

/** El panel vive solo aquí. */
export const PANEL_ORIGIN = 'https://activopos.com'
