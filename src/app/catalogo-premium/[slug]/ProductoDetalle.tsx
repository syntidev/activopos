'use client'

import { useCatalogHref } from '@/components/catalog/CatalogLinks'
import { useEffect, useState, useMemo, useRef, type CSSProperties } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { lastListUrl } from '@/lib/catalog/useCatalogUrlState'
import { varianteEsTalla } from './tallas'
import {
  ArrowLeft, ArrowRight, Share2, Plus, Minus, Zap, ShoppingBag, Ruler,
  Search, X, MessageCircle, AtSign, Phone, Watch, ShieldCheck,
} from 'lucide-react'
import Link from 'next/link'
import type { CatalogProductVariant, PaymentMethod } from './CatalogoGrid'
import { useCart } from './CartContext'
import { track } from '@/lib/pulso-client'
import { CatalogHeader } from './CatalogHeader'
import { MobileTabBar } from './MobileTabBar'
import { CartDrawer } from './CartDrawer'
import { SizeGuideModal } from './SizeGuideModal'
import { hasSizeGuide } from '@/lib/size-guide'
import { FinancingNote } from '@/components/catalog/FinancingNote'
import type { PublicFinancing } from '@/lib/financing'
import { PRESET_GROUPS } from '@/lib/variantPresets'
import { descripcionSinDeportes, parseDeportes } from '@/lib/catalog-deportes'
import { fmtUsd, fmtBs, capitalize, currencyVisibility, categoryBadgeColor, variantePublica } from './catalogUtils'
import { useFooterVisible } from '@/components/catalog/useFooterVisible'
import { registrarAccion } from '@/lib/catalog/acciones'
import { PrecioDivisa, type PayPill } from './PrecioDivisa'
import { normalizePhone } from '@/lib/utils'
import type { VitrinaContext } from '@/types/vitrina'
import { availabilityWaUrl, questionWaUrl } from '@/lib/availability-message'
import styles from './productoDetalle.module.css'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
// Mismo header/panel de info que Home y /productos (CatalogoGrid.tsx) --
// clases de catalogo.module.css, no duplicadas en productoDetalle.module.css.
// Antes esta página tenía un "mini header" propio (solo logo+carrito), lo
// que rompía la consistencia pedida ("mismo logo, misma altura, mismo
// comportamiento" en las 3 páginas reales del árbol catalogo-premium).
import catStyles from './catalogo.module.css'
import { useHeaderSolid } from '@/components/catalog/useHeaderSolid'
import { useCobroFlags } from '@/components/catalog/CobroFlags'

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() ?? '')
    .join('')
}

interface RelatedProduct {
  id:       number
  name:     string
  image:    string | null
  /** null = "solo consulta": sin precio. */
  priceUsd: number | null
}

interface AdjacentProduct {
  id:   number
  name: string
}

interface Props {
  productId:     number
  name:          string
  description:   string | null
  images:        string[]
  categoryName:  string | null
  subcategory:   string | null
  categoryColor: string | null
  catalogVisibility: 'visible' | 'on_request' | 'hidden'
  priceUsd:      number
  priceBs:       number | null
  /** Precio Divisa del producto (wholesale_price_usd); null/ausente = sin selector, Full como principal. */
  divisaUsd?:    number | null
  divisaMethods?: PayPill[]
  bsMethods?:    PayPill[]
  variants:      CatalogProductVariant[]
  businessName:  string
  slug:          string
  rate:          number
  currency:      string
  paymentMethods: PaymentMethod[]
  catalogUrl:    string
  /** Link "200K" del menú, igual que en la home (kit activo y con "mostrar en header"). */
  showKitLink?:  boolean
  /** Guía Garmin del negocio (solo si es producto de marca Garmin y el negocio la activó): enlace con ?modelo=. */
  garminGuideHref?: string | null
  /** Nombre del modelo para el texto del botón de la guía ("Configura tu <modelo> paso a paso"). */
  garminModelName?: string | null
  relatedProducts: RelatedProduct[]
  prevProduct:   AdjacentProduct | null
  nextProduct:   AdjacentProduct | null
  businessLogo:  string | null
  outOfStock:    boolean
  /** business.financing público, ya nulo si está desactivado o el producto está excluido. */
  financing: PublicFinancing | null
  stockHidden:    boolean
  businessCity:      string | null
  businessDesc:      string | null
  businessPhone:     string
  businessInstagram: string | null
  businessHours:     string | null
  /** Abierta desde una vitrina de marca: header sin nav, volver/relacionados/anterior-siguiente dentro de la vitrina. */
  vitrina?:          VitrinaContext
  /** Textos cortos de confianza configurados por el negocio (Configuración › Catálogo); vacío = no se muestra. */
  confianza?:        string[]
}

export function ProductoDetalle({
  productId, name, description, images, categoryName, subcategory, categoryColor,
  priceUsd, priceBs, divisaUsd = null, divisaMethods = [], bsMethods = [], variants, businessName,
  catalogUrl, showKitLink = false, garminGuideHref = null, garminModelName = null, rate, currency, slug, paymentMethods, relatedProducts, prevProduct, nextProduct, businessLogo,
  outOfStock, financing, stockHidden, businessCity, businessDesc, businessPhone, businessInstagram, businessHours,
  vitrina, catalogVisibility, confianza = [],
}: Props) {
  const onRequest = catalogVisibility === 'on_request'
  const router = useRouter()
  const href = useCatalogHref(slug)
  // Destinos que en vitrina nunca salen de la marca: "inicio"/volver, fichas hermanas (?vitrina=) y categorías.
  const homeHref = vitrina?.href ?? catalogUrl
  const descripcionTexto = description ? descripcionSinDeportes(description) : ''
  const deportesFicha = parseDeportes(description)
  const productHref = (id: number): string =>
    href(`/p/${id}${vitrina ? `?vitrina=${encodeURIComponent(vitrina.marca)}` : ''}`)
  const categoryHref = (category: string, sub?: string | null): string => vitrina
    ? `${vitrina.href}?categoria=${encodeURIComponent(category)}${sub ? `&sub=${encodeURIComponent(sub)}` : ''}`
    : href(`/productos?categoria=${encodeURIComponent(category)}${sub ? `&sub=${encodeURIComponent(sub)}` : ''}`)
  const { bsSoloTotal } = useCobroFlags()
  const { showUsd, showBs } = currencyVisibility(currency, bsSoloTotal)
  const { addToCart, cartOpen, checkoutOpen, setCartOpen, setCheckoutOpen } = useCart()
  const [imageIndex,        setImageIndex]        = useState(0)
  const [selectedVariantId, setSelectedVariantId] = useState<number | null>(null)
  const [selectedDim1,      setSelectedDim1]      = useState<string | null>(null)
  const [qty,               setQty]               = useState(1)
  const [addBtnEl, setAddBtnEl] = useState<HTMLButtonElement | null>(null)
  const [addBtnVisible, setAddBtnVisible] = useState(true)
  const footerVisible = useFooterVisible()
  const [variantError,      setVariantError]      = useState(false)
  const [sizeGuideOpen,     setSizeGuideOpen]      = useState(false)

  // Estado del header compartido (mismo patrón que CatalogoGrid): glass-on-scroll,
  // búsqueda expandible, panel de info. Esta página no tiene lista de productos
  // que filtrar -- buscar navega a /productos?buscar= en vez de filtrar in-place.
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [searchQuery,    setSearchQuery]    = useState('')
  const [infoOpen,       setInfoOpen]       = useState(false)
  useEffect(() => registrarAccion('info', () => setInfoOpen(true)), [])
  const headerRef = useRef<HTMLElement>(null)
  const isScrolled = useHeaderSolid(headerRef, false) // sin hero: sólido desde el primer píxel
  const searchRef = useRef<HTMLInputElement>(null)
  const initials  = getInitials(businessName)

  // El scroll vive en `.root` (page.tsx), no en window -- mismo criterio que
  // CatalogoGrid. Acá el header NO es hijo directo de `.root`: esta página
  // envuelve todo en su propio `.page` (productoDetalle.module.css), así que
  // hay que subir 2 niveles, no 1.
  useEffect(() => { track({ type: 'product_view', product_id: productId }) }, [productId])

  useEffect(() => {
    if (searchExpanded) {
      const t = setTimeout(() => searchRef.current?.focus(), 50)
      return () => clearTimeout(t)
    }
  }, [searchExpanded])

  const submitSearch = () => {
    const q = searchQuery.trim()
    router.push(`${vitrina ? vitrina.href : href('/productos')}${q ? `?buscar=${encodeURIComponent(q)}` : ''}`)
  }

  // Scroll lock — el drawer/checkout del carrito puede abrirse desde esta página también
  useEffect(() => {
    const locked = cartOpen || checkoutOpen
    document.body.style.overflow = locked ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [cartOpen, checkoutOpen])

  // Entrada desde un filtro de talla (?talla=EU+45): esa variante (con stock) viene preseleccionada.
  const tallasUrl = useSearchParams().getAll('talla')
  useEffect(() => {
    if (tallasUrl.length === 0 || variants.length === 0) return
    const v = variants.find(x => !x.soldOut && tallasUrl.some(t => varianteEsTalla(x, t)))
    if (!v) return
    if (isCombinedVariant) setSelectedDim1(v.combination_key!.split('-')[0])
    else setSelectedVariantId(v.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al entrar
  }, [])

  const [pageUrl, setPageUrl] = useState('')
  useEffect(() => { setPageUrl(window.location.href) }, [])

  const selectedVariant  = variants.find(v => v.id === selectedVariantId) ?? null
  // Agotado: el producto entero, o la variante elegida. Se recalcula con las existencias de cada carga.
  const soldOutNow = selectedVariant ? selectedVariant.soldOut : outOfStock
  const questionUrl = questionWaUrl(businessPhone, name, pageUrl)
  const consultUrl = availabilityWaUrl(
    businessPhone, name, selectedVariant ? (selectedVariant.combination_key ?? selectedVariant.valor) : null, pageUrl,
    onRequest ? 'Hola, quiero información sobre disponibilidad y precio de' : undefined,
  )
  // Precio de venta: base de la conversión a Bs y precio que se muestra y se cobra.
  const effectivePrice   = priceUsd + (selectedVariant?.precio_extra ?? 0)
  const effectivePriceBs = priceBs !== null
    ? effectivePrice * rate
    : null

  const availableStock = selectedVariant
    ? (selectedVariant.stock ?? 10)
    : (stockHidden ? 10 : Infinity)

  const variantGroups = useMemo(() => {
    const map = new Map<string, CatalogProductVariant[]>()
    for (const v of variants) {
      if (!map.has(v.tipo)) map.set(v.tipo, [])
      map.get(v.tipo)!.push(v)
    }
    return Array.from(map.entries()).map(([tipo, options]) => ({ tipo, options }))
  }, [variants])

  // Variantes combinadas (talla+color…): combination_key = "S-Azul", tipo = "talla+color".
  // Mismo patrón que CatalogoGrid — dim1 (talla) filtra las opciones de dim2 (color);
  // solo al elegir dim2 se fija selectedVariantId (la fila real con stock/precio).
  // every() y no some(): con una sola variante sin combination_key, el map de
  // abajo hace .split() sobre null y tumba el catalogo. Mixto => se trata legacy.
  const isCombinedVariant = variants.length > 0 && variants.every(v => v.combination_key)
  // Guía de tallas: solo para el preset de una dimensión (talla/color simple)
  // y solo si la categoría tiene tabla de referencia — colores/ropa infantil
  // no tienen, se oculta el link en vez de abrir un modal vacío.
  const sizeGuideCategory = !isCombinedVariant
    ? variants.find(v => v.variant_group && hasSizeGuide(v.variant_group))?.variant_group ?? null
    : null
  const combinedDimLabels = isCombinedVariant ? (variants[0]?.tipo ?? '').split('+') : []
  const combinedDim1Label = combinedDimLabels[0] ?? 'Talla'
  const combinedDim2Label = combinedDimLabels[1] ?? 'Color'
  const combinedDim1Options = isCombinedVariant
    ? Array.from(new Set(variants.map(v => v.combination_key!.split('-')[0])))
    : []
  const combinedDim2Options = isCombinedVariant && selectedDim1 !== null
    ? variants.filter(v => v.combination_key!.startsWith(`${selectedDim1}-`))
    : []

  // Barra fija inferior: aparece cuando el botón "Agregar" principal sale de pantalla.
  useEffect(() => {
    if (!addBtnEl || typeof IntersectionObserver === 'undefined') { setAddBtnVisible(true); return }
    const io = new IntersectionObserver(([e]) => setAddBtnVisible(e.isIntersecting))
    io.observe(addBtnEl)
    return () => io.disconnect()
  }, [addBtnEl])
  const barraFija = !onRequest && !soldOutNow && !addBtnVisible && !footerVisible

  // Agrega el producto actual (con la variante/cantidad elegida) al carrito.
  // Devuelve false si falta elegir variante — ambos CTAs (Agregar / Pedir
  // ahora) comparten esta misma validación y forma de item.
  const addCurrentToCart = (): boolean => {
    if (variants.length > 0 && !selectedVariant) { setVariantError(true); return false }
    addToCart({
      product_id:    productId,
      name,
      qty,
      price_usd:     effectivePrice,
      divisa_usd:    divisaUsd !== null ? divisaUsd + (selectedVariant?.precio_extra ?? 0) : undefined,
      image_url:     images[0] ?? null,
      variant_id:    selectedVariant?.id,
      variant_label: selectedVariant ? `${capitalize(selectedVariant.tipo)}: ${variantePublica(selectedVariant.valor)}` : undefined,
    })
    return true
  }

  return (
    <div className={styles.page}>

      {/* Header idéntico a Home/productos -- mismas clases de catalogo.module.css,
          mismo comportamiento (glass-on-scroll, búsqueda expandible, panel de
          info), solo cambia qué hace "buscar" (acá navega, no filtra in-place). */}
      <CatalogHeader
        ref={headerRef}
        slug={slug}
        businessName={businessName}
        businessLogo={businessLogo}
        businessCity={vitrina?.brandName ?? businessCity}
        isScrolled={isScrolled}
        onSearchClick={() => setSearchExpanded(true)}
        onInfoClick={() => setInfoOpen(true)}
        showKitLink={showKitLink}
        vitrinaHref={vitrina?.href}
      />

      {searchExpanded && (
        <div className={catStyles.navBar}>
          <div className={catStyles.searchExpanded} role="search">
            <Search size={16} className={catStyles.searchExpandedIcon} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              className={catStyles.searchExpandedInput}
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') submitSearch() }}
              placeholder="Buscar productos…"
              aria-label="Buscar productos"
            />
            <button
              type="button"
              className={catStyles.searchExpandedClose}
              onClick={() => { setSearchExpanded(false); setSearchQuery('') }}
              aria-label="Cerrar búsqueda"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {infoOpen && (
        <div className={catStyles.infoOverlay} onClick={() => setInfoOpen(false)}>
          <div
            className={catStyles.infoPanel}
            role="dialog"
            aria-modal="true"
            aria-label="Información del negocio"
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              className={catStyles.infoPanelClose}
              onClick={() => setInfoOpen(false)}
              aria-label="Cerrar información"
            >
              <X size={18} aria-hidden="true" />
            </button>

            <div className={catStyles.infoBizHeader}>
              {businessLogo ? (
                <img src={businessLogo} alt={businessName} className={catStyles.infoBizLogo} />
              ) : (
                <div className={catStyles.infoBizInitials} aria-hidden="true">{initials}</div>
              )}
              <div>
                <h2 className={catStyles.infoBizName}>{businessName}</h2>
                {businessDesc && <p className={catStyles.infoBizDesc}>{businessDesc}</p>}
                {businessCity && <p className={catStyles.infoBizCity}>{businessCity}</p>}
              </div>
            </div>

            {paymentMethods.length > 0 && (
              <div className={catStyles.infoSection}>
                <p className={catStyles.infoSectionLabel}>Métodos de pago</p>
                <div className={catStyles.infoPayMethods}>
                  {paymentMethods.map(m => (
                    <span key={m.id} className={catStyles.infoPayPill}>{m.name}</span>
                  ))}
                </div>
              </div>
            )}

            {(businessPhone || businessInstagram) && (
              <div className={catStyles.infoSection}>
                <p className={catStyles.infoSectionLabel}>Contáctanos</p>
                <div className={catStyles.infoContacts}>
                  {businessPhone && (
                    <a
                      href={`https://wa.me/${normalizePhone(businessPhone)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={catStyles.infoContactBtn}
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
                      className={catStyles.infoContactBtn}
                      style={{ '--btn-color': '#E1306C' } as CSSProperties}
                    >
                      <AtSign size={18} aria-hidden="true" />
                      <span>Instagram</span>
                    </a>
                  )}
                  {businessPhone && (
                    <a
                      href={`tel:+${businessPhone}`}
                      className={catStyles.infoContactBtn}
                      style={{ '--btn-color': 'var(--biz-color)' } as CSSProperties}
                    >
                      <Phone size={18} aria-hidden="true" />
                      <span>Llamar</span>
                    </a>
                  )}
                </div>
              </div>
            )}

            {businessHours && (
              <div className={catStyles.infoSection}>
                <p className={catStyles.infoSectionLabel}>Horario de atención</p>
                <p className={catStyles.infoHours}>{businessHours}</p>
              </div>
            )}

            <button
              type="button"
              className={catStyles.infoShareBtn}
              onClick={() => {
                navigator.share?.({ title: businessName, url: window.location.href }).catch(() => {})
              }}
            >
              <Share2 size={16} aria-hidden="true" />
              Compartir catálogo
            </button>
          </div>
        </div>
      )}

      {/* Breadcrumb + Anterior/Siguiente dentro de la misma categoría (o del
          catálogo completo si el producto no tiene categoría) -- mismo orden
          que la home (sort_order), ver prevProduct/nextProduct en page.tsx. */}
      <nav className={styles.breadcrumb} aria-label="Navegación">
        <div className={styles.breadcrumbLeft}>
          <Link href={homeHref} className={styles.breadcrumbBack}
            onClick={e => { const last = lastListUrl(slug); if (last && !e.ctrlKey && !e.metaKey) { e.preventDefault(); router.push(last) } }}>
            <ArrowLeft size={16} aria-hidden="true" />
            <span>{vitrina ? `Volver a ${vitrina.brandName}` : 'Volver al catálogo'}</span>
          </Link>
          {categoryName && (
            <>
              <span className={styles.breadcrumbSep} aria-hidden="true">›</span>
              <Link href={categoryHref(categoryName)} className={styles.breadcrumbCat}>{categoryName}</Link>
              {subcategory && (
                <>
                  <span className={styles.breadcrumbSep} aria-hidden="true">›</span>
                  <Link href={categoryHref(categoryName, subcategory)} className={styles.breadcrumbCat}>{subcategory}</Link>
                </>
              )}
            </>
          )}
        </div>
        {(prevProduct || nextProduct) && (
          <div className={styles.adjacentNav} aria-label="Producto anterior y siguiente">
            {prevProduct ? (
              <Link href={productHref(prevProduct.id)} className={styles.adjacentLink} title={prevProduct.name}>
                <ArrowLeft size={14} aria-hidden="true" />
                Anterior
              </Link>
            ) : (
              <span className={`${styles.adjacentLink} ${styles.adjacentLinkDisabled}`} aria-hidden="true">
                <ArrowLeft size={14} aria-hidden="true" />
                Anterior
              </span>
            )}
            <span className={styles.breadcrumbSep} aria-hidden="true">|</span>
            {nextProduct ? (
              <Link href={productHref(nextProduct.id)} className={styles.adjacentLink} title={nextProduct.name}>
                Siguiente
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            ) : (
              <span className={`${styles.adjacentLink} ${styles.adjacentLinkDisabled}`} aria-hidden="true">
                Siguiente
                <ArrowRight size={14} aria-hidden="true" />
              </span>
            )}
          </div>
        )}
      </nav>

      {/* Layout 2 col desktop */}
      <div className={styles.layout}>

        {/* Galería */}
        <div className={styles.gallery}>
          <div className={styles.galleryMain}>
            {images[imageIndex] ? (
              <img
                src={images[imageIndex]}
                alt={name}
                className={styles.galleryMainImg}
              />
            ) : (
              <div className={styles.galleryPlaceholder} aria-hidden="true">
                <span className={styles.galleryInitial}>
                  {name.charAt(0).toUpperCase()}
                </span>
              </div>
            )}
            <button
              type="button"
              className={styles.galleryShare}
              onClick={() => navigator.share?.({ title: name, url: window.location.href }).catch(() => {})}
              aria-label={`Compartir ${name}`}
            >
              <Share2 size={18} aria-hidden="true" />
            </button>
          </div>
          {images.length > 1 && (
            <div className={styles.galleryThumbs} role="group" aria-label="Imágenes del producto">
              {images.map((src, idx) => (
                <button
                  key={src}
                  type="button"
                  className={`${styles.galleryThumb} ${idx === imageIndex ? styles.galleryThumbActive : ''}`}
                  onClick={() => setImageIndex(idx)}
                  aria-label={`Ver imagen ${idx + 1}`}
                  aria-pressed={idx === imageIndex}
                >
                  <img src={src} alt="" loading="lazy" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Info */}
        <div className={styles.info}>
          {categoryName && (
            <Link
              href={categoryHref(categoryName, subcategory)}
              className={styles.categoryBadge}
              style={{ '--badge-color': categoryBadgeColor(categoryName, categoryColor) } as CSSProperties}
            >
              {(subcategory ?? categoryName).toUpperCase()}
            </Link>
          )}

          <h1 className={styles.productName}>{name}</h1>

          {onRequest ? null : divisaUsd !== null ? (
            <PrecioDivisa
              divisaUsd={divisaUsd + (selectedVariant?.precio_extra ?? 0)}
              fullUsd={effectivePrice}
              rate={rate}
              divisaMethods={divisaMethods}
              bsMethods={bsMethods}
            />
          ) : (
            <div className={styles.priceBlock}>
              {showUsd && (
                <>
                  <span className={styles.priceUsd}>{fmtUsd(effectivePrice)}</span>
                </>
              )}
              {showBs && effectivePriceBs !== null && (
                <span className={styles.priceBs}>{fmtBs(effectivePriceBs)}</span>
              )}
            </div>
          )}

          {!onRequest && divisaUsd === null && (showBs || financing) && (
            <div className={styles.infoLine}>
              {showBs && <span className={styles.bcvNote}>Recibimos bolívares a tasa BCV</span>}
              <FinancingNote financing={financing} />
            </div>
          )}

          {!onRequest && confianza.length > 0 && (
            <ul className={styles.confianza} data-testid="ficha-confianza" aria-label="Garantías de la tienda">
              {confianza.map((t, i) => (
                <li key={i} className={styles.confianzaItem}>
                  <ShieldCheck size={16} aria-hidden="true" />
                  {t}
                </li>
              ))}
            </ul>
          )}

          {/* Variantes */}
          {variantGroups.length > 0 && (
            <div className={styles.variants}>
              {isCombinedVariant ? (
                <>
                  <div className={styles.variantGroup}>
                    <span className={styles.variantLabel}>{capitalize(combinedDim1Label)}</span>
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
                      <span className={styles.variantLabel}>{capitalize(combinedDim2Label)}</span>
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
                              aria-pressed={active}
                              aria-label={`${combinedDim2Label}: ${label}${soldOut ? ' — agotado' : ''}`}
                            >
                              {label}
                              {soldOut && <span className={styles.soldOutLabel}>Agotado</span>}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                variantGroups.map(g => {
                  // Si alguna variante trae variant_group con preset conocido, se
                  // completa la grilla con las tallas faltantes de ese preset
                  // (deshabilitadas "No disponible") -- pedido explícito: producto
                  // con variantes parciales debe mostrar el preset completo, no
                  // solo las tallas cargadas.
                  const presetId = g.options.find(v => v.variant_group)?.variant_group ?? null
                  // En "solo consulta" no se rellenan huecos: no hay "No disponible" que anunciar.
                  const preset   = presetId && !onRequest ? PRESET_GROUPS.find(p => p.id === presetId) : null
                  const slots: { value: string; variant: CatalogProductVariant | null }[] = preset
                    ? preset.values.map(val => ({ value: val, variant: g.options.find(o => o.valor === val) ?? null }))
                    : g.options.map(v => ({ value: v.valor, variant: v }))

                  return (
                    <div key={g.tipo} className={styles.variantGroup}>
                      <span className={styles.variantLabel}>{capitalize(g.tipo)}</span>
                      <div className={styles.variantChips}>
                        {slots.map(({ value, variant: v }) => {
                          if (!v) {
                            return (
                              <button
                                key={value}
                                type="button"
                                className={`${styles.variantChip} ${styles.variantChipDisabled}`}
                                disabled
                                aria-label={`${capitalize(g.tipo)}: ${value} — no disponible`}
                              >
                                {variantePublica(value)}
                                <span className={styles.soldOutLabel}>No disponible</span>
                              </button>
                            )
                          }
                          const soldOut = v.soldOut
                          const active  = selectedVariantId === v.id
                          // Sin código interno, salvo que dos opciones del grupo quedarían con el mismo texto.
                          const etiqueta = g.options.filter(o => variantePublica(o.valor) === variantePublica(v.valor)).length > 1 ? v.valor : variantePublica(v.valor)
                          return (
                            <button
                              key={v.id}
                              type="button"
                              className={`${styles.variantChip} ${active ? styles.variantChipActive : ''} ${soldOut ? styles.variantChipDisabled : ''}`}
                              onClick={() => { setSelectedVariantId(v.id); setVariantError(false) }}
                              aria-pressed={active}
                              aria-label={`${capitalize(g.tipo)}: ${etiqueta}${soldOut ? ' — agotado' : ''}`}
                            >
                              {etiqueta}
                              {soldOut && <span className={styles.soldOutLabel}>Agotado</span>}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })
              )}
              {variantError && (
                <p className={styles.variantError}>Selecciona una opción para continuar</p>
              )}
              {sizeGuideCategory && (
                <button
                  type="button"
                  className={styles.sizeGuideLink}
                  onClick={() => setSizeGuideOpen(true)}
                >
                  <Ruler size={14} aria-hidden="true" />
                  Ver guía de tallas
                </button>
              )}
            </div>
          )}

          {/* Solo consulta: sin precio ni carrito, el único camino es preguntar */}
          {onRequest && (consultUrl ? (
            <>
              <a href={consultUrl} target="_blank" rel="noopener noreferrer" className={`${styles.btnConsult} ${styles.btnConsultFijo}`}>
                <MessageCircle size={18} aria-hidden="true" />
                Pedir información por WhatsApp
              </a>
              <p className={styles.consultHint}>Te confirmamos disponibilidad y precio por WhatsApp.</p>
            </>
          ) : (
            <div className={styles.consultNote} role="status">Precio a consultar con la tienda</div>
          ))}

          {/* Estado */}
          {!onRequest && (soldOutNow
            ? <div className={styles.outOfStockNote} role="status">Agotado</div>
            : <p className={styles.statusOk} role="status">Disponible</p>)}

          {/* Agotado: consulta por WhatsApp en lugar de comprar (sin teléfono, solo el aviso) */}
          {!onRequest && soldOutNow && consultUrl && (
            <a
              href={consultUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.btnConsult}
            >
              <MessageCircle size={18} aria-hidden="true" />
              Consultar disponibilidad por WhatsApp
            </a>
          )}

          {!onRequest && !soldOutNow && (
            <>
              <div className={styles.buyRow}>
                <div className={styles.qtyControl}>
                  <button
                    type="button"
                    className={styles.qtyBtn}
                    onClick={() => setQty(q => Math.max(1, q - 1))}
                    disabled={qty <= 1}
                    aria-label="Reducir cantidad"
                  >
                    <Minus size={14} />
                  </button>
                  <span className={styles.qtyValue} aria-label="Cantidad">{qty}</span>
                  <button
                    type="button"
                    className={styles.qtyBtn}
                    onClick={() => setQty(q => Math.min(availableStock, q + 1))}
                    disabled={qty >= availableStock}
                    aria-label="Aumentar cantidad"
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <button
                  ref={setAddBtnEl}
                  type="button"
                  className={styles.btnAddCart}
                  data-testid="ficha-agregar"
                  onClick={() => { if (addCurrentToCart()) setCartOpen(true) }}
                >
                  <ShoppingBag size={18} aria-hidden="true" />
                  Agregar al carrito
                </button>
              </div>
              <button
                type="button"
                className={styles.btnPedir}
                onClick={() => { if (addCurrentToCart()) setCheckoutOpen(true) }}
              >
                <Zap size={18} aria-hidden="true" />
                Comprar ahora
              </button>
              {questionUrl && (
                <a href={questionUrl} target="_blank" rel="noopener noreferrer" className={styles.dudasLink}>
                  ¿Dudas? Escríbenos por WhatsApp
                </a>
              )}
            </>
          )}

          {garminGuideHref && (
            <Link href={garminGuideHref} className={styles.garminBtn}>
              <Watch size={18} aria-hidden="true" />
              Configura tu {garminModelName ?? 'Garmin'} paso a paso
            </Link>
          )}

          {description && (descripcionTexto || deportesFicha.length > 0) && (
            <div className={styles.productDescSection}>
              <h3 className={styles.productDescTitle}>Descripción</h3>
              {descripcionTexto && <p className={styles.productDescText}>{descripcionTexto}</p>}
              {/* La línea "Deportes:" no se muestra como texto: son chips al filtro del catálogo
                  (en vitrina de marca no, para no sacar al visitante de la marca). */}
              {!vitrina && deportesFicha.length > 0 && (
                <div className={styles.deporteFicha} role="group" aria-label="Deportes">
                  {deportesFicha.map(d => (
                    <Link
                      key={d.slug}
                      href={href(`/productos?deporte=${d.slug}`)}
                      className={styles.deporteFichaChip}
                    >
                      {d.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {barraFija && (
        <div className={styles.barraFija} data-testid="ficha-barra-fija">
          <div className={styles.barraPrecio}>
            <span className={styles.barraPrecioMain}>{showUsd ? fmtUsd(divisaUsd !== null ? divisaUsd + (selectedVariant?.precio_extra ?? 0) : effectivePrice) : fmtBs(effectivePrice * rate)}</span>
            {showUsd && divisaUsd !== null && <span className={styles.barraPrecioSub}>{fmtUsd(effectivePrice)} en Bs o Cashea</span>}
          </div>
          <button type="button" className={styles.barraAgregar} onClick={() => { if (addCurrentToCart()) setCartOpen(true) }}>
            <ShoppingBag size={18} aria-hidden="true" />
            Agregar
          </button>
          {questionUrl && (
            <a href={questionUrl} target="_blank" rel="noopener noreferrer" className={styles.barraWa} aria-label="Escribir por WhatsApp">
              <MessageCircle size={20} aria-hidden="true" />
            </a>
          )}
        </div>
      )}

      {/* Productos relacionados */}
      {relatedProducts.length > 0 && (
        <section className={styles.relatedSection}>
          <div className={styles.relatedHeader}>
            <h3 className={styles.relatedTitle}>Productos relacionados</h3>
            <Link href={homeHref} className={styles.relatedVerTodos}>
              Ver todos →
            </Link>
          </div>
          <AdaptiveGrid max={{ mobile: 2, tablet: 4, desktop: 4 }}>
            {relatedProducts.map(rp => (
              <Link
                key={rp.id}
                href={productHref(rp.id)}
                className={styles.relatedCard}
              >
                <div className={styles.relatedImageWrap}>
                  {rp.image ? (
                    <img src={rp.image} alt={rp.name} className={styles.relatedImage} loading="lazy" />
                  ) : (
                    <div className={styles.relatedPlaceholder}>
                      {rp.name.charAt(0).toUpperCase()}
                    </div>
                  )}
                </div>
                <p className={styles.relatedName}>{rp.name}</p>
                <p className={styles.relatedPrice}>
                  {rp.priceUsd === null ? 'Consultar precio' : <>{fmtUsd(rp.priceUsd)}{!bsSoloTotal && <><br />{fmtBs(rp.priceUsd * rate)}</>}</>}
                </p>
              </Link>
            ))}
          </AdaptiveGrid>
        </section>
      )}

      <CartDrawer slug={slug} rate={rate} currency={currency} paymentMethods={paymentMethods} />
      <MobileTabBar
        slug={slug}
        onSearchClick={() => setSearchExpanded(true)}
        onAccountClick={() => setInfoOpen(true)}
        vitrinaHref={vitrina?.href}
      />
      {sizeGuideCategory && (
        <SizeGuideModal
          open={sizeGuideOpen}
          category={sizeGuideCategory}
          onClose={() => setSizeGuideOpen(false)}
        />
      )}
    </div>
  )
}
