'use client'

import { useCatalogHref } from '@/components/catalog/CatalogLinks'
import Image from 'next/image'
import { useState, useMemo, useRef, useEffect, type CSSProperties, type ReactNode } from 'react'
import { useFooterVisible } from '@/components/catalog/useFooterVisible'
import { registrarAccion } from '@/lib/catalog/acciones'
import { CatalogSearchBar, CatalogSearchOverlay } from '@/components/catalog/CatalogSearch'
import { CatalogAutoLoad } from '@/components/catalog/CatalogAutoLoad'
import { CatalogListStatus } from '@/components/catalog/CatalogListExtras'
import { MensajeBusqueda, SinResultados, type CategoriaTarjeta, type ParecidoTarjeta } from '@/components/catalog/SinResultados'
import { EAGER_CARDS } from '@/lib/catalog/useCatalogUrlState'
import { PAGE_SIZE, SORT_OPTIONS, sortCatalog, useCatalogScrollRestore, useCatalogUrlSync, useInitialCatalogState, type CatalogSort, type CatalogUrlState } from '@/lib/catalog/useCatalogUrlState'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Package, X, MessageCircle, ShoppingBag, Plus, Minus, Search,
  Star, Archive, Menu, Flame, Sparkles, Tag, ThumbsUp,
  Info, AtSign, Phone, Share2, ArrowUp, SlidersHorizontal, Grid,
  Truck, ShieldCheck, ImageOff,
} from 'lucide-react'
import { useCart } from './CartContext'
import { CartDrawer } from './CartDrawer'
import { CatalogHeader } from './CatalogHeader'
import { LandingSections } from './LandingSections'
import { AnnouncementPopup } from './AnnouncementPopup'
import { ImgWithFallback } from './ImgWithFallback'
import { NovedadesSection } from './NovedadesSection'
import { ProductCard } from './ProductCard'
import { PrecioDual } from './PrecioDual'
import { pickDaily } from '@/lib/daily-rotation'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import { CarteleraGrid } from './CarteleraGrid'
import type { CarteleraData } from './cartelera'
import { MobileTabBar } from './MobileTabBar'
import { FilterPanel } from './FilterPanel'
import type { RenderableLandingSection } from '@/lib/landing-sections'
import { capitalize, currencyVisibility, categoryBadgeColor, nombreCategoria, getConsultarWaUrl, getInitials, fmtBs } from './catalogUtils'
import { subcategoryChips, subcategoryKey } from '@/lib/subcategory'
import { MIN_PRODUCTOS_DEPORTE, deportesDeProductos, parseDeportes, plano } from '@/lib/catalog-deportes'
import { GENERO_FILTROS, GENERO_LABEL, generoCoincide, isGenero, type GeneroFiltro } from '@/lib/genero'
import { matchesWords, NO_SYNONYMS, type SynonymGroups } from '@/lib/search-synonyms'
import { hasSizeQuery } from '@/lib/product-search'
import { track, trackSearch } from '@/lib/pulso-client'
import { DEFAULT_TRUST_STRIP, type TrustItem } from '@/lib/trust-strip'
import { normalizePhone } from '@/lib/utils'
import type { VitrinaContext } from '@/types/vitrina'
import styles from './catalogo.module.css'
import { BarraFiltros } from './BarraFiltros'
import { MarcasLista } from './MarcasLista'
import { EntradasNav } from './NavCatalogo'
import { CategoriasHoja, CategoriasLista, type CategoriaItem } from './CategoriasLista'
import { TituloTienda, type Miga } from './TituloTienda'
import { DESTACADOS as FEATURED_KEY, contar, filtrar, type FiltrosTienda } from './facetas'
import { useHeaderSolid } from '@/components/catalog/useHeaderSolid'
import { chipsDeTallas, productoTieneTalla } from './tallas'
import { DeportesVitrina } from './DeportesVitrina'
import { Riel } from './Riel'
import { SectionHeader } from './SectionHeader'
import type { DeporteFoto } from '@/types/deportes'
import { useCobroFlags } from '@/components/catalog/CobroFlags'

/* ── Public interfaces ───────────────────────────────────────── */

// Tope fijo de cantidad cuando el negocio oculta existencias (settings.catalog_stock_display='status');
// el rechazo real lo hace el 409 del endpoint de pedido. Espejo de STATUS_QTY_CAP en lib/catalog.ts
// (no se importa: ese módulo arrastra prisma al bundle cliente).
const STATUS_QTY_CAP = 10

export interface CatalogProductVariant {
  id:              number
  tipo:            string
  valor:           string
  stock:           number | null
  soldOut:         boolean
  precio_extra:    number
  combination_key: string | null
  variant_group:   string | null
  sku:             string | null
}

export interface CatalogProduct {
  id:                number
  name:              string
  description:       string | null
  image:             string | null
  images:            string[]
  categoryName:      string | null
  // Marca real del producto (products.brand_id); el filtro por marca usa el id, no el texto del nombre.
  brandId:           number | null
  brandName:         string | null
  priceUsd:          number
  priceBs:           number | null
  /** Precio Divisa (wholesale_price_usd): principal en la tarjeta cuando existe. */
  divisaUsd?:        number | null
  outOfStock:        boolean
  isService:         boolean
  stockQty:          number | null
  stockHidden:       boolean
  badge:             string | null
  subcategory:       string | null
  /** products.gender; null = sin clasificar. */
  gender:            string | null
  isFeatured:        boolean
  catalogVisibility: 'visible' | 'on_request' | 'hidden'
  availability:      'in_stock' | 'low_stock' | 'out_of_stock' | 'discontinued'
  variants:          CatalogProductVariant[]
}

export interface PaymentMethod {
  id:   number
  name: string
  type: string
  /** Financiadora: el carrito exige cédula (V/E) cuando se elige. */
  is_financing: boolean
}

/* ── Internal types ──────────────────────────────────────────── */

interface Props {
  businessId:     number
  products:       CatalogProduct[]
  categories:     string[]
  categoryColors: Record<string, string | null>
  categoryImages: Record<string, string | null>
  slug:           string
  rate:           number
  currency:       string
  paymentMethods: PaymentMethod[]
  businessPhone:  string
  businessName:   string
  businessLogo:   string | null
  businessCity:   string | null
  businessDesc:   string | null
  heroCover?:     string | null
  heroCovers?:    string[]
  businessHours:     string | null
  businessInstagram: string | null
  // Stub temporal CLI-A (Sprint 91) — CLI-B agrega el render en footer
  businessLegalName?: string | null | undefined
  businessRif?:       string | null | undefined
  businessAddress?:   string | null | undefined
  catalogMode?:       'home' | 'productos' | 'marcas'
  initialCategory?:   string | null
  initialSub?:        string | null
  initialQuery?:      string | null
  /** Deporte preseleccionado (?deporte=<slug>); si ningún producto lo tiene se ignora. */
  initialDeporte?:    string | null
  /** Marca preseleccionada (tile "Comprá por marca": ?marca=<id>). */
  initialBrandId?:    number | null
  /** Tallas preseleccionadas (?talla=EU+45&talla=XL). */
  initialTallas?:     string[]
  landingSections?:   RenderableLandingSection[]
  /** Cartelera de campaña activa (grid premium 1+4); null/omitida = bloque de colección de siempre */
  cartelera?:         CarteleraData | null
  brands?:            CatalogBrand[]
  /** Link "200K" del header: solo si la config del Kit está activa y pide mostrarse. */
  showKitLink?:       boolean
  /** Vitrina de marca: `products` ya viene acotado a la marca; sin nav al resto del catálogo y fichas con ?vitrina=. */
  vitrina?:           VitrinaContext
  /** Sinónimos de búsqueda del negocio (settings.search_synonyms); [] = búsqueda de siempre. */
  searchSynonyms?:    SynonymGroups
  /** Franja de confianza de la home (settings.trust_strip); sin valor, los textos de siempre. */
  trustStrip?:        readonly TrustItem[]
  /** Fecha de negocio YYYY-MM-DD (America/Caracas) calculada en el servidor: semilla de la rotación diaria de Novedades. */
  dayKey?:            string
  /** Foto de cada deporte para las tarjetas de la portada (propia o automática). */
  deporteFotos?:      Record<string, DeporteFoto>
}

export interface CatalogBrand {
  id:          number
  name:        string
  image_url:   string | null
  search_term: string
}

/* ── Helpers ─────────────────────────────────────────────────── */

/** Cards de la sección Novedades (grid 4×2 del mockup: 8 productos). */
const NOVEDADES_COUNT = 8
/** Novedades rota a diario entre los N ingresos más recientes (con stock y foto). */
const NOVEDADES_POOL = 40
/** Tope por categoría en la rotación (evita un día con 8 cauchos). */
const NOVEDADES_MAX_PER_CATEGORY = 2

// TODO(Carlos/Daniel): copy SIN CONFIRMAR. Tomado tal cual de las "ideas de
// diseño" en .doc/PLAN_TRABAJO_OnBike_ActivoPOS.md (Gran Fondo 200K, Zafeti,
// líneas de marca) -- son hechos reales del negocio según ese documento, pero
// nadie validó todavía el TEXTO exacto (títulos/subtítulos) como copy final
// de producción. No dar por aprobado hasta que Carlos confirme con Daniel.
// Mini-banners temáticos intercalados entre secciones (patrón Walmart de
// bloques, sin urgencia ni descuentos) — contenido fijo del tenant OnBike.
const MINI_BANNERS: { title: string; subtitle: string }[] = [
  { title: 'Gran Fondo Virgen del Valle 200K', subtitle: 'El evento insignia del ciclismo en Margarita — prepárate con nosotros' },
  { title: 'Agentes autorizados Zafeti',        subtitle: 'Indumentaria y uniformes oficiales para ciclismo' },
  { title: 'Garmin · Oakley · Kask',            subtitle: 'Líneas de marca disponibles en tienda' },
]

/* ── Component ───────────────────────────────────────────────── */

function GrillaTienda({ className, children }: { className?: string; children: ReactNode }) {
  return <AdaptiveGrid max={{ mobile: 2, tablet: 3, desktop: 3, wide: 4 }} className={className}>{children}</AdaptiveGrid>
}

export function CatalogoGrid({
  businessId,
  products,
  categories,
  categoryColors,
  categoryImages,
  slug,
  rate,
  currency,
  paymentMethods,
  businessPhone,
  businessName,
  businessLogo,
  businessCity,
  businessDesc,
  heroCover,
  heroCovers,
  businessHours,
  businessInstagram,
  catalogMode = 'home',
  deporteFotos = {},
  initialCategory = null,
  initialSub = null,
  initialQuery = null,
  initialDeporte = null,
  initialBrandId = null,
  initialTallas = [],
  landingSections = [],
  cartelera = null,
  brands = [],
  showKitLink = false,
  vitrina,
  searchSynonyms = NO_SYNONYMS,
  trustStrip = DEFAULT_TRUST_STRIP,
  dayKey = '',
}: Props) {
  const href = useCatalogHref(slug)
  const { bsSoloTotal } = useCobroFlags()
  const { showUsd, showBs } = currencyVisibility(currency, bsSoloTotal)
  const router = useRouter()
  // Ficha de producto: en vitrina conserva el contexto de marca (?vitrina=) para que la ficha siga acotada.
  const productHref = (id: number): string => {
    const sp = new URLSearchParams()
    if (vitrina) sp.set('vitrina', vitrina.marca)
    filterTallas.forEach(t => sp.append('talla', t))
    const qs = sp.toString()
    return href(`/p/${id}${qs ? `?${qs}` : ''}`)
  }
  const { cart, cartOpen, setCartOpen, checkoutOpen, addToCart: addItemToCart } = useCart()

  // Estado inicial desde la URL (no desde las props: tras "atrás" la URL manda). Valores que no existen en el catálogo se ignoran.
  const urlInit = useInitialCatalogState()
  const validCategory = (c: string | null): string | null => (c && (c === FEATURED_KEY || categories.includes(c)) ? c : null)
  const validSub = (c: string | null, s: string | null): string | null => {
    const key = s ? subcategoryKey(s) : null
    return c && key && products.some(p => p.categoryName === c && p.subcategory && subcategoryKey(p.subcategory) === key) ? key : null
  }
  const [activeCategory, setActiveCategory] = useState<string | null>(() => validCategory(urlInit.categoria))
  const [activeSub,      setActiveSub]      = useState<string | null>(() => validSub(validCategory(urlInit.categoria), urlInit.sub))
  const [query,          setQuery]          = useState(urlInit.buscar)
  const [orden,          setOrden]          = useState<CatalogSort>(urlInit.orden)
  const [filterTallas, setFilterTallas] = useState<string[]>(urlInit.talla)

  // "¿Qué practicas?": deportes leídos de la línea "Deportes:" de la descripción. Sin esa línea
  // en ningún producto la lista queda vacía y no se muestra nada. En vitrina de marca no aplica.
  const deportes = useMemo(
    () => (vitrina ? [] : deportesDeProductos(products.map(p => p.description))),
    [products, vitrina],
  )
  const [deporte, setDeporte] = useState<string | null>(
    () => (urlInit.deporte && deportes.some(d => d.slug === urlInit.deporte) ? urlInit.deporte : null),
  )
  const deporteCounts = useMemo(() => contar(products, p => parseDeportes(p.description).map(d => d.slug)), [products])
  const deportesPrincipales = deportes.filter(d => (deporteCounts.get(d.slug) ?? 0) >= MIN_PRODUCTOS_DEPORTE)
  // Género (products.gender). Sin ningún producto clasificado no se muestra nada ni se aplica ?genero. En vitrina de marca no aplica.
  const hayGenero = useMemo(() => !vitrina && products.some(p => isGenero(p.gender)), [products, vitrina])
  const [genero, setGenero] = useState<GeneroFiltro | null>(() => (hayGenero ? urlInit.genero : null))
  // Texto buscable por producto (nombre + categoría + descripción), sin tildes ni mayúsculas.
  const searchText = useMemo(
    () => new Map(products.map(p => [p.id, plano(`${p.name} ${p.brandName ?? ''} ${p.categoryName ?? ''} ${p.description ?? ''}`)])),
    [products],
  )

  // La ÚLTIMA acción del usuario manda: el buscador y los filtros (categoría, subcategoría, marca, "¿Qué practicas?", género) no se combinan.
  // Escribir en el buscador limpia los filtros; tocar un filtro limpia el texto.
  const onSearchInput = (v: string): void => {
    setQuery(v)
    if (!v.trim()) return
    setActiveCategory(null); setActiveSub(null); setDeporte(null); setGenero(null); setFilterCategories([]); setFilterBrands([]); setFilterTallas([])
  }

  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(null)
  const [modalQty,       setModalQty]       = useState(1)
  const [catMenuOpen,    setCatMenuOpen]    = useState(false)
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [infoOpen,       setInfoOpen]       = useState(false)
  const footerVisible = useFooterVisible()
  // El pie pide "Búsqueda" / "Info" sin conocer este grid: se registran aquí (lib/catalog/acciones.ts).
  useEffect(() => {
    const quitarBuscar = registrarAccion('buscar', () => {
      const barra = document.querySelector<HTMLInputElement>('[data-testid="catalog-search-desktop"] input')
      if (barra?.offsetParent) { window.scrollTo({ top: 0, behavior: 'smooth' }); barra.focus() } else setSearchExpanded(true)
    })
    const quitarInfo = registrarAccion('info', () => setInfoOpen(true))
    return () => { quitarBuscar(); quitarInfo() }
  }, [])
  const [visibleCount,   setVisibleCount]   = useState(urlInit.pagina * PAGE_SIZE)
  const [spyCategory,    setSpyCategory]    = useState<string | null>(null)
  const [modalImageIndex, setModalImageIndex] = useState(0)
  const [selectedVariantId, setSelectedVariantId] = useState<number | null>(null)

  // Búsqueda por código y SKU de variante, "Ref" en la descripción, etc.: el servidor (misma búsqueda que Productos y el POS,
  // solo productos visibles) devuelve los ids; el filtro local por nombre/categoría sigue funcionando sin red.
  const [serverHits, setServerHits] = useState<Map<number, { value: string | null }>>(() => new Map())
  // Lo que la API añade cuando la búsqueda no dio nada: texto corregido ("sapatos" → "zapatos") y sugerencias.
  const [searchMeta, setSearchMeta] = useState<{ de: string; a: string } | null>(null)
  const [sugeridos, setSugeridos] = useState<number[]>([])
  const [sugCats, setSugCats] = useState<string[]>([])
  // "Buscar exactamente": sin corrección ni servidor, solo el filtro local con lo escrito.
  const [exacto, setExacto] = useState(false)
  useEffect(() => { setExacto(false) }, [query])
  useEffect(() => {
    const q = query.trim()
    if (exacto || (q.length < 3 && !hasSizeQuery(q))) { setServerHits(new Map()); setSearchMeta(null); setSugeridos([]); setSugCats([]); return }
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/catalog/${slug}/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        if (!r.ok) return
        const j = (await r.json()) as {
          results?: Array<{ id: number; matched_variant_value: string | null }>
          corregido_de?: string; corregido_a?: string
          sugerencias?: { productos: number[]; categorias: Array<{ nombre: string }> }
        }
        setServerHits(new Map((j.results ?? []).map(h => [h.id, { value: h.matched_variant_value }])))
        setSearchMeta(j.corregido_de && j.corregido_a ? { de: j.corregido_de, a: j.corregido_a } : null)
        setSugeridos(j.sugerencias?.productos ?? [])
        setSugCats((j.sugerencias?.categorias ?? []).map(c => c.nombre))
      } catch { /* cancelado o sin red: queda el filtro local */ }
    }, 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [query, slug, exacto])

  // Pistola de código de barras: escribe los dígitos y envía Enter → abre el producto del código exacto (o el único resultado).
  const goToExactMatch = async () => {
    const q = query.trim()
    if (q.length < 3) return
    try {
      const r = await fetch(`/api/catalog/${slug}/search?q=${encodeURIComponent(q)}`)
      if (!r.ok) return
      const j = (await r.json()) as { results?: Array<{ id: number; matched_variant_id: number | null }> }
      const all = j.results ?? []
      const exact = all.filter(h => h.matched_variant_id !== null)
      const target = exact.length === 1 ? exact[0] : all.length === 1 ? all[0] : null
      // En vitrina el código exacto de un producto de otra marca no saca al visitante de la vitrina.
      if (target && (!vitrina || products.some(p => p.id === target.id))) router.push(productHref(target.id))
    } catch { /* sin red: no hace nada */ }
  }
  const onSearchEnter = (e: { key: string; preventDefault: () => void }) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    // En Marcas no hay grilla de productos: Enter lleva los resultados a la Tienda.
    if (catalogMode === 'marcas') { if (query.trim()) router.push(href(`/productos?buscar=${encodeURIComponent(query.trim())}`)); return }
    settleSearchSoon(); void goToExactMatch()
  }
  const [variantError,    setVariantError]    = useState(false)
  const [selectedDim1,    setSelectedDim1]    = useState<string | null>(null)
  const [showBackTop,    setShowBackTop]    = useState(false)
  const [heroIdx,        setHeroIdx]        = useState(0)
  const [activePriceRange, setActivePriceRange] = useState<{ min: number; max: number } | null>(urlInit.precio)
  // Panel de filtros real de /productos (precio + marca + categoría, AND
  // combinado con lo que ya filtre el sidebar/búsqueda). filterCategories es
  // multi-select, independiente del sidebar (activeCategory, single-select).
  const [filterPanelOpen,   setFilterPanelOpen]   = useState(false)
  const [filterCategories,  setFilterCategories]  = useState<string[]>(urlInit.cats)
  const brandNames = (ids: number[]): string[] => brands.filter(b => ids.includes(b.id)).map(b => b.name)
  const [filterBrands,      setFilterBrands]      = useState<string[]>(
    () => brandNames(urlInit.marca.length ? urlInit.marca : initialBrandId ? [initialBrandId] : []),
  )

  useCatalogUrlSync(
    {
      buscar: query, categoria: activeCategory, sub: activeSub, deporte, genero, talla: filterTallas, cats: filterCategories,
      // En la vitrina de una marca la marca ya va en la ruta.
      marca: vitrina ? [] : brands.filter(b => filterBrands.includes(b.name)).map(b => b.id),
      precio: activePriceRange, orden, pagina: Math.ceil(visibleCount / PAGE_SIZE),
    },
    (s: CatalogUrlState) => {
      setQuery(s.buscar); setActiveCategory(validCategory(s.categoria)); setActiveSub(validSub(validCategory(s.categoria), s.sub))
      setDeporte(s.deporte && deportes.some(d => d.slug === s.deporte) ? s.deporte : null)
      setGenero(hayGenero ? s.genero : null)
      setFilterTallas(s.talla); setFilterCategories(s.cats); setFilterBrands(brandNames(s.marca))
      setActivePriceRange(s.precio); setOrden(s.orden); setVisibleCount(s.pagina * PAGE_SIZE)
      setSearchExpanded(false); setCatMenuOpen(false); setFilterPanelOpen(false)
    },
  )

  const closeRef  = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const categoryTrackRef = useRef<HTMLDivElement>(null)
  const headerRef = useRef<HTMLElement>(null)
  // Transparente solo sobre el hero de la portada (la única ruta con portada de negocio); /tienda y /marca nacen sólidos.
  const overHero = (heroCovers?.length ?? 0) > 0 || !!heroCover
  const isScrolled = useHeaderSolid(headerRef, overHero)

  // El scroll vive en `.root` (page.tsx), no en window. El header es hijo directo
  // de `.root`, así que su parentElement es el contenedor scrolleable.
  const getScroller = (): HTMLElement | null => headerRef.current?.parentElement ?? null

  const scrollToTop = () => {
    getScroller()?.scrollTo({ top: 0, behavior: 'smooth' })
  }
  useCatalogScrollRestore(slug, getScroller)

  // Muestra "volver al inicio" tras bajar una pantalla + header desktop pasa
  // a glass (blur) recién al scrollear -- mismo listener, un solo scroll.
  useEffect(() => {
    const scroller = getScroller()
    if (!scroller) return
    const onScroll = () => {
      setShowBackTop(scroller.scrollTop > scroller.clientHeight * 2)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])

  const hasFeatured = useMemo(() => products.some(p => p.isFeatured), [products])
  const initials    = getInitials(businessName)

  // Sin created_at en CatalogProduct — badge 'nuevo' como proxy de ingreso reciente
  const nuevosIngresos = useMemo(() =>
    products
      .filter(p => p.badge === 'nuevo' && !p.outOfStock)
      .slice(0, 8)
  , [products])

  // Hidratación local de overrides por slot (ver landing-sections.ts): el
  // config ya resolvió IDs válidos server-side (page.tsx), acá solo se
  // mapean contra `products` (ya en scope) para recuperar el CatalogProduct
  // completo -- NovedadesSection/renderCompactRow necesitan la forma
  // completa (badge, stock, variantes), no el shape reducido de config.
  const productByIdLocal = useMemo(() => new Map(products.map(p => [p.id, p])), [products])
  const slotSections = useMemo(() => {
    const map = new Map<string, Extract<RenderableLandingSection, { type: 'product_list' }>>()
    for (const s of landingSections) {
      if (s.type === 'product_list' && s.config.slot && !map.has(s.config.slot)) map.set(s.config.slot, s)
    }
    return map
  }, [landingSections])
  const resolveSlotItems = (slot: string, max: number): CatalogProduct[] => {
    const section = slotSections.get(slot)
    if (!section) return []
    return section.config.products
      .flatMap(p => { const full = productByIdLocal.get(p.id); return full && !full.outOfStock ? [full] : [] })
      .slice(0, max)
  }

  // Novedades: primero los marcados 'nuevo'; se completa con los ingresos más
  // recientes (id descendente como proxy: CatalogProduct no trae created_at).
  // Solo productos con stock; sin ninguno, la sección no se renderiza.
  // Se recorta a múltiplo de 4 (no solo NOVEDADES_COUNT): el grid es 4 col
  // desktop / 2 col mobile, y 4 es múltiplo de ambas -- evita la última fila
  // incompleta (ej. 6 items en grid de 4 dejaba 2 columnas vacías) sin
  // depender de que siempre haya exactamente NOVEDADES_COUNT disponibles.
  // Override 'novedades' (admin) reemplaza la selección automática cuando
  // produce al menos una fila completa; si no, cae al cálculo de siempre
  // -- la sección nunca queda vacía por un override mal configurado.
  const novedades = useMemo(() => {
    const overrideItems = resolveSlotItems('novedades', NOVEDADES_COUNT)
    const overrideRows   = Math.floor(overrideItems.length / 4) * 4
    if (overrideRows > 0) return overrideItems.slice(0, overrideRows)

    const inStock   = products.filter(p => !p.outOfStock)
    // Solo con foto (una tarjeta vacía en la portada se ve peor que repetir);
    // si no alcanzan para una fila, se usan todos los que tienen stock.
    const withPhoto = inStock.filter(p => p.image !== null || p.images.length > 0)
    const base      = withPhoto.length >= 4 ? withPhoto : inStock
    const flagged   = base.filter(p => p.badge === 'nuevo')
    const recent    = base.filter(p => p.badge !== 'nuevo').sort((a, b) => b.id - a.id)
    // Rotación diaria: los marcados 'nuevo' primero; el resto, sorteo con
    // semilla del día entre los NOVEDADES_POOL más recientes (mismo resultado
    // para todos ese día, en servidor y cliente). Sin dayKey: orden de siempre.
    const available = dayKey
      ? pickDaily(flagged, recent.slice(0, NOVEDADES_POOL), `${dayKey}:novedades`, NOVEDADES_COUNT, NOVEDADES_MAX_PER_CATEGORY)
      : [...flagged, ...recent].slice(0, NOVEDADES_COUNT)
    const fullRows = Math.floor(available.length / 4) * 4
    return available.slice(0, fullRows)
  }, [products, slotSections, dayKey])

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of products) {
      if (p.categoryName) map.set(p.categoryName, (map.get(p.categoryName) ?? 0) + 1)
    }
    return map
  }, [products])
  // Chips "Populares": las 6 categorías con más productos.
  const populares = useMemo(() => [...categories].map(c => ({ c, n: categoryCounts.get(c) ?? 0 })).filter(x => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 6).map(x => x.c), [categories, categoryCounts])


  // Categoría de contexto para el bar de subcategorías: en modo filtrado es
  // activeCategory; en browse sigue a la sección visible (scroll-spy).
  const subcatContext = activeCategory && activeCategory !== FEATURED_KEY
    ? activeCategory
    : spyCategory

  // activeSub guarda la CLAVE normalizada; el chip muestra la escritura más frecuente.
  const subcategoriesForActive = useMemo(() => {
    if (!subcatContext) return []
    return subcategoryChips(products.filter(p => p.categoryName === subcatContext).map(p => p.subcategory))
  }, [products, subcatContext])

  // Reset de sub al cambiar de categoría; no en el montaje (conserva ?sub= inicial).
  const prevCategory = useRef(activeCategory)
  useEffect(() => {
    if (prevCategory.current === activeCategory) return
    prevCategory.current = activeCategory
    setActiveSub(null)
  }, [activeCategory])

  // Auto-avance del slider del hero — pausa si solo hay 0-1 imagen
  useEffect(() => {
    const covers = heroCovers ?? (heroCover ? [heroCover] : [])
    if (covers.length <= 1) return
    const t = setInterval(() => setHeroIdx(i => (i + 1) % covers.length), 5000)
    return () => clearInterval(t)
  }, [heroCovers, heroCover])

  // Focus the search input when the lupa expands it
  useEffect(() => {
    if (searchExpanded) {
      const t = setTimeout(() => searchRef.current?.focus(), 50)
      return () => clearTimeout(t)
    }
  }, [searchExpanded])

  // Búsqueda por palabras: todas deben aparecer (en cualquier orden) en nombre + categoría + descripción.
  const busqueda = useMemo(() => {
    if (!plano(query).trim()) return products
    // Con talla ("XL", "talla 12,5") manda solo el servidor: el filtro local por substring traería "M" dentro de cualquier palabra.
    const bySize = hasSizeQuery(query)
    return products.filter(p => serverHits.has(p.id) || (!bySize && matchesWords(searchText.get(p.id) ?? '', query, searchSynonyms)))
  }, [products, query, serverHits, searchText, searchSynonyms])

  const filtros: FiltrosTienda = {
    deporte, genero, categoria: activeCategory, sub: activeSub, cats: filterCategories,
    marcas: brands.filter(b => filterBrands.includes(b.name)).map(b => b.id),
    tallas: filterTallas, precio: activePriceRange,
  }

  // Todos los filtros combinan en AND (ver facetas.ts).
  const visible = useMemo(
    () => sortCatalog(filtrar(busqueda, filtros), orden),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `filtros` se arma con estas mismas piezas
    [busqueda, brands, deporte, genero, activeCategory, activeSub, filterCategories, filterBrands, filterTallas, activePriceRange, orden],
  )

  // Reset paginación al CAMBIAR filtro o búsqueda — no al montar: la página que viene en la URL se respeta.
  const filtersKey = JSON.stringify([activeCategory, activeSub, query, deporte, genero, activePriceRange, filterCategories, filterBrands, filterTallas, orden])
  const lastFiltersKey = useRef(filtersKey)
  useEffect(() => {
    if (lastFiltersKey.current === filtersKey) return
    lastFiltersKey.current = filtersKey
    setVisibleCount(PAGE_SIZE)
  }, [filtersKey])

  // Pulso: un evento `search` cuando la búsqueda se asienta (1500 ms sin teclear, Enter o salir del campo),
  // nunca por el initialQuery del montaje ni por cada tecla. trackSearch reemplaza la consulta anterior si esta empieza igual.
  const lastTrackedQuery = useRef(urlInit.buscar.trim())
  const queryRef         = useRef(query)
  queryRef.current = query
  const visibleCountRef  = useRef(visible.length)
  visibleCountRef.current = visible.length
  // Con categoría/marca/precio activos `visible.length` no mide la búsqueda sola (un término que el catálogo SÍ tiene
  // saldría como "sin resultados"): en ese caso no se registra.
  const otherFiltersRef = useRef(false)
  otherFiltersRef.current = activeCategory !== null || filterCategories.length > 0 || filterBrands.length > 0 || filterTallas.length > 0 || activePriceRange !== null
  const settleSearch = (): void => {
    const q = queryRef.current.trim()
    if (q.length < 2 || q === lastTrackedQuery.current) return
    lastTrackedQuery.current = q
    if (otherFiltersRef.current) return
    trackSearch(q.slice(0, 60), visibleCountRef.current)
  }
  // Enter y blur esperan un instante: el filtro de servidor (sinónimos, códigos) responde ~250 ms después de teclear.
  const settleSearchSoon = (): void => { setTimeout(settleSearch, 350) }
  useEffect(() => {
    if (query.trim().length < 2) return
    const t = setTimeout(settleSearch, 1500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settleSearch solo lee refs
  }, [query])

  const paged     = visible.slice(0, visibleCount)

  // ── Modo browse: vitrina apilada por categoría con scroll-spy ──
  // Activo solo sin filtro de categoría real, precio ni búsqueda; Destacados y
  // subcategorías siguen usando el grid filtrado único de arriba.
  const browseMode = activeCategory === null && !query.trim() && !activePriceRange && !deporte && !genero
    && filterCategories.length === 0 && filterBrands.length === 0 && filterTallas.length === 0 && !orden

  const ORPHAN_KEY = '__otros__'

  const sections = useMemo(() => {
    const byCat = new Map<string, CatalogProduct[]>()
    for (const cat of categories) byCat.set(cat, [])
    const orphans: CatalogProduct[] = []
    for (const p of products) {
      const list = p.categoryName ? byCat.get(p.categoryName) : undefined
      if (list) list.push(p)
      else orphans.push(p)
    }
    const out = categories
      .map(name => ({ key: name, name, color: categoryColors[name] ?? null, items: byCat.get(name) ?? [] }))
      .filter(s => s.items.length > 0)
    if (orphans.length) out.push({ key: ORPHAN_KEY, name: 'Otros', color: null, items: orphans })
    return out
  }, [products, categories, categoryColors])

  // ── Restructuración patrón conversión (Flatsome-validated) — extrae hero/
  // banner-de-marca/foto-ambiente de Landing Sections para posicionarlos en
  // el orden fijo de la página, en vez del orden libre por `order` de DB.
  // El texto completo de story queda archivado (código intacto en
  // LandingSections.tsx, solo sin invocar acá). community se reconectó vía
  // listSections más abajo.
  const heroSection = useMemo(() =>
    landingSections.find((s): s is Extract<RenderableLandingSection, { type: 'hero' }> => s.type === 'hero')
  , [landingSections])

  const brandBannerSection = useMemo(() =>
    landingSections.find((s): s is Extract<RenderableLandingSection, { type: 'event_slider' }> => s.type === 'event_slider')
  , [landingSections])

  const ambientPhotoSection = useMemo(() =>
    landingSections.find((s): s is Extract<RenderableLandingSection, { type: 'story' }> => s.type === 'story')
  , [landingSections])

  // Restructuración a64526b reescribió el render entero y dejó de invocar
  // AnnouncementPopup (el componente y su lógica de localStorage seguían
  // intactos, solo nadie lo montaba) -- root cause de que el popup nunca
  // se viera funcionando pese a estar implementado.
  const popupSection = useMemo(() =>
    landingSections.find((s): s is Extract<RenderableLandingSection, { type: 'announcement_popup' }> => s.type === 'announcement_popup')
  , [landingSections])

  // Mismo caso que el popup: collection_grid (Línea 200K) quedó sin
  // extraer del restructure -- el mecanismo de render ya existe en
  // LandingSections.tsx, solo faltaba invocarlo acá.
  const collectionGridSection = useMemo(() =>
    landingSections.find((s): s is Extract<RenderableLandingSection, { type: 'collection_grid' }> => s.type === 'collection_grid')
  , [landingSections])

  // product_list con slot no es un bloque nuevo -- ya se consumió arriba
  // (novedades/columnas), excluido acá para no duplicarlo en pantalla.
  // community viaja con las listas: page.tsx ya trae solo las visibles y
  // ordenadas por `order`, así que respeta el orden del admin entre ellas.
  const listSections = useMemo(() =>
    landingSections.filter(s => (s.type === 'product_list' && !s.config.slot) || s.type === 'category_list' || s.type === 'community')
  , [landingSections])

  // Primera categoría no vacía, mismo orden que el admin definió en
  // Configuración > Categorías — proxy real de "categoría más relevante"
  // sin inventar un campo de popularidad que no existe.
  const topCategorySection = sections.find(s => s.key !== ORPHAN_KEY) ?? null

  // Grid final mixto — 4 columnas por criterio real disponible (badge nuevo,
  // isFeatured, categorías siguientes). Nunca fuerza 4 columnas fabricadas:
  // si hay menos señales reales, hay menos columnas. Hasta 6 productos por
  // columna (patrón Flatsome Classic Shop: 4-6 filas). Cada columna con su
  // propio largo real -- NO se recorta todo al mínimo de la más corta: una
  // categoría con 1 solo producto (ej. Óptica) no puede arrastrar a una con
  // 91 (Bicicletas) a mostrar también 1. Columnas dispares es el estado
  // real del catálogo, no un hueco que tapar con menos contenido.
  const finalGridColumns = useMemo(() => {
    const cols: { title: string; items: CatalogProduct[] }[] = []
    if (nuevosIngresos.length) cols.push({ title: 'Nuevo', items: nuevosIngresos.slice(0, 6) })
    const featured = products.filter(p => p.isFeatured)
    if (featured.length) cols.push({ title: 'Destacado', items: featured.slice(0, 6) })
    for (const s of sections) {
      if (cols.length >= 4) break
      if (s.key === ORPHAN_KEY) continue
      if (cols.some(c => c.title === s.name)) continue
      cols.push({ title: s.name, items: s.items.slice(0, 6) })
    }
    const base = cols.slice(0, 4)
    // Override por columna (admin) -- reemplaza SOLO esa posición, las otras
    // 3 siguen con el cálculo automático de siempre. Sin overrides guardados,
    // `base` sale intacto (zero-diff visual).
    return (['columna_1', 'columna_2', 'columna_3', 'columna_4'] as const)
      .map((slot, i) => {
        const section = slotSections.get(slot)
        if (!section) return base[i]
        const items = resolveSlotItems(slot, 6)
        if (items.length === 0) return base[i]
        return { title: section.config.titulo ?? base[i]?.title ?? 'Sección', items }
      })
      .filter((c): c is { title: string; items: CatalogProduct[] } => Boolean(c))
  }, [nuevosIngresos, products, sections, slotSections])

  const catSectionRefs = useRef<Map<string, HTMLElement>>(new Map())

  // Scroll-spy: resalta el tab de la sección más visible (solo en browse)
  useEffect(() => {
    if (!browseMode || sections.length < 2) return
    const observer = new IntersectionObserver(
      entries => {
        let best: IntersectionObserverEntry | null = null
        for (const e of entries) {
          if (e.isIntersecting && (!best || e.intersectionRatio > best.intersectionRatio)) best = e
        }
        if (best) {
          const key = best.target.getAttribute('data-cat-key')
          if (key) {
            const resolved = key === ORPHAN_KEY ? null : key
            setSpyCategory(prev => {
              // Centra el chip del tab en el track horizontal cuando el scroll-spy
              // cambia de categoría — antes solo pasaba en clicks explícitos de tab.
              if (resolved && resolved !== prev) centerChip(resolved)
              return resolved
            })
          }
        }
      },
      { rootMargin: '-12% 0px -70% 0px', threshold: [0, 0.15, 0.4] },
    )
    Array.from(catSectionRefs.current.values()).forEach(el => observer.observe(el))
    return () => observer.disconnect()
  }, [browseMode, sections])

  // addToCart adapta la forma de CatalogProduct al item plano que espera CartContext
  const addToCart = (product: CatalogProduct, qty: number, variant?: CatalogProductVariant) => {
    addItemToCart({
      product_id:    product.id,
      name:          product.name,
      qty,
      price_usd:     product.priceUsd + (variant?.precio_extra ?? 0),
      divisa_usd:    product.divisaUsd != null ? product.divisaUsd + (variant?.precio_extra ?? 0) : undefined,
      image_url:     product.image,
      variant_id:    variant?.id,
      variant_label: variant ? `${capitalize(variant.tipo)}: ${variant.valor}` : undefined,
    })
  }

  // Centra el chip activo dentro del track horizontal
  const centerChip = (cat: string) => {
    const track = categoryTrackRef.current
    if (!track) return
    const activeBtn = track.querySelector<HTMLElement>(`[data-category="${cat}"]`)
    if (!activeBtn) return
    const trackRect = track.getBoundingClientRect()
    const btnRect   = activeBtn.getBoundingClientRect()
    const scrollLeft = track.scrollLeft + (btnRect.left - trackRect.left)
      - (trackRect.width / 2) + (btnRect.width / 2)
    track.scrollTo({ left: scrollLeft, behavior: 'smooth' })
  }

  // Entra en modo filtrado (Destacados / desde el menú de categorías)
  const selectCategory = (cat: string | null) => {
    setQuery('')
    setActivePriceRange(null)
    setActiveCategory(cat)
    if (cat && cat !== FEATURED_KEY) centerChip(cat)
  }

  // Navegación pura (paradigma food): scrollea a la sección sin filtrar
  const scrollToSection = (cat: string | null) => {
    setActiveCategory(null)
    setActiveSub(null)
    setQuery('')
    setActivePriceRange(null)
    if (cat === null) {
      setSpyCategory(null)
      scrollToTop()
      return
    }
    setSpyCategory(cat)
    centerChip(cat)
    // Espera un frame por si venimos de modo filtrado y la sección aún no montó
    requestAnimationFrame(() => {
      const el = catSectionRefs.current.get(cat)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  // Resaltado del tab: en browse sigue al scroll-spy; Destacados es filtro real
  const tabActive = (cat: string | null): boolean => {
    if (cat === FEATURED_KEY) return activeCategory === FEATURED_KEY
    return browseMode && spyCategory === cat
  }

  const openModal  = (p: CatalogProduct) => {
    setSelectedProduct(p); setModalQty(1); setModalImageIndex(0)
    setSelectedVariantId(null); setVariantError(false); setSelectedDim1(null)
  }
  const closeModal = () => setSelectedProduct(null)

  // Scroll lock — solo cubre el modal de producto; el drawer/checkout del
  // carrito bloquea su propio scroll dentro de CartDrawer (mismo cartOpen).
  useEffect(() => {
    const locked = !!selectedProduct
    document.body.style.overflow = locked ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [selectedProduct])

  // Escape key
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (catMenuOpen)     { setCatMenuOpen(false); return }
      if (searchExpanded)  { setSearchExpanded(false); setQuery(''); return }
      if (selectedProduct) { closeModal(); return }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [selectedProduct, catMenuOpen, searchExpanded])

  // Focus trap del modal de producto
  useEffect(() => {
    if (!selectedProduct) return
    const t = setTimeout(() => closeRef.current?.focus(), 50)
    return () => clearTimeout(t)
  }, [selectedProduct])

  const selP = selectedProduct

  const variantGroups = useMemo(() => {
    if (!selP?.variants.length) return [] as { tipo: string; options: CatalogProductVariant[] }[]
    const map = new Map<string, CatalogProductVariant[]>()
    for (const v of selP.variants) {
      if (!map.has(v.tipo)) map.set(v.tipo, [])
      map.get(v.tipo)!.push(v)
    }
    return Array.from(map.entries()).map(([tipo, options]) => ({ tipo, options }))
  }, [selP])

  const selectedVariant = selP?.variants.find(v => v.id === selectedVariantId) ?? null

  // Cap de cantidad: stock de la variante elegida, o del producto si no hay
  // variante seleccionada (o no tiene variantes). null (servicios) = sin tope.
  const availableStock = selectedVariant
    ? (selectedVariant.stock ?? STATUS_QTY_CAP)
    : (selP?.stockQty ?? (selP?.stockHidden ? STATUS_QTY_CAP : Infinity))

  // Si el stock disponible baja (cambio de variante) por debajo de la
  // cantidad ya elegida, la re-ajusta — evita overselling al cambiar de talla.
  useEffect(() => {
    setModalQty(q => Math.min(q, Math.max(1, availableStock)))
  }, [availableStock])

  // Variantes combinadas (talla+color…): combination_key = "S-Azul", tipo = "talla+color".
  // every() y no some(): con una sola variante sin combination_key, el map de
  // abajo hace .split() sobre null y tumba el catalogo. Mixto => se trata legacy.
  const isCombinedVariant = !!selP && selP.variants.length > 0 && selP.variants.every(v => v.combination_key)
  const combinedDimLabels = isCombinedVariant ? (selP!.variants[0]?.tipo ?? '').split('+') : []
  const combinedDim1Label = combinedDimLabels[0] ?? 'Talla'
  const combinedDim2Label = combinedDimLabels[1] ?? 'Color'
  const combinedDim1Options = isCombinedVariant
    ? Array.from(new Set(selP!.variants.map(v => v.combination_key!.split('-')[0])))
    : []
  const combinedDim2Options = isCombinedVariant && selectedDim1 !== null
    ? selP!.variants.filter(v => v.combination_key!.startsWith(`${selectedDim1}-`))
    : []

  // La Tienda va a 4 columnas desde 1280 y se alinea con el título; el resto usa la grilla de siempre.
  const Grilla = catalogMode === 'productos' ? GrillaTienda : AdaptiveGrid
  const claseGrilla = catalogMode === 'productos' ? `${styles.productsGrid} ${styles.tiendaGrid}` : styles.productsGrid

  const clearFilters = (): void => {
    setQuery(''); setActiveCategory(null); setActiveSub(null); setDeporte(null); setGenero(null)
    setFilterCategories([]); setFilterTallas([]); setActivePriceRange(null); setOrden('')
    if (!vitrina) setFilterBrands([])
  }

  // "Sin resultados": Categorías (tarjetas con conteo y foto de un destacado) y Parecidos (carrusel), todo con lo ya cargado.
  const conFoto = (cat: string): string | null => {
    const de = products.filter(p => p.categoryName === cat && p.image)
    return (de.find(p => p.isFeatured) ?? de[0])?.image ?? null
  }
  const catsSugeridas = (sugCats.length > 0 ? sugCats.filter(c => categories.includes(c)) : []).concat(
    [...categories].filter(c => (categoryCounts.get(c) ?? 0) > 0).sort((a, b) => (categoryCounts.get(b) ?? 0) - (categoryCounts.get(a) ?? 0)),
  )
  const categoriasSin: CategoriaTarjeta[] = Array.from(new Set(catsSugeridas)).slice(0, 4).map(c => ({
    name: c, count: categoryCounts.get(c) ?? 0, image: conFoto(c), href: href(`/productos?categoria=${encodeURIComponent(c)}`),
  }))
  const idsParecidos = sugeridos.length > 0 ? sugeridos : products.filter(p => p.isFeatured).map(p => p.id)
  const parecidosSin: ParecidoTarjeta[] = idsParecidos.map(id => products.find(p => p.id === id)).filter((p): p is CatalogProduct => !!p).slice(0, 6).map(p => ({
    id: p.id, name: p.name, href: productHref(p.id), image: p.image, priceUsd: p.priceUsd, priceBs: p.priceBs, divisaUsd: p.divisaUsd,
    consultar: p.catalogVisibility === 'on_request', atributo: parseDeportes(p.description)[0]?.label ?? p.subcategory ?? null,
  }))
  const sinResultados = (
    <SinResultados query={query} phone={businessPhone ?? null} categorias={categoriasSin} parecidos={parecidosSin}
      onCategoria={c => { clearFilters(); setActiveCategory(c); setSearchExpanded(false) }} />
  )

  const porDeporte = contar(filtrar(products, filtros, ['deporte']), p => parseDeportes(p.description).map(d => d.slug))
  const chipsDeporte = deportes
    .filter(d => d.slug === deporte || (deportesPrincipales.includes(d) && (porDeporte.get(d.slug) ?? 0) > 0))
    .map(d => ({ slug: d.slug, label: d.label, total: porDeporte.get(d.slug) ?? 0 }))
  const elegirDeporte = (slugDeporte: string): void => {
    if (deporte !== slugDeporte) track({ type: 'deporte_select', deporte: slugDeporte })
    setQuery('')
    setDeporte(deporte === slugDeporte ? null : slugDeporte)
  }
  const marcasElegidas = vitrina ? [] : filterBrands
  const filtrosEnPanel = (genero ? 1 : 0) + filterCategories.length + marcasElegidas.length + filterTallas.length + (activePriceRange ? 1 : 0)

  const deporteLabel = deportes.find(d => d.slug === deporte)?.label ?? null
  const subLabel = activeSub ? subcategoriesForActive.find(c => c.key === activeSub)?.label ?? activeSub : null
  const categoriaLabel = activeCategory === FEATURED_KEY ? 'Destacados' : activeCategory ? nombreCategoria(activeCategory) : null
  const partesTitulo = [
    categoriaLabel, subLabel, ...filterCategories.map(nombreCategoria), deporteLabel,
    genero ? GENERO_LABEL[genero] : null, ...marcasElegidas, query.trim() ? `“${query.trim()}”` : null,
  ].filter((x): x is string => !!x)
  const migasBase: Miga[] = [
    { label: 'Inicio', href: href() },
    { label: 'Tienda', onClick: partesTitulo.length > 0 || filtrosEnPanel > 0 ? clearFilters : undefined },
    ...(categoriaLabel ? [{ label: categoriaLabel, onClick: () => { setActiveSub(null); setDeporte(null); setGenero(null) } }] : []),
    ...(deporteLabel ? [{ label: deporteLabel }] : []),
  ]
  // La última miga es la página actual: no lleva a ningún lado.
  const migas = migasBase.map((m, i) => (i === migasBase.length - 1 ? { label: m.label } : m))

  // Lateral y hoja de categorías: cuentan con todo lo demás aplicado, menos categoría y precio (elegir categoría lo limpia).
  const enCategorias = filtrar(products, filtros, ['categoria', 'sub', 'precio'])
  const porCategoria = contar(enCategorias, p => (p.categoryName ? [p.categoryName] : []))
  const subItems = (cat: string) => {
    const lista = enCategorias.filter(p => p.categoryName === cat)
    const porSub = contar(lista, p => (p.subcategory ? [subcategoryKey(p.subcategory)] : []))
    return subcategoryChips(lista.map(p => p.subcategory)).map(c => ({ key: c.key, label: c.label, total: porSub.get(c.key) ?? 0 }))
  }
  const destacados = enCategorias.filter(p => p.isFeatured).length
  const itemsCategorias: CategoriaItem[] = [
    { key: null, label: 'Todos', total: enCategorias.length },
    ...(destacados > 0 || activeCategory === FEATURED_KEY ? [{ key: FEATURED_KEY, label: 'Destacados', total: destacados }] : []),
    ...categories.filter(c => (porCategoria.get(c) ?? 0) > 0 || c === activeCategory).map(c => {
      const subs = subItems(c)
      return { key: c, label: nombreCategoria(c), total: porCategoria.get(c) ?? 0, desplegable: subs.length > 0, subs: c === activeCategory ? subs : undefined }
    }),
  ]
  const propsCategorias = {
    items: itemsCategorias,
    activa: activeCategory,
    sub: activeSub,
    onCategoria: (cat: string | null) => { setActiveSub(null); selectCategory(cat) },
    onSub: (cat: string, sub: string) => { setQuery(''); setActiveCategory(cat); setActiveSub(sub) },
  }

  const porMarca = contar(products, p => (p.brandId == null ? [] : [p.brandId]))

  const renderProductCard = (p: CatalogProduct, i: number, accentColor?: string | null, eager?: boolean) => (
    <ProductCard
      key={p.id}
      eager={eager}
      priority={eager === true && i === 0}
      p={{ ...p, hasVariants: p.variants.length > 0 }}
      index={i}
      href={productHref(p.id)}
      accentColor={accentColor}
      categoryColor={p.categoryName ? categoryColors[p.categoryName] : null}
    />
  )

  return (
    <>
      {/* ── Sticky header ──────────────────────────────────────── */}
      {/* Extraído a CatalogHeader.tsx (compartido con /kit-200k) -- misma
          nav/logo/iconCluster, esta vista solo aporta ref+isScrolled del
          scroller .root y los callbacks de buscar/info. */}
      <CatalogHeader
        ref={headerRef}
        slug={slug}
        businessName={businessName}
        businessLogo={businessLogo}
        businessCity={vitrina ? vitrina.brandName : businessCity}
        isScrolled={isScrolled}
        onSearchClick={() => setSearchExpanded(true)}
        onInfoClick={() => setInfoOpen(true)}
        showKitLink={showKitLink}
        vitrinaHref={vitrina?.href}
      />

      {/* ── H2: Navegación + búsqueda expandible (sticky) ──────── */}
      <div className={styles.navBar}>
        {searchExpanded ? (
          <div className={styles.searchExpanded} role="search">
            <Search size={16} className={styles.searchExpandedIcon} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              className={styles.searchExpandedInput}
              value={query}
              onChange={e => onSearchInput(e.target.value)}
              onKeyDown={onSearchEnter}
              onBlur={settleSearchSoon}
              placeholder="Buscar productos, marcas o modelos"
              aria-label="Buscar productos"
            />
            <button
              type="button"
              className={styles.searchExpandedClose}
              onClick={() => { setSearchExpanded(false); setQuery('') }}
              aria-label="Cerrar búsqueda"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={styles.navIconBtn}
              onClick={() => setCatMenuOpen(o => !o)}
              aria-label="Abrir menú"
              aria-expanded={catMenuOpen}
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            {/* navSearchBtnDesktopHidden: en desktop el buscar ya vive en el
                cluster del header (styles.desktopSearchBtn) -- mostrar los
                dos sería redundante. */}
            <button
              type="button"
              className={`${styles.navIconBtn} ${styles.navSearchBtnDesktopHidden}`}
              onClick={() => setSearchExpanded(true)}
              aria-label="Buscar productos"
            >
              <Search size={18} aria-hidden="true" />
            </button>

            {catalogMode !== 'home' && <CatalogSearchBar placeholder="Buscar productos, marcas o modelos" value={query} onChange={onSearchInput} onEnter={onSearchEnter} slug={slug} populares={populares} sinResultados={visible.length === 0 && query.trim() ? sinResultados : null} />}

            {catalogMode === 'productos' && <CategoriasHoja {...propsCategorias} />}

            {catalogMode === 'home' && !browseMode && (
              <div
                ref={categoryTrackRef}
                className={styles.categoryTrack}
                role="tablist"
                aria-label="Filtrar por categoría"
              >
                <button
                  role="tab"
                  aria-selected={tabActive(null)}
                  className={`${styles.categoryTab} ${tabActive(null) ? styles.categoryTabActive : ''}`}
                  onClick={() => scrollToSection(null)}
                >
                  Todos
                  <span className={styles.categoryTabCount}>{products.length}</span>
                </button>
                {hasFeatured && (
                  <button
                    role="tab"
                    data-category={FEATURED_KEY}
                    aria-selected={tabActive(FEATURED_KEY)}
                    className={`${styles.categoryTab} ${tabActive(FEATURED_KEY) ? styles.categoryTabActive : ''}`}
                    onClick={() => selectCategory(FEATURED_KEY)}
                  >
                    <Star size={13} aria-hidden="true" />
                    Destacados
                    <span className={styles.categoryTabCount}>{products.filter(p => p.isFeatured).length}</span>
                  </button>
                )}
                {categories.map(cat => (
                  <button
                    key={cat}
                    role="tab"
                    data-category={cat}
                    aria-selected={tabActive(cat)}
                    className={`${styles.categoryTab} ${tabActive(cat) ? styles.categoryTabActive : ''}`}
                    onClick={() => scrollToSection(cat)}
                  >
                    {nombreCategoria(cat)}
                    <span className={styles.categoryTabCount}>{categoryCounts.get(cat) ?? 0}</span>
                  </button>
                ))}
              </div>
            )}

            {catMenuOpen && (
              <>
                <div className={styles.catMenuBackdrop} onClick={() => setCatMenuOpen(false)} aria-hidden="true" />
                <div className={styles.catMenuDropdown} role="menu" aria-label="Menú">
                  {vitrina ? (
                    <Link href={vitrina.href} role="menuitem" className={styles.catMenuItem} onClick={() => setCatMenuOpen(false)}>Inicio</Link>
                  ) : (
                    <EntradasNav slug={slug} showKitLink={showKitLink} variante="menu" onElegir={() => setCatMenuOpen(false)} />
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>

      <div className={catalogMode === 'productos' ? styles.catalogLayout : undefined}>
        {/* ── Sidebar de categorías — solo desktop en modo productos ── */}
        {catalogMode === 'productos' && (
          <aside className={styles.catalogSidebar} aria-label="Categorías">
            <p className={styles.catalogSidebarTitle}>
              <Grid size={14} aria-hidden="true" />
              Categorías
            </p>
            <CategoriasLista {...propsCategorias} />
          </aside>
        )}

      <div className={catalogMode === 'productos' ? styles.catalogContent : undefined}>
      {/* ── Modo catálogo puro — sin hero/shelves, solo título + grid ── */}
      {catalogMode === 'productos' && (
        <div className={styles.catalogPageHeader}>
          {vitrina ? (
            <div className={styles.vitrinaHero}>
              {vitrina.brandImage && (
                <img src={vitrina.brandImage} alt="" className={styles.vitrinaHeroImg} />
              )}
              <div>
                <h1 className={styles.catalogPageTitle}>{vitrina.brandName}</h1>
                <p className={styles.catalogPageSubtitle}>Productos {vitrina.brandName} de {businessName}</p>
              </div>
            </div>
          ) : (
            <TituloTienda migas={migas} titulo={partesTitulo.join(' · ') || 'Tienda'} total={visible.length} mostrados={paged.length} />
          )}
          <div className={styles.catalogSearchRow}>
            <div className={styles.catalogSearchWrap}>
              <Search size={16} className={styles.catalogSearchIcon} aria-hidden="true" />
              <input
                type="search"
                className={styles.catalogSearchInput}
                placeholder="Buscar productos, marcas o modelos"
                value={query}
                onChange={e => onSearchInput(e.target.value)}
              onKeyDown={onSearchEnter}
                onBlur={settleSearchSoon}
                aria-label="Buscar productos"
              />
            </div>
          </div>
        </div>
      )}

      {catalogMode === 'productos' && (
        <BarraFiltros deportes={chipsDeporte} activo={deporte} onDeporte={elegirDeporte} orden={orden} onOrden={setOrden}
          activos={filtrosEnPanel} panelAbierto={filterPanelOpen} onFiltros={() => setFilterPanelOpen(true)} />
      )}

      {/* ── SECCIÓN 1: Hero — único tipo de Landing Section que se pasa acá,
          extraído explícitamente (no el mapper genérico) para fijar su
          posición #1 sin depender del `order` de DB. ── */}
      {catalogMode === 'home' && browseMode && heroSection && (
        <LandingSections sections={[heroSection]} slug={slug} businessId={businessId} />
      )}

      {/* ── Hero banner genérico — solo si el tenant NO configuró un hero
          de Landing Sections (evita hero duplicado) ── */}
      {catalogMode === 'home' && browseMode && !heroSection && (() => {
        const covers = heroCovers?.length ? heroCovers : heroCover ? [heroCover] : []
        if (!covers.length) return (
          <section className={styles.heroBanner}>
            <span className={styles.constellationLight} aria-hidden="true" />
            <div className={styles.heroOverlay} />
            <div className={styles.heroContent}>
              <h1 className={styles.heroTitle}>{businessName}</h1>
              {businessDesc && <p className={styles.heroDesc}>{businessDesc}</p>}
            </div>
          </section>
        )
        return (
          <section
            className={`${styles.heroBanner} ${styles.heroBannerClickable}`}
            role="region"
            aria-label="Banner del negocio"
            onClick={() => router.push(href(`/productos`))}
          >
            {covers.map((src, idx) => (
              <img
                key={src}
                src={src}
                alt={businessName}
                className={`${styles.heroBannerImg} ${idx === heroIdx ? styles.heroBannerImgActive : styles.heroBannerImgHidden}`}
                aria-hidden={idx !== heroIdx}
              />
            ))}
            <span className={styles.constellationLight} aria-hidden="true" />
            <div className={styles.heroOverlay} />
            {covers.length > 1 && (
              <div className={styles.heroDots} aria-hidden="true">
                {covers.map((_, idx) => (
                  <span
                    key={idx}
                    className={`${styles.heroDot} ${idx === heroIdx ? styles.heroDotActive : ''}`}
                  />
                ))}
              </div>
            )}
          </section>
        )
      })()}

      {/* ── Collection grid (Línea 200K) — mismo caso que el popup: el
          restructure dejó de invocar este tipo de sección aunque el
          renderer (LandingSections.tsx) sigue intacto. ── */}
      {/* Cartelera de campaña activa (grid premium 1+4, data-driven por
          Collection.is_cartelera_activa) REEMPLAZA a este bloque fijo. Sin cartelera
          activa (o con menos de 5 productos) sigue el bloque de colección de siempre,
          para que activar/desactivar campañas nunca deje la página sin este espacio. */}
      {catalogMode === 'home' && browseMode && (
        cartelera
          ? <CarteleraGrid data={cartelera} slug={slug} />
          : collectionGridSection && (
              <LandingSections sections={[collectionGridSection]} slug={slug} businessId={businessId} />
            )
      )}

      {/* Bloques de lista (product_list/category_list) y Comunidad: pueden ser
          varios, van juntos en el orden que el admin definió en Configuración > Landing. */}
      {catalogMode === 'home' && browseMode && listSections.length > 0 && (
        <LandingSections sections={listSections} slug={slug} businessId={businessId} />
      )}

      {/* ── SECCIÓN 2: Marcas — reposicionada inmediatamente después del
          Hero (antes vivía casi al final). Mecanismo sin tocar (Brand
          real + scroll horizontal ya resuelto), solo cambia el orden. ── */}
      {catalogMode === 'home' && browseMode && brands.length > 0 && (
        <section id="marcas" className={styles.brandSection} aria-label="Marcas">
          <SectionHeader title="Compra por marca" icon={Tag} />
          <Riel nombre="marcas" className={styles.brandPista}>
            {brands.map(brand => (
              <Link
                key={brand.name}
                href={href(`/productos${brand.search_term.trim() ? `?buscar=${encodeURIComponent(brand.search_term.trim())}` : ''}`)}
                className={styles.brandCard}
              >
                <span className={styles.brandCardMedia}>
                  {brand.image_url ? (
                    <img src={brand.image_url} alt="" loading="lazy" decoding="async" className={styles.brandCardImg} />
                  ) : (
                    <>
                      <span className={styles.constellationDark} aria-hidden="true" />
                      <span className={styles.brandCardInitial}>{brand.name.charAt(0)}</span>
                    </>
                  )}
                </span>
                <span className={styles.brandCardName}>{brand.name}</span>
              </Link>
            ))}
          </Riel>
        </section>
      )}

      {/* ── ¿Qué practicas? (home): enlaza a /productos?deporte=<slug>. Solo si algún producto declara deportes. ── */}
      {catalogMode === 'home' && browseMode && deportesPrincipales.length > 0 && (
        <DeportesVitrina slug={slug} deportes={deportesPrincipales} counts={deporteCounts} fotos={deporteFotos} />
      )}

      {/* ── SECCIÓN 3: Riel de productos destacados — scroll horizontal
          (antes era grid vertical `.featuredGrid`), mismo patrón shelfTrack
          que el resto del catálogo. Empty-state compacto DENTRO de la
          sección si el catálogo real está vacío, nunca un bloque aislado. ── */}
      {catalogMode === 'home' && browseMode && (
        <section className={styles.featuredSection} data-section="featured" aria-label="Productos destacados">
          <SectionHeader title="Productos Destacados" icon={Star} onViewAll={hasFeatured ? () => selectCategory(FEATURED_KEY) : undefined} />
          {products.length === 0 ? (
            <div className={styles.empty}>
              <Package className={styles.emptyIcon} size={36} strokeWidth={1.25} aria-hidden="true" />
              <p className={styles.emptyTitle}>Catálogo en construcción</p>
              <p className={styles.emptySubtitle}>Este negocio está preparando su vitrina digital.</p>
            </div>
          ) : (
            <div className={styles.shelfTrack}>
              {(hasFeatured ? products.filter(p => p.isFeatured) : products.slice(0, 8)).map((p, i) => (
                <div key={p.id} className={styles.shelfCard}>
                  {/* Sin cartelera, este estante es la primera fila de productos de la portada. */}
                  {renderProductCard(p, i, undefined, !cartelera && i < EAGER_CARDS ? true : undefined)}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ── SECCIÓN 5: Fila de confianza — reemplaza el hueco decorativo de
          "Ruta/Montaña/Urbano" (nunca tuvo clasificación real de producto,
          puramente decorativo, generaba espacio vacío). 3 íconos, franja
          delgada, sin foto. ── */}
      {catalogMode === 'home' && browseMode && (
        <section className={styles.trustStripSection} aria-label="Confianza">
          {[Truck, ShieldCheck, MessageCircle].map((Icon, i) => (
            <div key={i} className={styles.trustStripItem}>
              <span className={styles.trustStripIcon}><Icon size={22} aria-hidden="true" /></span>
              <div>
                <p className={styles.trustStripTitle}>{trustStrip[i].title}</p>
                <p className={styles.trustStripDesc}>{trustStrip[i].desc}</p>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* ── SECCIÓN 6: Riel por categoría — mismo patrón que Destacados,
          filtrado a la primera categoría real (orden del admin), no una
          métrica de popularidad inventada. ── */}
      {catalogMode === 'home' && browseMode && (
        <section className={styles.featuredSection} aria-label="Productos por categoría">
          <SectionHeader
            title={topCategorySection ? `Lo más nuevo en ${topCategorySection.name}` : 'Por categoría'}
            icon={Sparkles}
            allHref={topCategorySection ? href(`/productos?categoria=${encodeURIComponent(topCategorySection.key)}`) : undefined}
          />
          {!topCategorySection ? (
            <div className={styles.empty}>
              <Package className={styles.emptyIcon} size={36} strokeWidth={1.25} aria-hidden="true" />
              <p className={styles.emptyTitle}>Aún sin categorías con productos</p>
              <p className={styles.emptySubtitle}>Se completa automáticamente al cargar inventario.</p>
            </div>
          ) : (
            <div className={styles.shelfTrack}>
              {topCategorySection.items.map((p, i) => (
                <div key={p.id} className={styles.shelfCard}>
                  {renderProductCard(p, i, topCategorySection.color)}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ── SECCIÓN 7: Banner de marca rotativo — repurpose del EventSlider
          ya construido (crossfade, autoplay, dots+flechas): NO se reconstruyó,
          solo cambia dónde vive en la página y qué representa el contenido
          (publicidad de marca, no evento). Lado de texto y contraste se leen
          del propio slide en LandingSections.tsx, no hardcodeados acá. ── */}
      {catalogMode === 'home' && browseMode && brandBannerSection && (
        <LandingSections sections={[brandBannerSection]} slug={slug} businessId={businessId} />
      )}

      {/* ── SECCIÓN 7.5: Novedades — grid mixto del mockup (§6). Va pegada al
          slider: cierra el hueco con contenido real (productos del catálogo). ── */}
      {catalogMode === 'home' && browseMode && novedades.length > 0 && (
        <NovedadesSection products={novedades} slug={slug} />
      )}

      {/* ── SECCIÓN 8: Franja de foto ambiente — todo lo que sobrevive del
          bloque "Nuestra Historia": SOLO la imagen, sin eyebrow/título/párrafo
          largo. El texto completo queda archivado en LandingSections.tsx
          (código intacto, sin invocar acá) para onbikemargarita.com. ── */}
      {/* Solo la imagen, nada más en la sección (ver comentario arriba) --
          sin image_url real no hay nada que mostrar: el fallback dejaba un
          bloque de ~380px con solo el placeholder decorativo, mismo patrón
          de "sección sin contenido real" ya visto hoy en Novedades. Gate
          explícito en vez de dejar que ImgWithFallback absorba el vacío. */}
      {catalogMode === 'home' && browseMode && ambientPhotoSection?.config.image_url && (
        <section className={styles.ambientPhotoSection} aria-label="Foto ambiente">
          <ImgWithFallback
            src={ambientPhotoSection.config.image_url}
            className={styles.ambientPhotoImg}
            loading="lazy"
            fallback={
              <div className={styles.ambientPhotoPlaceholder} aria-hidden="true">
                <ImageOff size={28} strokeWidth={1.5} />
              </div>
            }
          />
        </section>
      )}

      {/* ── Subcategory pills — filtran la categoría en contexto ── */}
      {catalogMode === 'home' && !searchExpanded && !query && subcategoriesForActive.length > 0 && (
        <div className={styles.subcatScroll}>
          <div className={styles.subcatTrack} role="group" aria-label="Subcategorías">
            <button
              type="button"
              className={`${styles.subcatPill} ${activeSub === null ? styles.subcatPillActive : ''}`}
              onClick={() => setActiveSub(null)}
            >
              Todas
            </button>
            {subcategoriesForActive.map(sub => (
              <button
                key={sub.key}
                type="button"
                className={`${styles.subcatPill} ${activeSub === sub.key ? styles.subcatPillActive : ''}`}
                onClick={() => { if (subcatContext) { setQuery(''); setActiveCategory(subcatContext); setActiveSub(sub.key) } }}
              >
                {sub.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Chips de filtros aplicados — removibles, arriba del grid ── */}
      {catalogMode === 'productos' && (
        <>
          <CatalogListStatus shown={paged.length} total={visible.length} onClear={clearFilters} hideCount={!vitrina} chips={[
            ...(query.trim() ? [{ key: 'q', label: `“${query.trim()}”`, onRemove: () => setQuery('') }] : []),
            ...(activeCategory ? [{ key: 'cat', label: categoriaLabel ?? activeCategory, onRemove: () => { setActiveCategory(null); setActiveSub(null) } }] : []),
            ...(activeSub ? [{ key: 'sub', label: subLabel ?? activeSub, onRemove: () => setActiveSub(null) }] : []),
            ...(deporte ? [{ key: 'dep', label: deporteLabel ?? deporte, onRemove: () => setDeporte(null) }] : []),
            ...(genero ? [{ key: 'gen', label: GENERO_LABEL[genero], onRemove: () => setGenero(null) }] : []),
            ...filterCategories.map(c => ({ key: `c-${c}`, label: nombreCategoria(c), onRemove: () => setFilterCategories(prev => prev.filter(x => x !== c)) })),
            ...(vitrina ? [] : filterBrands.map(b => ({ key: `m-${b}`, label: b, onRemove: () => setFilterBrands(prev => prev.filter(x => x !== b)) }))),
            ...filterTallas.map(t => ({ key: `t-${t}`, label: `Talla ${t}`, onRemove: () => setFilterTallas(prev => prev.filter(x => x !== t)) })),
            ...(activePriceRange ? [{ key: 'p', label: Number.isFinite(activePriceRange.max) ? `$${activePriceRange.min} - $${activePriceRange.max}` : `Desde $${activePriceRange.min}`, onRemove: () => setActivePriceRange(null) }] : []),
            ...(orden ? [{ key: 'o', label: SORT_OPTIONS.find(o => o.value === orden)?.label ?? orden, onRemove: () => setOrden('') }] : []),
          ]} />
        </>
      )}

      <FilterPanel
        open={filterPanelOpen}
        onClose={() => setFilterPanelOpen(false)}
        products={products}
        busqueda={busqueda}
        filtros={filtros}
        categories={categories}
        brands={brands}
        hayGenero={hayGenero}
        onApply={(next) => {
          if (next.genero || next.categories.length > 0 || next.brands.length > 0 || next.tallas.length > 0) setQuery('')
          setGenero(next.genero)
          setFilterTallas(next.tallas)
          setFilterCategories(next.categories)
          setFilterBrands(next.brands)
          setActivePriceRange(next.priceRange)
          setFilterPanelOpen(false)
        }}
      />

      {/* ── Product grid ───────────────────────────────────────── */}
      {catalogMode === 'marcas' ? (
        <MarcasLista marcas={brands
          .map(b => ({ ...b, total: porMarca.get(b.id) ?? 0, href: href(`/productos?marca=${b.id}`) }))
          .filter(b => b.total > 0)
          .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))} />
      ) : (
      <main className={styles.productsSection} data-section="products">
        {searchMeta && !exacto && query.trim() && <MensajeBusqueda query={query} correccion={{ ...searchMeta, onExacto: () => setExacto(true) }} />}
        {products.length === 0 ? (
          <div className={styles.empty}>
            <Package className={styles.emptyIcon} size={52} strokeWidth={1.25} aria-hidden="true" />
            <h2 className={styles.emptyTitle}>Catálogo en construcción</h2>
            <p className={styles.emptySubtitle}>Este negocio está preparando su vitrina digital.</p>
          </div>
        ) : (browseMode && catalogMode === 'home') ? (
          // ── SECCIÓN 9: 4 columnas con título, patrón Flatsome Classic Shop
          // (LATEST/BEST SELLING/FEATURED/TOP RATED) -- título propio por
          // criterio real disponible (nuevo/destacado/categorías), lista
          // de la misma tarjeta única (ProductCard) que el resto del catálogo. ──
          <AdaptiveGrid max={{ mobile: 1, tablet: 2, desktop: 4 }} className={styles.finalMixedGrid}>
            {finalGridColumns.map((col, i) => (
              <div key={i} className={styles.finalMixedCol}>
                <h2 className={styles.finalMixedColTitle}>{col.title}</h2>
                <AdaptiveGrid max={{ mobile: 2, tablet: 2, desktop: 1 }}>
                  {col.items.map((p, j) => renderProductCard(p, j))}
                </AdaptiveGrid>
              </div>
            ))}
          </AdaptiveGrid>
        ) : visible.length === 0 ? (
          <div className={styles.empty}>
            {sinResultados}
          </div>
        ) : (
          <>
            <Grilla className={claseGrilla} key={`${activeCategory ?? 'all'}|${activeSub ?? ''}`}>
              {paged.map((p, i) => renderProductCard(p, i, undefined, i < EAGER_CARDS))}
            </Grilla>
            <CatalogAutoLoad shown={paged.length} total={visible.length} getRoot={getScroller} onMore={() => setVisibleCount(v => v + PAGE_SIZE)} Grid={Grilla} gridClassName={claseGrilla} cardClassName={styles.productCard} mediaClassName={styles.productImageWrap} />
          </>
        )}
      </main>
      )}
      </div>
      </div>

      {/* ── Volver al inicio ────────────────────────────────────── */}
      {!cartOpen && !selectedProduct && !checkoutOpen && (
        <button
          type="button"
          className={`${styles.backTopBtn} ${showBackTop ? styles.backTopBtnVisible : ''} ${cart.length > 0 && businessPhone ? styles.backTopBtnStacked : ''}`}
          onClick={scrollToTop}
          aria-label="Volver al inicio"
          aria-hidden={!showBackTop}
          tabIndex={showBackTop ? 0 : -1}
        >
          <ArrowUp size={20} aria-hidden="true" />
        </button>
      )}

      <CartDrawer slug={slug} rate={rate} currency={currency} paymentMethods={paymentMethods} />

      {popupSection && (
        <AnnouncementPopup config={popupSection.config} businessId={businessId} sectionId={popupSection.id} />
      )}

      {/* ── Product detail modal (bottom sheet) ────────────────── */}
      {selP && (
        <>
          <div
            className={styles.modalOverlay}
            aria-hidden="true"
            onClick={closeModal}
          />
          <div
            className={styles.modalSheet}
            role="dialog"
            aria-modal="true"
            aria-label={`Detalle: ${selP.name}`}
            onClick={e => e.stopPropagation()}
          >
            {/* Drag handle (mobile only) */}
            <div className={styles.modalHandle} aria-hidden="true" />

            {/* Image */}
            <div className={styles.modalImageWrap}>
              {selP.image ? (
                <ImgWithFallback
                  src={selP.images[modalImageIndex] ?? selP.image}
                  className={styles.modalImage}
                  fallback={
                    <div
                      className={`${styles.modalImagePlaceholder} ${styles.gradDefault}`}
                      aria-hidden="true"
                    >
                      <span className={styles.modalInitial}>
                        {selP.name.charAt(0).toUpperCase()}
                      </span>
                    </div>
                  }
                />
              ) : (
                <div
                  className={`${styles.modalImagePlaceholder} ${styles.gradDefault}`}
                  aria-hidden="true"
                >
                  <span className={styles.modalInitial}>
                    {selP.name.charAt(0).toUpperCase()}
                  </span>
                </div>
              )}
              <button
                ref={closeRef}
                type="button"
                className={styles.modalClose}
                onClick={closeModal}
                aria-label="Cerrar"
              >
                <X size={16} aria-hidden="true" />
              </button>

              {/* Status badge on modal image */}
              {selP.availability === 'discontinued' && (
                <div className={styles.badgeDiscontinued} aria-label="Descontinuado">
                  <span><Archive size={10} aria-hidden="true" />&nbsp;Descontinuado</span>
                </div>
              )}
              {selP.catalogVisibility === 'on_request' && selP.availability !== 'discontinued' && (
                <div className={styles.badgeOnRequest}>Consultar</div>
              )}
              {(selP.outOfStock || selP.availability === 'out_of_stock') &&
                selP.availability !== 'discontinued' && selP.catalogVisibility !== 'on_request' && (
                <span className={styles.badgeSinStock}>Sin stock</span>
              )}
              {selP.availability === 'low_stock' && !selP.outOfStock && selP.catalogVisibility !== 'on_request' && (
                <span className={styles.badgeLowStock}>Pocas unidades</span>
              )}
            </div>

            {/* Galería de miniaturas — solo si hay más de una imagen */}
            {selP.images.length > 1 && (
              <div className={styles.modalThumbs} role="group" aria-label="Imágenes del producto">
                {selP.images.map((src, idx) => (
                  <button
                    key={src}
                    type="button"
                    className={`${styles.modalThumb} ${idx === modalImageIndex ? styles.modalThumbActive : ''}`}
                    onClick={() => setModalImageIndex(idx)}
                    aria-label={`Ver imagen ${idx + 1}`}
                    aria-pressed={idx === modalImageIndex}
                  >
                    <img src={src} alt="" loading="lazy" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            {/* Scrollable body */}
            <div className={styles.modalBody}>
              {selP.categoryName && (
                <span
                  className={styles.categoryBadge}
                  style={{ '--badge-color': categoryBadgeColor(selP.categoryName, categoryColors[selP.categoryName]) } as CSSProperties}
                >
                  {selP.categoryName}
                </span>
              )}
              <h2 className={styles.modalTitle}>{selP.name}</h2>
              {selP.description && (
                <p className={styles.modalDesc}>{selP.description}</p>
              )}

              <div className={styles.modalPrice}>
                {selP.availability === 'discontinued' ? (
                  <span className={styles.priceDiscontinued}>No disponible</span>
                ) : selP.catalogVisibility === 'on_request' ? (
                  <span className={styles.modalPriceConsultar}>Consultar precio</span>
                ) : (
                  <PrecioDual size="modal" priceUsd={selP.priceUsd} priceBs={selP.priceBs} divisaUsd={selP.divisaUsd} catalogVisibility={selP.catalogVisibility} availability={selP.availability} />
                )}
              </div>

              {/* Variant selector */}
              {selP.variants.length > 0 &&
                selP.availability !== 'discontinued' &&
                selP.catalogVisibility !== 'on_request' && (
                <div className={styles.variantSection}>
                  {isCombinedVariant ? (
                    <>
                      <div className={styles.variantGroup}>
                        <span className={styles.variantGroupLabel}>{capitalize(combinedDim1Label)}</span>
                        <div className={styles.variantChips}>
                          {combinedDim1Options.map(opt => (
                            <button
                              key={opt}
                              type="button"
                              className={`${styles.variantChip} ${selectedDim1 === opt ? styles.variantChipActive : ''}`}
                              onClick={() => { setSelectedDim1(opt); setSelectedVariantId(null); setVariantError(false) }}
                              aria-pressed={selectedDim1 === opt}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      </div>

                      {selectedDim1 !== null && (
                        <div className={styles.variantGroup}>
                          <span className={styles.variantGroupLabel}>{capitalize(combinedDim2Label)}</span>
                          <div className={styles.variantChips}>
                            {combinedDim2Options.map(v => {
                              const soldOut = v.soldOut
                              const active  = selectedVariantId === v.id
                              const label   = v.combination_key!.slice(selectedDim1.length + 1)
                              return (
                                <button
                                  key={v.id}
                                  type="button"
                                  className={`${styles.variantChip} ${active ? styles.variantChipActive : ''} ${soldOut ? styles.variantChipDisabled : ''}`}
                                  onClick={() => { setSelectedVariantId(v.id); setVariantError(false) }}
                                  disabled={soldOut}
                                  aria-pressed={active}
                                  aria-label={`${combinedDim2Label}: ${label}${soldOut ? ' — agotado' : ''}`}
                                >
                                  {label}
                                  {soldOut && <span className={styles.variantSoldOutLabel}>Agotado</span>}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    // ponytail: bug conocido sin resolver -- selectedVariantId es unico y
                    // compartido entre TODOS los grupos aqui, asi que un producto con 2+
                    // tipos sin combination_key (ej. "talla" y "color" como filas separadas,
                    // no combinadas) puede "pisar" un grupo con el otro al elegir. Mismo bug
                    // que se corrigio en ProductoDetalle.tsx para el modelo combinado -- este
                    // es el modelo legacy sin combination_key. Auditoria 18 jul confirmo
                    // impacto real: 1 solo producto en toda la DB con 2+ tipos aqui ("Camisa
                    // Polo", business_id=1 "Mi Negocio Demo" -- dato de prueba, no tenant
                    // real). No se corrige por bajo impacto; subir de prioridad si aparece un
                    // producto real de un tenant con este modelo de datos.
                    variantGroups.map(g => (
                      <div key={g.tipo} className={styles.variantGroup}>
                        <span className={styles.variantGroupLabel}>{capitalize(g.tipo)}</span>
                        <div className={styles.variantChips}>
                          {g.options.map(v => {
                            const soldOut = v.soldOut
                            const active  = selectedVariantId === v.id
                            return (
                              <button
                                key={v.id}
                                type="button"
                                className={`${styles.variantChip} ${active ? styles.variantChipActive : ''} ${soldOut ? styles.variantChipDisabled : ''}`}
                                onClick={() => { setSelectedVariantId(v.id); setVariantError(false) }}
                                disabled={soldOut}
                                aria-pressed={active}
                                aria-label={`${capitalize(g.tipo)}: ${v.valor}${soldOut ? ' — agotado' : ''}`}
                              >
                                {v.valor}{v.sku ? ` (${v.sku})` : ''}
                                {soldOut && <span className={styles.variantSoldOutLabel}>Agotado</span>}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ))
                  )}
                  {variantError && <p className={styles.variantErrorMsg}>Selecciona una opción</p>}
                </div>
              )}

              {/* Qty stepper (only for purchasable products) */}
              {selP.availability !== 'discontinued' &&
                selP.catalogVisibility !== 'on_request' &&
                selP.priceUsd > 0 && (
                <>
                  <div className={styles.modalQtyRow}>
                    <span className={styles.modalQtyLabel}>Cantidad</span>
                    <div className={styles.qtyControl}>
                      <button
                        type="button"
                        className={styles.qtyControlBtn}
                        onClick={() => setModalQty(q => Math.max(1, q - 1))}
                        disabled={modalQty <= 1}
                        aria-label="Reducir cantidad"
                      >
                        <Minus size={14} />
                      </button>
                      <span className={styles.qtyValue}>{modalQty}</span>
                      <button
                        type="button"
                        className={styles.qtyControlBtn}
                        onClick={() => setModalQty(q => Math.min(availableStock, q + 1))}
                        disabled={modalQty >= availableStock}
                        aria-label="Aumentar cantidad"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                  {!selP?.stockHidden && availableStock > 0 && availableStock <= 10 && (
                    <span className={styles.modalQtyAvailable}>
                      {availableStock} disponible{availableStock === 1 ? '' : 's'}
                    </span>
                  )}
                </>
              )}
            </div>

            {/* Always-visible footer CTA */}
            <div className={styles.modalFooter}>
              {selP.availability === 'discontinued' ? (
                <div className={styles.btnDisabled} aria-disabled="true">No disponible</div>
              ) : selP.catalogVisibility === 'on_request' ? (
                <a
                  href={getConsultarWaUrl(businessPhone, selP.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.btnWhatsapp}
                >
                  <MessageCircle size={17} aria-hidden="true" />
                  Consultar disponibilidad
                </a>
              ) : selP.outOfStock || selP.availability === 'out_of_stock' ? (
                <div className={styles.btnDisabled} aria-disabled="true">Sin stock</div>
              ) : selP.priceUsd > 0 ? (
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.btnAddCart}
                    onClick={() => {
                      if (selP.variants.length > 0 && !selectedVariant) { setVariantError(true); return }
                      addToCart(selP, modalQty, selectedVariant ?? undefined)
                      closeModal(); setCartOpen(true)
                    }}
                  >
                    <ShoppingBag size={17} aria-hidden="true" />
                    Agregar · ${((selP.priceUsd + (selectedVariant?.precio_extra ?? 0)) * modalQty).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </button>
                  {/* Directo desde la ficha, no solo al final del carrito -- misma
                      URL/mensaje que "Consultar disponibilidad" arriba (getConsultarWaUrl). */}
                  {businessPhone && (
                    <a
                      href={getConsultarWaUrl(businessPhone, selP.name)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.btnWhatsappIcon}
                      aria-label={`Consultar ${selP.name} por WhatsApp`}
                    >
                      <MessageCircle size={20} aria-hidden="true" />
                    </a>
                  )}
                </div>
              ) : (
                <a
                  href={getConsultarWaUrl(businessPhone, selP.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.btnWhatsapp}
                >
                  <MessageCircle size={17} aria-hidden="true" />
                  Consultar precio
                </a>
              )}
              <button
                type="button"
                className={styles.modalShareBtn}
                onClick={() => {
                  navigator.share?.({ title: selP.name, url: window.location.href }).catch(() => {})
                }}
                aria-label={`Compartir ${selP.name}`}
              >
                <Share2 size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* ── Panel de información del negocio ────────────────────── */}
      {infoOpen && (
        <div className={styles.infoOverlay} onClick={() => setInfoOpen(false)}>
          <div
            className={styles.infoPanel}
            role="dialog"
            aria-modal="true"
            aria-label="Información del negocio"
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              className={styles.infoPanelClose}
              onClick={() => setInfoOpen(false)}
              aria-label="Cerrar información"
            >
              <X size={18} aria-hidden="true" />
            </button>

            {/* Header del negocio */}
            <div className={styles.infoBizHeader}>
              {businessLogo ? (
                <img src={businessLogo} alt={businessName} className={styles.infoBizLogo} />
              ) : (
                <div className={styles.infoBizInitials} aria-hidden="true">{initials}</div>
              )}
              <div>
                <h2 className={styles.infoBizName}>{businessName}</h2>
                {businessDesc && <p className={styles.infoBizDesc}>{businessDesc}</p>}
                {businessCity && <p className={styles.infoBizCity}>{businessCity}</p>}
              </div>
            </div>

            {/* Métodos de pago */}
            {paymentMethods.length > 0 && (
              <div className={styles.infoSection}>
                <p className={styles.infoSectionLabel}>Métodos de pago</p>
                <div className={styles.infoPayMethods}>
                  {paymentMethods.map(m => (
                    <span key={m.id} className={styles.infoPayPill}>{m.name}</span>
                  ))}
                </div>
              </div>
            )}

            {/* Contáctanos */}
            {(businessPhone || businessInstagram) && (
              <div className={styles.infoSection}>
                <p className={styles.infoSectionLabel}>Contáctanos</p>
                <div className={styles.infoContacts}>
                  {businessPhone && (
                    <a
                      href={`https://wa.me/${normalizePhone(businessPhone)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.infoContactBtn}
                      style={{ '--btn-color': '#25D366' } as CSSProperties}
                    >
                      <MessageCircle size={18} aria-hidden="true" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                  {businessInstagram && (
                    <a
                      href={`https://instagram.com/${businessInstagram}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.infoContactBtn}
                      style={{ '--btn-color': '#E1306C' } as CSSProperties}
                    >
                      <AtSign size={18} aria-hidden="true" />
                      <span>Instagram</span>
                    </a>
                  )}
                  {businessPhone && (
                    <a
                      href={`tel:+${businessPhone}`}
                      className={styles.infoContactBtn}
                      style={{ '--btn-color': 'var(--biz-color)' } as CSSProperties}
                    >
                      <Phone size={18} aria-hidden="true" />
                      <span>Llamar</span>
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* Horario */}
            {businessHours && (
              <div className={styles.infoSection}>
                <p className={styles.infoSectionLabel}>Horario de atención</p>
                <p className={styles.infoHours}>{businessHours}</p>
              </div>
            )}

            {/* Compartir */}
            <button
              type="button"
              className={styles.infoShareBtn}
              onClick={() => {
                navigator.share?.({ title: businessName, url: window.location.href })
                  .catch(() => {})
              }}
            >
              <Share2 size={16} aria-hidden="true" />
              Compartir catálogo
            </button>
          </div>
        </div>
      )}

      {/* ── WhatsApp FAB — solo visible con items en carrito, oculto con overlays abiertos ── */}
      {searchExpanded && (
        <CatalogSearchOverlay placeholder="Buscar productos, marcas o modelos" slug={slug} value={query} onChange={onSearchInput} onClose={() => setSearchExpanded(false)}
          populares={populares} correccion={searchMeta ? { ...searchMeta, onExacto: () => setExacto(true) } : null} sinResultados={sinResultados}
          hits={query.trim() ? visible.map(p => ({ id: p.id, name: p.name, href: productHref(p.id), priceUsd: p.priceUsd, priceBs: p.priceBs })) : []} />
      )}

      {cart.length > 0 && businessPhone && !selectedProduct && !cartOpen && !checkoutOpen && !filterPanelOpen && !searchExpanded && !footerVisible && (
        <a
          href={`https://wa.me/${normalizePhone(businessPhone)}?text=${encodeURIComponent('Hola, vi tu catálogo en ActivoPOS y me interesa pedir.')}`}
          target="_blank"
          rel="noopener noreferrer"
          className={styles.waFab}
          aria-label="Contactar por WhatsApp"
        >
          <MessageCircle size={22} strokeWidth={2} aria-hidden="true" />
          <span className={styles.waFabText}>Pedir por WhatsApp</span>
        </a>
      )}

      <MobileTabBar
        slug={slug}
        onSearchClick={() => setSearchExpanded(true)}
        onAccountClick={() => setInfoOpen(true)}
        vitrinaHref={vitrina?.href}
      />
    </>
  )
}
