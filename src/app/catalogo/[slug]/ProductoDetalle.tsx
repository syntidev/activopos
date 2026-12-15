'use client'

import { useEffect, useState, useMemo, type CSSProperties } from 'react'
import { ArrowLeft, Share2, Plus, Minus, Zap, ShoppingBag, Ruler, MessageCircle } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { lastListUrl } from '@/lib/catalog/useCatalogUrlState'
import type { CatalogProductVariant, PaymentMethod } from './CatalogoGrid'
import { useCart, WEIGHT_STEP, roundKg } from './CartContext'
import { CartHeaderButton } from './CartHeaderButton'
import { CartDrawer } from './CartDrawer'
import { SizeGuideModal } from './SizeGuideModal'
import { hasSizeGuide } from '@/lib/size-guide'
import { FinancingNote } from '@/components/catalog/FinancingNote'
import type { PublicFinancing } from '@/lib/financing'
import { fmtUsd, fmtBs, fmtCantidad, capitalize, currencyVisibility } from './catalogUtils'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import { productosHref } from '@/lib/subcategory'
import { availabilityWaUrl, questionWaUrl } from '@/lib/availability-message'
import styles from './productoDetalle.module.css'
import { useCobroFlags } from '@/components/catalog/CobroFlags'

interface RelatedProduct {
  id:       number
  name:     string
  image:    string | null
  priceUsd: number
  byWeight: boolean
}

interface Props {
  productId:     number
  name:          string
  description:   string | null
  images:        string[]
  categoryName:  string | null
  subcategory:   string | null
  categoryColor: string | null
  priceUsd:      number
  priceBs:       number | null
  /** sale_mode='weight': precio por kg y cantidad decimal (paso 0,1 kg, igual que el POS). */
  byWeight:      boolean
  variants:      CatalogProductVariant[]
  businessName:  string
  slug:          string
  rate:          number
  currency:      string
  paymentMethods: PaymentMethod[]
  catalogUrl:    string
  relatedProducts: RelatedProduct[]
  businessLogo:  string | null
  outOfStock:    boolean
  /** business.financing público, ya nulo si está desactivado o el producto está excluido. */
  financing: PublicFinancing | null
  stockHidden:    boolean
  businessPhone:  string
}

export function ProductoDetalle({
  productId, name, description, images, categoryName, subcategory, categoryColor,
  priceUsd, priceBs, byWeight, variants, businessName,
  catalogUrl, rate, currency, slug, paymentMethods, relatedProducts, businessLogo, outOfStock, financing, stockHidden, businessPhone,
}: Props) {
  const { bsSoloTotal } = useCobroFlags()
  const { showUsd, showBs } = currencyVisibility(currency, bsSoloTotal)
  const { addToCart, cartOpen, checkoutOpen, setCartOpen, setCheckoutOpen } = useCart()
  const router = useRouter()
  const [imageIndex,        setImageIndex]        = useState(0)
  const [selectedVariantId, setSelectedVariantId] = useState<number | null>(null)
  const [selectedDim1,      setSelectedDim1]      = useState<string | null>(null)
  const [qty,               setQty]               = useState(1)
  const [variantError,      setVariantError]      = useState(false)
  const [sizeGuideOpen,     setSizeGuideOpen]      = useState(false)

  // Scroll lock — el drawer/checkout del carrito puede abrirse desde esta página también
  useEffect(() => {
    const locked = cartOpen || checkoutOpen
    document.body.style.overflow = locked ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [cartOpen, checkoutOpen])

  const [pageUrl, setPageUrl] = useState('')
  useEffect(() => { setPageUrl(window.location.href) }, [])

  const selectedVariant  = variants.find(v => v.id === selectedVariantId) ?? null
  // Agotado: el producto entero, o la variante elegida. Se recalcula con las existencias de cada carga.
  const soldOutNow = selectedVariant ? selectedVariant.soldOut : outOfStock
  const questionUrl = questionWaUrl(businessPhone, name, pageUrl)
  const consultUrl = availabilityWaUrl(
    businessPhone, name, selectedVariant ? (selectedVariant.combination_key ?? selectedVariant.valor) : null, pageUrl,
  )
  const effectivePrice   = priceUsd + (selectedVariant?.precio_extra ?? 0)
  const effectivePriceBs = priceBs !== null
    ? effectivePrice * rate
    : null

  // Por peso: kg con paso 0,1 (mínimo 0,1 kg); por unidad: enteros desde 1.
  const step   = byWeight ? WEIGHT_STEP : 1
  const minQty = step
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
      image_url:     images[0] ?? null,
      by_weight:     byWeight || undefined,
      variant_id:    selectedVariant?.id,
      variant_label: selectedVariant ? `${capitalize(selectedVariant.tipo)}: ${selectedVariant.valor}` : undefined,
    })
    return true
  }

  return (
    <div className={styles.page}>

      {/* Mini header del negocio */}
      <header className={styles.productHeader}>
        <Link href={catalogUrl} className={styles.productHeaderBrand}>
          {businessLogo ? (
            <img src={businessLogo} alt={businessName} className={styles.productHeaderLogo} />
          ) : (
            <span className={styles.productHeaderInitial}>
              {businessName.charAt(0).toUpperCase()}
            </span>
          )}
          <span className={styles.productHeaderName}>{businessName}</span>
        </Link>
        <CartHeaderButton />
      </header>

      {/* Breadcrumb */}
      <nav className={styles.breadcrumb} aria-label="Navegación">
        <Link href={catalogUrl} className={styles.breadcrumbBack}
          onClick={e => { const last = lastListUrl(slug); if (last && !e.ctrlKey && !e.metaKey) { e.preventDefault(); router.push(last) } }}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Volver al catálogo</span>
        </Link>
        {categoryName && (
          <>
            <span className={styles.breadcrumbSep} aria-hidden="true">›</span>
            <Link href={productosHref(catalogUrl, categoryName)} className={styles.breadcrumbCat}>{categoryName}</Link>
            {subcategory && (
              <>
                <span className={styles.breadcrumbSep} aria-hidden="true">›</span>
                <Link href={productosHref(catalogUrl, categoryName, subcategory)} className={styles.breadcrumbCat}>{subcategory}</Link>
              </>
            )}
          </>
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
              href={productosHref(catalogUrl, categoryName, subcategory)}
              className={styles.categoryBadge}
              style={categoryColor ? ({ color: categoryColor } as CSSProperties) : undefined}
            >
              {(subcategory ?? categoryName).toUpperCase()}
            </Link>
          )}

          <h1 className={styles.productName}>{name}</h1>

          <div className={styles.priceBlock}>
            {showUsd && (
              <span className={styles.priceUsd}>{fmtUsd(effectivePrice)}{byWeight && <span className={styles.priceUnit}>/kg</span>}</span>
            )}
            {showBs && effectivePriceBs !== null && (
              <span className={styles.priceBs}>{fmtBs(effectivePriceBs)}{byWeight && ' /kg'}</span>
            )}
          </div>

          {(showBs || financing) && (
            <div className={styles.infoLine}>
              {showBs && <span className={styles.bcvNote}>Recibimos bolívares a tasa BCV</span>}
              <FinancingNote financing={financing} />
            </div>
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
                variantGroups.map(g => (
                  <div key={g.tipo} className={styles.variantGroup}>
                    <span className={styles.variantLabel}>{capitalize(g.tipo)}</span>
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
                            aria-pressed={active}
                            aria-label={`${capitalize(g.tipo)}: ${v.valor}${soldOut ? ' — agotado' : ''}`}
                          >
                            {v.valor}{v.sku ? ` (${v.sku})` : ''}
                            {soldOut && <span className={styles.soldOutLabel}>Agotado</span>}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))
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

          {/* Estado */}
          {soldOutNow
            ? <div className={styles.outOfStockNote} role="status">Agotado</div>
            : <p className={styles.statusOk} role="status">Disponible</p>}

          {/* Agotado: consulta por WhatsApp en lugar de comprar (sin teléfono, solo el aviso) */}
          {soldOutNow && consultUrl && (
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

          {!soldOutNow && (
            <>
              <div className={styles.buyRow}>
                <div className={styles.qtyControl}>
                  <button
                    type="button"
                    className={styles.qtyBtn}
                    onClick={() => setQty(q => Math.max(minQty, roundKg(q - step)))}
                    disabled={qty <= minQty}
                    aria-label="Reducir cantidad"
                  >
                    <Minus size={14} />
                  </button>
                  <span className={styles.qtyValue} aria-label="Cantidad" data-testid="ficha-qty">{fmtCantidad(qty, byWeight)}</span>
                  <button
                    type="button"
                    className={styles.qtyBtn}
                    onClick={() => setQty(q => Math.min(availableStock, roundKg(q + step)))}
                    disabled={roundKg(qty + step) > availableStock}
                    aria-label="Aumentar cantidad"
                  >
                    <Plus size={14} />
                  </button>
                </div>
                <button
                  type="button"
                  className={styles.btnAddCart}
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

          {description && (
            <div className={styles.productDescSection}>
              <h3 className={styles.productDescTitle}>Descripción</h3>
              <p className={styles.productDescText}>{description}</p>
            </div>
          )}
        </div>
      </div>

      {/* Productos relacionados */}
      {relatedProducts.length > 0 && (
        <section className={styles.relatedSection}>
          <div className={styles.relatedHeader}>
            <h3 className={styles.relatedTitle}>Productos relacionados</h3>
            <Link href={catalogUrl} className={styles.relatedVerTodos}>
              Ver todos →
            </Link>
          </div>
          <AdaptiveGrid className={styles.relatedGrid}>
            {relatedProducts.map(rp => (
              <Link
                key={rp.id}
                href={`/catalogo/${slug}/p/${rp.id}`}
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
                  {fmtUsd(rp.priceUsd)}{rp.byWeight && ' /kg'}{!bsSoloTotal && <><br />{fmtBs(rp.priceUsd * rate)}{rp.byWeight && ' /kg'}</>}
                </p>
              </Link>
            ))}
          </AdaptiveGrid>
        </section>
      )}

      <CartDrawer slug={slug} rate={rate} currency={currency} paymentMethods={paymentMethods} />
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
