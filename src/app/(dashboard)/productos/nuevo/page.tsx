'use client'

import { Suspense, useState, useEffect, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { useProductForm } from '@/hooks/useProductForm'
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard'
import { usePlanGate } from '@/hooks/usePlanGate'
import { UpgradeModal } from '@/components/ui/UpgradeModal'
import { CategoryModal } from '@/components/products/CategoryModal'
import { ProductFormLayout } from '@/components/products/ProductFormLayout'
import { SaveBar } from '@/components/products/SaveBar'
import type { ProductFormData, ModalCategory, EditableProduct } from '@/components/products/ProductModal'
import { toEditable, duplicateExtras, type ApiProductDetail, type DuplicateExtras } from '@/lib/product-editable'
import s from './NuevoProducto.module.css'

const FORM_ID = 'nuevo-producto-form'

function NuevoProductoForm() {
  const router = useRouter()
  const duplicar = useSearchParams().get('duplicar')
  const dupId = duplicar && /^\d+$/.test(duplicar) ? Number(duplicar) : null
  const [categories, setCategories] = useState<ModalCategory[]>([])
  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [hasCatalogPlan, setHasCatalogPlan] = useState(false)
  const { guardedFetch, upgradeReason, clearUpgrade } = usePlanGate()

  /* ── Duplicar (?duplicar=<id>): precarga desde el GET existente. No hereda sku, código de barras, imágenes ni stock;
     opciones, componentes del combo y colecciones no se copian en esta fase y se avisa solo si el original los tiene. ── */
  const [seed, setSeed]       = useState<EditableProduct | null>(null)
  const [extras, setExtras]   = useState<DuplicateExtras | null>(null)
  const [dupWarn, setDupWarn] = useState<string | null>(null)
  const [dupError, setDupError] = useState<string | null>(null)
  useEffect(() => {
    if (dupId == null) return
    let active = true
    const json = async (url: string): Promise<Record<string, unknown> | null> => {
      try { const r = await fetch(url); return r.ok ? ((await r.json()) as Record<string, unknown>) : null } catch { return null }
    }
    void (async () => {
      const prod = await json(`/api/products/${dupId}`)
      if (!active) return
      if (!prod?.product) { setDupError('No se pudo cargar el producto a duplicar.'); return }
      const p = prod.product as ApiProductDetail
      const [opts, comps, cols] = await Promise.all([
        json(`/api/products/${dupId}/options`), json(`/api/products/${dupId}/components`), json(`/api/products/${dupId}/collections`),
      ])
      if (!active) return
      const noCopiado: string[] = []
      if (Array.isArray(opts?.groups) && opts.groups.length > 0) noCopiado.push('las opciones')
      if (Array.isArray(comps?.components) && comps.components.length > 0) noCopiado.push('los componentes del combo')
      if (Array.isArray(cols?.collection_ids) && cols.collection_ids.length > 0) noCopiado.push('las colecciones')
      setDupWarn(noCopiado.length ? noCopiado.join(', ') : null)
      setExtras(duplicateExtras(p))
      setSeed(toEditable(p))
    })()
    return () => { active = false }
  }, [dupId])

  useEffect(() => {
    fetch('/api/plan/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'access_catalog' }),
    })
      .then(res => res.json())
      .then(data => setHasCatalogPlan(!!data.allowed))
      .catch(() => {})
  }, [])

  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/products/categories')
      if (res.ok) {
        const data = await res.json()
        setCategories(data.categories ?? [])
      }
    } catch { /* non-critical */ }
  }, [])

  useEffect(() => { void fetchCategories() }, [fetchCategories])

  /* ── Guardar producto — mismo endpoint POST que el modal ── */
  const handleSave = useCallback(async (data: ProductFormData) => {
    const res = await guardedFetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name:               data.name,
        description:        data.description ?? null,
        barcode:            data.barcode || null,
        sku:                data.sku || null,
        sale_mode:          data.saleMode,
        product_type:       data.productType,
        unit_type:          data.unitType,
        unit_label:         data.unitLabel,
        unit_step:          data.unitStep,
        components:         data.components,
        category_id:        data.categoryId,
        cost_per_unit_usd:  data.costPerUnitUsd,
        price_per_unit_usd: data.pricePerUnitUsd,
        wholesale_price_usd:        data.wholesalePriceUsd        ?? null,
        wholesale_price_per_kg_usd: data.wholesalePricePerKgUsd ?? null,
        location:           data.location || null,
        notes:              data.notes    || null,
        is_available:       data.isAvailable,
        catalog_visibility: data.catalogVisibility,
        availability:       data.availability,
        show_in_catalog:    data.catalogVisibility !== 'hidden',
        has_variants:       data.hasVariants,
        variants:           data.hasVariants && data.variants.length
          ? data.variants.map(v => ({
              tipo:          v.tipo_combinado ?? v.tipo ?? 'personalizado',
              valor:         v.name,
              precio_extra:  v.price_extra_usd,
              stock:         v.stock,
              variant_group: v.variant_group ?? null,
              sku:           v.sku ?? null,
              barcode:       v.barcode ?? null,
              color_hex:       v.color_hex ?? null,
              cost_usd:        v.cost_usd ?? null,
              combination_key: v.combination_key ?? null,
            }))
          : undefined,
        variant_dimensions:   data.variantDimensions,
        variant_combinations: data.variantCombinations,
        images:             data.images,
        badge:              data.badge || 'none',
        subcategory:        data.subcategory || null,
        gender:             data.gender || null,
        is_featured:        data.isFeatured,
        is_favorite:        data.isFavorite,
        is_fixed_price:     data.isFixedPrice,
        financing_excluded: data.financingExcluded,
        cost_unknown:       data.costUnknown,
        stock_quantity:     data.stockInitial,
        stock_alert_threshold: data.stockAlertThreshold,
        ...(extras ?? {}),
      }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err?.error ?? `Error ${res.status}`)
    }
    // El alta de producto no acepta precio propio por variante: se aplica con el endpoint de variantes.
    const own = data.variants.filter(v => v.price_usd != null || v.divisa_price_usd != null)
    if (data.hasVariants && own.length) {
      const created = await res.json() as { product?: { id: number; variants: Array<{ id: number; valor: string }> } }
      const pid = created.product?.id
      for (const v of own) {
        const vid = created.product?.variants.find(x => x.valor === v.name)?.id
        if (!pid || !vid) continue
        await fetch(`/api/products/${pid}/variants/${vid}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ price_usd: v.price_usd ?? null, divisa_price_usd: v.divisa_price_usd ?? null }),
        })
      }
    }
    router.push('/productos')
  }, [router, guardedFetch, extras])

  const handleSaveCategory = useCallback(async (name: string, color: string, requiresPreparation: boolean) => {
    const res = await fetch('/api/products/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, color, requires_preparation: requiresPreparation }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err?.error ?? `Error ${res.status}`)
    }
    await fetchCategories()
  }, [fetchCategories])

  const f = useProductForm({ hasCatalogPlan, seedProduct: seed, onSave: handleSave })
  useUnsavedChangesGuard(f.isDirty, 'Si sales ahora, perderás los cambios en este producto.')

  return (
    <div className={s.page}>
      {/* ── Header fijo ── */}
      <header className={s.header}>
        <div className={s.headerLeft}>
          <Link href="/productos" className={s.backLink} aria-label="Volver a Productos">
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
          <h1 className={s.title}>{dupId ? 'Duplicar producto' : 'Nuevo Producto'}</h1>
        </div>
      </header>

      {dupError && <p className={s.avisoError} role="alert" data-testid="dup-error">{dupError}</p>}
      {dupWarn && <p className={s.aviso} role="status" data-testid="dup-aviso">No se copiaron: {dupWarn}. Agrégalos de nuevo en el producto nuevo.</p>}

      {f.dupVariantsFailed && <p className={s.avisoError} role="alert" data-testid="dup-variantes-error">No se pudieron copiar las variantes. Agrégalas de nuevo en el producto nuevo.</p>}

      {/* Duplicar: el formulario aparece cuando el original ya cargó, así lo que llega tarde no pisa lo tecleado. */}
      {dupId && !seed ? (
        !dupError && <p className={s.aviso} role="status" data-testid="dup-cargando">Cargando producto…</p>
      ) : (
        <form id={FORM_ID} onSubmit={f.handleSubmit} noValidate className={s.grid}>
          <ProductFormLayout
            f={f}
            categories={categories}
            onNewCategory={() => setShowCategoryModal(true)}
          />
        </form>
      )}

      <CategoryModal
        isOpen={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        onSave={handleSaveCategory}
      />

      <SaveBar formId={FORM_ID} isSaving={f.isSaving} onCancel={() => router.back()} saveLabel="Guardar producto" disabled={(dupId != null && !seed) || f.dupVariantsLoading} />

      <UpgradeModal reason={upgradeReason} onClose={clearUpgrade} />
    </div>
  )
}

export default function NuevoProductoPage() {
  return (
    <Suspense fallback={null}>
      <NuevoProductoForm />
    </Suspense>
  )
}
