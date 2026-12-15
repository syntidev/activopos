import type { EditableProduct } from '@/components/products/ProductModal'

/**
 * Forma parcial de la respuesta de GET /api/products/[id] (solo campos usados) y su mapeo al formulario de producto.
 * La comparten /productos/[id]/editar y /productos/nuevo?duplicar=<id> (Duplicar producto, fase 1).
 */
export interface ApiProductDetail {
  id: number
  name: string
  description: string | null
  barcode: string | null
  sku?: string | null
  sale_mode: EditableProduct['sale_mode']
  category_id: number | null
  cost_per_unit_usd: number | null
  price_per_unit_usd: number | null
  wholesale_price_usd?: number | null
  wholesale_price_per_kg_usd?: number | null
  location?: string | null
  notes?: string | null
  is_available?: boolean
  catalog_visibility?: EditableProduct['catalog_visibility']
  availability?: EditableProduct['availability']
  has_variants?: boolean
  images?: string | string[] | null
  badge?: string | null
  subcategory?: string | null
  gender?: string | null
  is_featured?: boolean
  is_fixed_price?: boolean
  cost_unknown?: boolean
  product_type?: EditableProduct['product_type']
  unit_type?: EditableProduct['unit_type']
  unit_label?: string
  unit_step?: number | string | null
  stock_alert_threshold?: number | null
  stock?: { net_qty: number }
  financing_excluded?: boolean
  // Campos que el formulario no edita pero un duplicado sí hereda (ver DuplicateExtras).
  brand_id?: number | null
  precio_divisa?: number | string | null
  precio_cashea?: number | string | null
  min_stock?: number | string | null
  is_favorite?: boolean
  sort_order?: number
  financing_eligible?: boolean
}

/* images llega como string JSON crudo desde la DB (GET hace ...product) */
function parseImages(raw: ApiProductDetail['images']): string[] {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    } catch { return [] }
  }
  return []
}

export function toEditable(p: ApiProductDetail): EditableProduct {
  return {
    id:                 p.id,
    name:               p.name,
    description:        p.description,
    barcode:            p.barcode,
    sku:                p.sku,
    sale_mode:          p.sale_mode,
    category_id:        p.category_id,
    cost_per_unit_usd:  p.cost_per_unit_usd,
    price_per_unit_usd: p.price_per_unit_usd ?? 0,
    wholesale_price_usd:        p.wholesale_price_usd,
    wholesale_price_per_kg_usd: p.wholesale_price_per_kg_usd,
    location:           p.location,
    notes:              p.notes,
    is_available:       p.is_available,
    catalog_visibility: p.catalog_visibility,
    availability:       p.availability,
    has_variants:       p.has_variants,
    images:             parseImages(p.images),
    badge:              p.badge,
    subcategory:        p.subcategory,
    gender:             p.gender,
    is_featured:        p.is_featured,
    is_favorite:        p.is_favorite,
    is_fixed_price:     p.is_fixed_price,
    cost_unknown:       p.cost_unknown,
    product_type:       p.product_type,
    unit_type:          p.unit_type,
    unit_label:         p.unit_label,
    unit_step:          p.unit_step != null ? Number(p.unit_step) : undefined,
    stock_alert_threshold: p.stock_alert_threshold,
    stock_quantity:     p.stock?.net_qty,
    financing_excluded: p.financing_excluded,
  }
}

/** Campos del producto que el formulario no muestra pero un duplicado hereda tal cual (viajan en el mismo POST /api/products). */
export interface DuplicateExtras {
  brand_id:           number | null
  precio_divisa:      number | null
  precio_cashea:      number | null
  min_stock:          number
  is_favorite:        boolean
  sort_order:         number
  financing_eligible: boolean
}

const numOrNull = (v: number | string | null | undefined): number | null => (v == null || v === '' ? null : Number(v))

export function duplicateExtras(p: ApiProductDetail): DuplicateExtras {
  return {
    brand_id:           p.brand_id ?? null,
    precio_divisa:      numOrNull(p.precio_divisa),
    precio_cashea:      numOrNull(p.precio_cashea),
    min_stock:          Number(p.min_stock ?? 0),
    is_favorite:        p.is_favorite ?? false,
    sort_order:         p.sort_order ?? 0,
    financing_eligible: p.financing_eligible ?? false,
  }
}
