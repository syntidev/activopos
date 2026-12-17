export type SaleMode = 'weight' | 'unit' | 'service'

export interface Category {
  id: number
  business_id: number
  name: string
  color: string | null
  sort_order: number
  active: boolean
}

export interface CategoryWithCount extends Category {
  _count: { products: number }
}

export interface ProductStock {
  quantity: number
  waste: number
  net_qty: number
}

export interface PriceCalculation {
  cost_usd: number
  margin: number
  price_usd: number
  profit_usd: number
  price_bs: number
}

export interface ProductWithStock {
  id: number
  business_id: number
  category_id: number | null
  name: string
  barcode: string | null
  sku: string | null
  description: string | null
  sale_mode: SaleMode
  product_type: string
  base_unit_label: string
  price_per_kg_usd: number | null
  price_per_unit_usd: number | null
  cost_per_unit_usd: number | null
  min_stock: number
  image_path: string | null
  is_favorite: boolean
  active: boolean
  sort_order: number
  category: Category | null
  stock: ProductStock
  price_bs: number | null
  profit_usd: number | null
  is_low_stock: boolean
}

export interface InventoryEntryRecord {
  id: number
  business_id: number
  product_id: number
  quantity: number
  waste: number
  cost_per_unit_usd: number | null
  supplier: string | null
  notes: string | null
  created_by: number
  entered_at: Date
  created_at: Date
}

export interface ImportResult {
  created: number
  errors: Array<{ row: number; message: string }>
}

/* ── Editor de producto (ProductModal, nuevo, editar) ── */

export interface ProductVariantInput {
  id?: number
  name: string
  price_extra_usd: number
  stock: number
  tipo?: 'talla' | 'color' | 'personalizado'
  variant_group?: string | null
  // Equivalencia de talla escrita a mano (ej. "US 8.5") — reutiliza el campo
  // sku de ProductVariant, solo se muestra junto a chips de preset de calzado.
  sku?: string | null
  /** EAN/UPC propio de esta variante (el POS lo escanea y abre esa talla). */
  barcode?: string | null
  /** Precio propio en USD; null/ausente = usa el precio del producto. */
  price_usd?: number | null
  /** Precio Divisa propio en USD; null/ausente = usa el Divisa del producto. */
  divisa_price_usd?: number | null
  /** Solo Duplicar: datos de la variante original que la tabla no edita (color, costo, clave y tipo combinado). */
  color_hex?: string | null
  cost_usd?: number | null
  combination_key?: string | null
  tipo_combinado?: string | null
}

export type CatalogVisibility = 'visible' | 'on_request' | 'hidden'

export type Availability      = 'in_stock' | 'low_stock' | 'out_of_stock' | 'discontinued'

export interface ProductFormData {
  name: string
  description?: string | null
  barcode: string
  /** SKU / referencia del producto; '' = sin SKU. Lo envían /nuevo y /editar (el modal rápido no lo usa). */
  sku?: string
  saleMode: 'unit' | 'weight' | 'service'
  categoryId: number | null
  costPerUnitUsd: number
  costUnknown: boolean
  pricePerUnitUsd: number
  wholesalePriceUsd?: number | null
  wholesalePricePerKgUsd?: number | null
  location?: string
  notes?: string
  stockInitial: number
  stockAlertThreshold: number
  isAvailable: boolean
  catalogVisibility: CatalogVisibility
  availability: Availability
  hasVariants: boolean
  images: string[]
  variants: ProductVariantInput[]
  variantDimensions?: Array<{ tipo: string; valores: string[] }>
  variantCombinations?: Array<{ combination_key: string; stock: number; precio_extra: number }>
  badge: string
  subcategory: string
  /** '' = sin clasificar (se envía como null). */
  gender: string
  isFeatured: boolean
  /** Fijado en la pestaña Favoritos del POS (Product.is_favorite). Opcional: el modal viejo no lo edita. */
  isFavorite?: boolean
  isFixedPrice: boolean
  financingExcluded?: boolean
  /** Solo edición: true si el usuario modificó la existencia respecto a la cargada. */
  stockChanged?: boolean
  productType: 'simple' | 'combo' | 'fabricable'
  unitType: 'unit' | 'weight' | 'volume' | 'length'
  unitLabel: string
  unitStep: number
  components: Array<{ component_id: number; quantity: number }>
}

export interface ModalCategory {
  id: number
  name: string
  color: string
}

export interface EditableProduct {
  id: number
  name: string
  description?: string | null
  barcode: string | null
  /** SKU / referencia del producto (products.sku). */
  sku?: string | null
  sale_mode: 'unit' | 'weight' | 'service'
  category_id: number | null
  cost_per_unit_usd: number | null
  cost_unknown?: boolean
  price_per_unit_usd: number
  wholesale_price_usd?: number | null
  wholesale_price_per_kg_usd?: number | null
  location?: string | null
  notes?: string | null
  is_available?: boolean
  catalog_visibility?: CatalogVisibility
  availability?: Availability
  has_variants?: boolean
  images?: string[]
  variants?: ProductVariantInput[]
  badge?: string | null
  subcategory?: string | null
  gender?: string | null
  is_featured?: boolean
  is_favorite?: boolean
  is_fixed_price?: boolean
  product_type?: 'simple' | 'combo' | 'fabricable'
  unit_type?: 'unit' | 'weight' | 'volume' | 'length'
  unit_label?: string
  unit_step?: number
  stock_alert_threshold?: number | null
  stock_quantity?: number
  financing_excluded?: boolean
}

export interface DbVariant {
  id: number
  tipo: string
  valor: string
  sku: string | null
  precio_extra: number
  price_usd: number | null
  stock: number
}

export type ProductKind = 'simple' | 'weight' | 'service' | 'combo'

export interface ComponentEntry {
  component_id: number
  component_name: string
  quantity: number
  unit_label: string
}

export interface CompProduct {
  id: number
  name: string
  unit_label: string
}

export interface ApiProduct {
  id: number
  name: string
  unit_label?: string
  base_unit_label?: string
}

/* ── Listado /productos ── */

/** Categoría tal como la usa el listado (GET /api/products/categories). */
export interface ProductListCategory {
  id: number
  name: string
  color: string
  requires_preparation: boolean
  image_url?: string | null
}

/** Fila del listado (GET /api/products). */
export interface ProductListItem {
  id: number
  name: string
  description: string | null
  sku: string | null
  barcode: string | null
  sale_mode: 'unit' | 'weight' | 'service'
  price_per_unit_usd: number
  /** Precio por kg (productos por peso): price_per_unit_usd viene null en ellos. */
  price_per_kg_usd?: number | null
  variants?: { sku: string | null; valor: string }[]
  cost_per_unit_usd: number | null
  wholesale_price_usd?: number | null
  wholesale_price_per_kg_usd?: number | null
  location?: string | null
  notes?: string | null
  stock_quantity: number
  min_stock: number | null
  category: ProductListCategory | null
  category_id: number | null
  image_path?: string | null
  is_available?: boolean
  has_variants?: boolean
  show_in_catalog?: boolean
  catalog_visibility?: 'visible' | 'on_request' | 'hidden'
  availability?: 'in_stock' | 'low_stock' | 'out_of_stock' | 'discontinued'
  images?: string[] | null
  badge?: string | null
  subcategory?: string | null
  gender?: string | null
  is_featured?: boolean
  is_favorite?: boolean
  is_fixed_price?: boolean
  cost_unknown?: boolean
  product_type?: 'simple' | 'combo' | 'fabricable'
  unit_type?: 'unit' | 'weight' | 'volume' | 'length'
  unit_label?: string
  unit_step?: number
}

export type ProductStatusFilter = 'all' | 'active' | 'inactive'
/** Filtro de visibilidad en el catálogo público (Product.catalog_visibility). */
export type ProductCatalogFilter = 'all' | 'visible' | 'hidden' | 'on_request'
export type ProductSortKey = 'name' | 'price' | 'stock' | 'utility' | 'category'
export type ProductSortDir = 'asc' | 'desc'
export type ProductDeletePhase = 'confirm' | 'has_history'
export interface ProductDeleteModal { product: ProductListItem; phase: ProductDeletePhase; saving: boolean; error: string | null }

/** Colección que el editor ofrece para vincular el producto. */
export interface ProductCollectionOption { id: number; name: string }
