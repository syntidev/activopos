/**
 * FUENTE ÚNICA de navegación pública del catálogo. Encabezado/menú, pie, barra inferior móvil y sitemap leen SOLO de acá.
 * Ruta nueva = una entrada en NAV; prohibido enlazar a mano en esos cuatro sitios (lo vigila tests/catalogo-nav-unica.spec.ts).
 * Sin imports a propósito: lo usan servidor, cliente y tests. `ruta` es el sufijo nativo ('' , '/productos', …): cada sitio lo
 * convierte con su href (useCatalogHref en cliente, toUrl en el sitemap) para respetar dominio propio y plantilla.
 */
export type NavDonde = 'menu' | 'pie' | 'barra' | 'sitemap'
export type NavGrupo = 'tienda' | 'info' | 'legal' | 'evento'
/** Páginas de ayuda cuyo texto escribe el negocio: sin texto no se publican ni aparecen. */
export const PAGINAS_AYUDA = ['pagos', 'envios', 'cambios'] as const
export type PaginaAyuda = (typeof PAGINAS_AYUDA)[number]

export interface NavNegocio {
  deportes:  Array<{ slug: string; label: string }>
  hayMarcas: boolean
  /** Evento 200K activo (pie) y, además, con enlace en el encabezado (menú). */
  kit:       boolean
  kitMenu:   boolean
  /** Texto del enlace del kit en el menú (Configuración › Kit 200K): "200K" abierto, "Próximamente…" con el telón. */
  kitEtiqueta?: string
  /** Páginas de ayuda con texto cargado. */
  paginas:   PaginaAyuda[]
  /** Hay tienda (la Carta no la tiene). */
  tienda:    boolean
  garmin:    boolean
}

export interface NavLink {
  id:        string
  etiqueta:  string
  /** Etiqueta más corta para la barra inferior. */
  etiquetaBarra?: string
  /** Etiqueta que depende del negocio (gana sobre `etiqueta` en el menú). */
  etiquetaDe?: (n: NavNegocio) => string | undefined
  ruta:      string
  grupo:     NavGrupo
  mostrarEn: NavDonde[]
  /** buscar/info abren su panel si la página lo tiene (si no, navega a `ruta`); kit va al subdominio del evento. */
  accion?:   'buscar' | 'info' | 'kit'
  hijos?:    (n: NavNegocio) => Array<{ etiqueta: string; ruta: string }>
  sitemap?:  { freq: 'weekly' | 'monthly' | 'yearly'; prioridad: number }
  visible:   (n: NavNegocio, donde: NavDonde) => boolean
}

const siempre = (): boolean => true

export const NAV: NavLink[] = [
  { id: 'inicio', etiqueta: 'Inicio', ruta: '', grupo: 'tienda', mostrarEn: ['menu', 'barra', 'sitemap'], sitemap: { freq: 'weekly', prioridad: 1 }, visible: siempre },
  { id: 'tienda', etiqueta: 'Tienda', ruta: '/productos', grupo: 'tienda', mostrarEn: ['menu', 'pie', 'barra', 'sitemap'], sitemap: { freq: 'weekly', prioridad: 0.9 }, visible: n => n.tienda },
  {
    id: 'deportes', etiqueta: 'Deportes', ruta: '/productos', grupo: 'tienda', mostrarEn: ['menu', 'pie'],
    hijos: n => n.deportes.map(d => ({ etiqueta: d.label, ruta: `/productos?deporte=${d.slug}` })),
    visible: n => n.deportes.length > 0,
  },
  { id: 'marcas', etiqueta: 'Marcas', ruta: '/marcas', grupo: 'tienda', mostrarEn: ['menu', 'pie', 'sitemap'], sitemap: { freq: 'weekly', prioridad: 0.5 }, visible: n => n.hayMarcas },
  { id: 'buscar', etiqueta: 'Búsqueda', etiquetaBarra: 'Buscar', ruta: '/productos', grupo: 'tienda', mostrarEn: ['pie', 'barra'], accion: 'buscar', visible: n => n.tienda },
  { id: 'info', etiqueta: 'Info y horario', etiquetaBarra: 'Info', ruta: '', grupo: 'info', mostrarEn: ['pie', 'barra'], accion: 'info', visible: siempre },
  { id: '200k', etiqueta: '200K', etiquetaDe: n => n.kitEtiqueta, ruta: '', grupo: 'evento', mostrarEn: ['menu', 'pie'], accion: 'kit', visible: (n, donde) => (donde === 'menu' ? n.kitMenu : n.kit) },
  { id: 'guia-garmin', etiqueta: 'Guía Garmin', ruta: '/guia/garmin', grupo: 'tienda', mostrarEn: ['sitemap'], sitemap: { freq: 'monthly', prioridad: 0.6 }, visible: n => n.garmin },
  { id: 'pagos', etiqueta: 'Formas de pago', ruta: '/pagos', grupo: 'legal', mostrarEn: ['pie', 'sitemap'], sitemap: { freq: 'yearly', prioridad: 0.3 }, visible: n => n.paginas.includes('pagos') },
  { id: 'envios', etiqueta: 'Envíos y retiro', ruta: '/envios', grupo: 'legal', mostrarEn: ['pie', 'sitemap'], sitemap: { freq: 'yearly', prioridad: 0.3 }, visible: n => n.paginas.includes('envios') },
  { id: 'cambios', etiqueta: 'Cambios y garantía', ruta: '/cambios', grupo: 'legal', mostrarEn: ['pie', 'sitemap'], sitemap: { freq: 'yearly', prioridad: 0.3 }, visible: n => n.paginas.includes('cambios') },
  { id: 'terminos', etiqueta: 'Términos', ruta: '/terminos', grupo: 'legal', mostrarEn: ['pie', 'sitemap'], sitemap: { freq: 'yearly', prioridad: 0.3 }, visible: siempre },
  { id: 'privacidad', etiqueta: 'Privacidad y cookies', ruta: '/privacidad', grupo: 'legal', mostrarEn: ['pie', 'sitemap'], sitemap: { freq: 'yearly', prioridad: 0.3 }, visible: siempre },
]

/** Entradas visibles en un sitio (menu/pie/barra/sitemap) para este negocio, en el orden de NAV. */
export const navPara = (donde: NavDonde, n: NavNegocio, grupo?: NavGrupo): NavLink[] =>
  NAV.filter(l => l.mostrarEn.includes(donde) && (!grupo || l.grupo === grupo) && l.visible(n, donde))

/** Rutas con parámetro (no van en menú/pie/barra): ficha de un producto y listado filtrado. Sufijo nativo, como `ruta`. */
export const rutaFicha = (id: number): string => `/p/${id}`
export const rutaListado = (filtro: { categoria?: string | null; buscar?: string | null } = {}): string => {
  const base = NAV.find(l => l.id === 'tienda')!.ruta
  const q = [
    filtro.categoria ? `categoria=${encodeURIComponent(filtro.categoria)}` : null,
    filtro.buscar?.trim() ? `buscar=${encodeURIComponent(filtro.buscar.trim())}` : null,
  ].filter(Boolean).join('&')
  return q ? `${base}?${q}` : base
}

/** Negocio sin datos: lo que ve el catálogo antes de cargar o fuera del layout (p. ej. /kit-200k). */
export const NAV_NEGOCIO_BASE: NavNegocio = { deportes: [], hayMarcas: true, kit: false, kitMenu: false, paginas: [], tienda: true, garmin: false }
