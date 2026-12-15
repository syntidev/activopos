'use client'

import { useState, useEffect, useMemo, useCallback } from 'react'
import { Barcode, ScanBarcode, Search, LayoutGrid, List, Star } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { ProductCard } from '@/components/pos/ProductCard'
import { ProductListRow } from '@/components/pos/ProductListRow'
import { useToast } from '@/components/ui'
import type { ProductForPOS } from '@/lib/pos'
import type { PriceMode } from '@/lib/pricing'
import { cardPrice, toPOSProduct, type ApiPOSProduct } from '@/lib/pos-products'
import { usePosFavoritos } from '@/hooks/usePosFavoritos'
import { useFijarFavorito, type FijarFavoritoApi } from '@/components/pos/FavoritoFijar'
import styles from './pos.module.css'

type ViewMode = 'grid' | 'list'

interface BrowseProduct extends ProductForPOS {
  category_name: string | null
}

/* ── Normalización: la ÚNICA es toPOSProduct (lib/pos-products); browse solo le suma la categoría ── */

interface ApiBrowseProduct extends ApiPOSProduct {
  category?: { name: string } | null
}

const toBrowse = (p: ApiBrowseProduct): BrowseProduct => ({ ...toPOSProduct(p), category_name: p.category?.name ?? null })

/* ── Props ─────────────────────────────────────────────────────────────────── */

interface LeftPanelProps {
  search: string
  onSearchChange: (v: string) => void
  isSearching: boolean
  results: ProductForPOS[]
  rate: number
  /** Modo de precio del ticket activo: todas las tarjetas, filas y chips muestran el precio de ESE modo. */
  mode: PriceMode
  onProductClick: (p: ProductForPOS) => void
  onScannerOpen?: () => void
  /** < 768 px: siempre grilla de 2 columnas, sin toggle de vista ni recientes. */
  mobile?: boolean
  /** admin / super_admin: mantener presionado (o clic derecho) un producto lo fija o quita de Favoritos. */
  puedeFijar?: boolean
}

/** Pestaña "Favoritos" (primera, abierta por defecto si tiene productos): GET /api/pos/favoritos. */
const FAVORITOS = '__favoritos__'

/* ── Component ─────────────────────────────────────────────────────────────── */

export function LeftPanel({
  search, onSearchChange, isSearching, results, rate, mode, onProductClick, onScannerOpen, mobile = false, puedeFijar = false,
}: LeftPanelProps) {
  const { toast } = useToast()

  /* ── View mode (localStorage) ── */
  const [savedViewMode, setViewMode] = useState<ViewMode>('grid')
  const viewMode: ViewMode = mobile ? 'grid' : savedViewMode

  useEffect(() => {
    const saved = localStorage.getItem('pos_view')
    if (saved === 'grid' || saved === 'list') setViewMode(saved)
  }, [])

  const handleViewChange = useCallback((mode: ViewMode) => {
    setViewMode(mode)
    localStorage.setItem('pos_view', mode)
  }, [])

  /* ── Browse products (all POS products, loaded once) ── */
  const [browseProducts, setBrowseProducts] = useState<BrowseProduct[]>([])
  const [browseLoading, setBrowseLoading]   = useState(true)

  useEffect(() => {
    setBrowseLoading(true)
    fetch('/api/products?available=true')
      .then(r => r.json())
      .then((data: { products?: ApiBrowseProduct[] }) => {
        setBrowseProducts((data.products ?? []).map(toBrowse))
      })
      .catch(() => setBrowseProducts([]))
      .finally(() => setBrowseLoading(false))
  }, [])

  /* ── Recent products (from CLI-A endpoint) ── */
  const [recientes, setRecientes] = useState<ProductForPOS[]>([])

  useEffect(() => {
    fetch('/api/products/recent')
      .then(r => r.json())
      .then((data: { products?: ApiPOSProduct[] }) => {
        setRecientes((data.products ?? []).map(toPOSProduct))
      })
      .catch(() => setRecientes([]))
  }, [])

  /* ── Favoritos (según el ajuste del dueño) ── */
  const favoritos = usePosFavoritos()
  const fijar = useFijarFavorito(puedeFijar)
  const favoritosLista = useMemo(() => {
    const porId = new Map(browseProducts.map(p => [p.id, p]))
    return favoritos.items.map(f => porId.get(f.id)).filter((p): p is BrowseProduct => !!p)
  }, [browseProducts, favoritos.items])

  /* ── Category tabs ── (undefined = aún sin elegir: Favoritos si tiene productos, si no Todo) */
  const [chosenCategory, setActiveCategory] = useState<string | null | undefined>(undefined)
  const activeCategory: string | null = chosenCategory !== undefined ? chosenCategory : (favoritosLista.length > 0 ? FAVORITOS : null)

  const categories = useMemo(() => {
    const seen = new Set<string>()
    const result: string[] = []
    for (const p of browseProducts) {
      if (p.category_name && !seen.has(p.category_name)) {
        seen.add(p.category_name)
        result.push(p.category_name)
      }
    }
    return result.sort((a, b) => a.localeCompare(b, 'es'))
  }, [browseProducts])

  /* ── Filtered browse products ── */
  const filteredBrowse = useMemo(
    () => activeCategory === FAVORITOS
      ? favoritosLista
      : activeCategory
        ? browseProducts.filter(p => p.category_name === activeCategory)
        : browseProducts,
    [browseProducts, activeCategory, favoritosLista],
  )

  const inSearchMode = search.trim().length > 0

  return (
    <div className={styles.leftPanel}>

      {/* ── Search bar + view toggle ── */}
      <div className={styles.searchBar}>
        <div className={styles.searchBarRow}>
          <div className={styles.searchInputWrapper}>
            <Search size={18} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Buscar producto o código..."
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || isSearching || !search.trim()) return
                e.preventDefault()
                if (results.length > 0) {
                  onProductClick(results[0])
                  onSearchChange('')
                } else {
                  toast(`Producto no encontrado: ${search.trim()}`, 'error')
                }
              }}
              autoComplete="off"
              aria-label="Buscar producto"
            />
            {isSearching
              ? <span className={styles.searchSpinner} aria-hidden="true" />
              : (
                <button
                  className={styles.cameraBtn}
                  aria-label="Escáner de código de barras"
                  type="button"
                  onClick={onScannerOpen}
                >
                  <ScanBarcode size={18} aria-hidden="true" />
                </button>
              )
            }
          </div>

          {/* View mode toggle */}
          {!mobile && <div className={styles.viewToggle} role="group" aria-label="Vista de productos">
            <button
              type="button"
              className={`${styles.viewToggleBtn} ${viewMode === 'grid' ? styles.viewToggleActive : ''}`}
              onClick={() => handleViewChange('grid')}
              aria-pressed={viewMode === 'grid'}
              aria-label="Vista cuadrícula"
            >
              <LayoutGrid size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`${styles.viewToggleBtn} ${viewMode === 'list' ? styles.viewToggleActive : ''}`}
              onClick={() => handleViewChange('list')}
              aria-pressed={viewMode === 'list'}
              aria-label="Vista lista"
            >
              <List size={18} aria-hidden="true" />
            </button>
          </div>}
        </div>
      </div>

      {/* ── Browse-only sections (hidden during search) ── */}
      {!inSearchMode && (
        <>
          {/* Recientes */}
          {!mobile && recientes.length > 0 && (
            <div className={styles.recentesSection}>
              <p className={styles.recentesLabel}>Recientes</p>
              <div className={styles.recentesScroll}>
                {recientes.map(p => (
                  <RecenteChip
                    key={p.id}
                    product={p}
                    rate={rate}
                    mode={mode}
                    onAdd={onProductClick}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Category tabs */}
          {(categories.length > 0 || favoritosLista.length > 0) && (
            <div
              className={styles.categoryTabs}
              role="tablist"
              aria-label="Filtrar por categoría"
            >
              {/* ui-ok: pestaña de categoría, mismo patrón que las demás pestañas del POS */}
              <button
                type="button"
                role="tab"
                className={`${styles.categoryTab} ${styles.categoryTabIcono} ${activeCategory === FAVORITOS ? styles.categoryTabActive : ''}`}
                onClick={() => setActiveCategory(FAVORITOS)}
                aria-selected={activeCategory === FAVORITOS}
                data-testid="tab-favoritos"
              >
                <Star size={14} aria-hidden="true" />
                Favoritos
              </button>
              <button
                type="button"
                role="tab"
                className={`${styles.categoryTab} ${activeCategory === null ? styles.categoryTabActive : ''}`}
                onClick={() => setActiveCategory(null)}
                aria-selected={activeCategory === null}
              >
                Todo
              </button>
              {categories.map(cat => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  className={`${styles.categoryTab} ${activeCategory === cat ? styles.categoryTabActive : ''}`}
                  onClick={() => setActiveCategory(cat)}
                  aria-selected={activeCategory === cat}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {/* ── Products area ── */}
      <div className={styles.resultsArea}>
        {inSearchMode ? (
          /* Search results */
          <>
            {!isSearching && results.length === 0 && <NoResults query={search} />}
            {results.length > 0 && (
              <ProductsView
                products={results}
                viewMode={viewMode}
                rate={rate}
                mode={mode}
                onAdd={onProductClick}
                fijar={fijar}
              />
            )}
          </>
        ) : (
          /* Browse mode */
          <>
            {browseLoading && <BrowseLoading />}
            {!browseLoading && browseProducts.length === 0 && <SearchEmpty />}
            {!browseLoading && browseProducts.length > 0 && activeCategory === FAVORITOS && filteredBrowse.length === 0 && (
              <p className={styles.favoritosVacio}>
                {favoritos.cargando ? 'Cargando favoritos…' : 'Aún no hay favoritos: fíjalos con la estrella en Productos o se llenan solos con lo que más vendes.'}
              </p>
            )}
            {!browseLoading && browseProducts.length > 0 && (
              <ProductsView
                products={filteredBrowse}
                viewMode={viewMode}
                rate={rate}
                mode={mode}
                onAdd={onProductClick}
                fijar={fijar}
              />
            )}
          </>
        )}
      </div>
      {fijar.menu}
    </div>
  )
}

/* ── Sub-components ────────────────────────────────────────────────────────── */

interface ProductsViewProps {
  products: ProductForPOS[]
  viewMode: ViewMode
  rate: number
  mode: PriceMode
  onAdd: (p: ProductForPOS) => void
  fijar: FijarFavoritoApi
}

function ProductsView({ products, viewMode, rate, mode, onAdd, fijar }: ProductsViewProps) {
  if (viewMode === 'list') {
    return (
      <div className={styles.productList}>
        <AnimatePresence mode="popLayout">
          {products.map(p => (
            <ProductListRow key={p.id} product={p} rate={rate} mode={mode} onAdd={onAdd} />
          ))}
        </AnimatePresence>
      </div>
    )
  }

  return (
    <div className={styles.productGrid}>
      <AnimatePresence mode="popLayout">
        {products.map((p, i) => (
          <motion.div
            key={p.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ delay: i < 20 ? i * 0.02 : 0, duration: 0.15 }}
            {...fijar.gesto(p)}
          >
            <ProductCard product={p} rate={rate} mode={mode} onAdd={onAdd} fijado={fijar.esFijado(p)} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}

interface RecenteChipProps {
  product: ProductForPOS
  rate: number
  mode: PriceMode
  onAdd: (p: ProductForPOS) => void
}

function RecenteChip({ product, mode, onAdd }: RecenteChipProps) {
  const { price } = cardPrice(product, mode)

  const outOfStock = (product.stock?.net_qty ?? 0) <= 0

  return (
    <motion.button
      type="button"
      className={`${styles.recenteChip} ${outOfStock ? styles.recenteChipDisabled : ''}`}
      onClick={() => !outOfStock && onAdd(product)}
      disabled={outOfStock}
      whileTap={outOfStock ? {} : { scale: 0.95 }}
      transition={{ duration: 0.08 }}
      aria-label={`Agregar ${product.name} al ticket`}
    >
      <span className={styles.recenteChipName}>{product.name}</span>
      <span className={styles.recenteChipPrice}>${price.toFixed(2)}</span>
    </motion.button>
  )
}

function BrowseLoading() {
  return (
    <div className={styles.browseLoading}>
      <span className={styles.browseLoadingSpinner} aria-hidden="true" />
      <span className={styles.browseLoadingText}>Cargando productos…</span>
    </div>
  )
}

function SearchEmpty() {
  return (
    <div className={styles.searchEmpty}>
      <Barcode size={56} strokeWidth={1} aria-hidden="true" />
      <p className={styles.emptyTitle}>Escanea o escribe para buscar</p>
      <p className={styles.emptySubtitle}>Código de barras, nombre o referencia del producto</p>
    </div>
  )
}

function NoResults({ query }: { query: string }) {
  return (
    <div className={styles.searchEmpty}>
      <Search size={40} strokeWidth={1} aria-hidden="true" />
      <p className={styles.emptyTitle}>Sin resultados para &ldquo;{query}&rdquo;</p>
      <p className={styles.emptySubtitle}>Verifica el nombre o agrégalo en Productos</p>
    </div>
  )
}
