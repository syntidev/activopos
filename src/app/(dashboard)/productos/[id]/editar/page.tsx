'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Copy, Loader2 } from 'lucide-react'
import { useProductForm } from '@/hooks/useProductForm'
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard'
import { usePlanGate } from '@/hooks/usePlanGate'
import { UpgradeModal } from '@/components/ui/UpgradeModal'
import { useToast } from '@/components/ui/Toast'
import { CategoryModal } from '@/components/products/CategoryModal'
import { ProductFormLayout } from '@/components/products/ProductFormLayout'
import { ProductOptionsEditor } from '@/components/products/ProductOptionsEditor'
import { SaveBar } from '@/components/products/SaveBar'
import { KredixSerialCard, useLlevaSerial } from '@/components/kredix/KredixSerialCard'
import type { ProductFormData, ModalCategory, EditableProduct, ProductCollectionOption as CollectionOption } from '@/types/products'
import { toEditable, type ApiProductDetail } from '@/lib/product-editable'
import m from '@/components/products/modals.module.css'
import s from '../../nuevo/NuevoProducto.module.css'

const FORM_ID = 'editar-producto-form'

export default function EditarProductoPage({ params }: { params: { id: string } }) {
  const router = useRouter()
  const { toast } = useToast()
  const productId = params.id

  const [editProduct, setEditProduct] = useState<EditableProduct | null>(null)
  const [loading, setLoading]         = useState(true)
  const [loadError, setLoadError]     = useState<string | null>(null)
  const [categories, setCategories]   = useState<ModalCategory[]>([])
  const [showCategoryModal, setShowCategoryModal] = useState(false)
  const [hasCatalogPlan, setHasCatalogPlan] = useState(false)
  const { guardedFetch, upgradeReason, clearUpgrade } = usePlanGate()

  // Colecciones — desacoplado del resto del form: POST /api/products/[id]/collections
  // es un endpoint de reemplazo completo aparte (no viaja en el PATCH principal del
  // producto), así que se guarda con su propio botón, igual de simple que category_id
  // pero sin mezclar su estado con useProductForm.
  const [allCollections, setAllCollections]         = useState<CollectionOption[]>([])
  const [selectedCollections, setSelectedCollections] = useState<Set<number>>(new Set())
  const [collectionsBusy, setCollectionsBusy]       = useState(false)
  const [collectionsDirty, setCollectionsDirty]     = useState(false)

  useEffect(() => {
    fetch('/api/plan/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'access_catalog' }),
    })
      .then(res => { if (!res.ok) throw new Error(); return res.json() })
      .then(data => setHasCatalogPlan(!!data.allowed))
      .catch(() => toast('No se pudo verificar el plan del catálogo. Recarga la página para intentarlo de nuevo.', 'warning'))
  }, [toast])

  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch('/api/products/categories')
      if (!res.ok) { toast('No se pudieron cargar las categorías.', 'error'); return }
      const data = await res.json()
      setCategories(data.categories ?? [])
    } catch {
      toast('Sin conexión con el servidor: no se cargaron las categorías.', 'error')
    }
  }, [toast])

  useEffect(() => { void fetchCategories() }, [fetchCategories])

  useEffect(() => {
    let cancelled = false
    // No crítico (el producto se edita igual), pero se avisa: sin esto la sección Colecciones se vería vacía sin explicación.
    const ok = (r: Response): Promise<unknown> => { if (!r.ok) throw new Error(); return r.json() }
    Promise.all([
      fetch('/api/collections').then(ok),
      fetch(`/api/products/${productId}/collections`).then(ok),
    ]).then(([colData, linkData]) => {
      if (cancelled) return
      setAllCollections((colData as { collections?: CollectionOption[] }).collections ?? [])
      setSelectedCollections(new Set((linkData as { collection_ids?: number[] }).collection_ids ?? []))
    }).catch(() => {
      if (!cancelled) toast('No se pudieron cargar las colecciones de este producto.', 'warning')
    })
    return () => { cancelled = true }
  }, [productId, toast])

  function toggleCollection(id: number) {
    setSelectedCollections(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
    setCollectionsDirty(true)
  }

  async function saveCollections() {
    setCollectionsBusy(true)
    try {
      const res = await fetch(`/api/products/${productId}/collections`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ collection_ids: Array.from(selectedCollections) }),
      })
      if (!res.ok) { throw new Error() }
      setCollectionsDirty(false)
    } catch {
      alert('Error al guardar las colecciones.')
    } finally {
      setCollectionsBusy(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError(null)
    fetch(`/api/products/${productId}`)
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          throw new Error(err?.error ?? `Error ${res.status}`)
        }
        return res.json()
      })
      .then((data) => {
        if (cancelled) return
        setEditProduct(toEditable(data.product as ApiProductDetail))
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setLoadError(e instanceof Error ? e.message : 'No se pudo cargar el producto')
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [productId])

  /* ── Guardar cambios — PATCH /api/products/[id] (único método update del route) ── */
  const [llevaSerial, setLlevaSerial] = useLlevaSerial(Number(productId))
  const handleSave = useCallback(async (data: ProductFormData) => {
    const res = await guardedFetch(`/api/products/${productId}`, {
      method: 'PATCH',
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
        images:             data.images,
        badge:              data.badge || 'none',
        subcategory:        data.subcategory || null,
        gender:             data.gender || null,
        is_featured:        data.isFeatured,
        is_favorite:        data.isFavorite,
        is_fixed_price:     data.isFixedPrice,
        cost_unknown:       data.costUnknown,
        stock_alert_threshold: data.stockAlertThreshold,
        financing_excluded: data.financingExcluded,
        // Puente Kredix: default de la casilla «Lleva serial» del cobro (solo si el negocio tiene el puente).
        ...(llevaSerial !== null ? { lleva_serial: llevaSerial } : {}),
        // Servidor calcula delta vs. existencia actual y registra el ajuste.
        ...(data.hasVariants || data.saleMode === 'service' || !data.stockChanged ? {} : { stock_quantity: data.stockInitial }),
      }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err?.error ?? `Error ${res.status}`)
    }
    router.push('/productos')
  }, [productId, router, guardedFetch, llevaSerial])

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

  const f = useProductForm({ editProduct, hasCatalogPlan, onSave: handleSave })
  useUnsavedChangesGuard(f.isDirty, 'Si sales ahora, perderás los cambios en este producto.')

  return (
    <div className={s.page}>
      {/* ── Header fijo ── */}
      <header className={s.header}>
        <div className={s.headerLeft}>
          <Link href="/productos" className={s.backLink} aria-label="Volver a Productos">
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
          <h1 className={s.title}>{editProduct ? `Editar: ${editProduct.name}` : 'Editar Producto'}</h1>
        </div>
        {editProduct && (
          <Link href={`/productos/nuevo?duplicar=${editProduct.id}`} className={s.dupLink} data-testid="editar-duplicar">
            <Copy size={16} aria-hidden="true" />
            Duplicar
          </Link>
        )}
      </header>

      {loading ? (
        <div className={s.card}>
          <Loader2 size={20} aria-label="Cargando" />
          <p className={m.label}>Cargando producto…</p>
        </div>
      ) : loadError ? (
        <div className={s.card}>
          <p className={m.errorMsg}>{loadError}</p>
          <button type="button" className={m.btnSecondary} onClick={() => router.push('/productos')}>
            Volver a Productos
          </button>
        </div>
      ) : (
        <>
          <form id={FORM_ID} onSubmit={f.handleSubmit} noValidate className={s.grid}>
            <ProductFormLayout
              f={f}
              categories={categories}
              onNewCategory={() => setShowCategoryModal(true)}
            />
          </form>

          {/* Colecciones: fuera del <form> principal a propósito -- guarda con
              su propio POST /api/products/[id]/collections (reemplazo completo),
              no viaja en el PATCH de arriba. Tenant sin colecciones configuradas
              -> allCollections=[] y esto no renderiza nada, cero cambio visual. */}
          {allCollections.length > 0 && (
            <div className={s.card}>
              <h2 className={m.modalTitle}>Colecciones</h2>
              <p className={m.modalSubtitle}>
                Agrupa este producto en una edición/temporada para mostrarlo en su propio
                carrusel del catálogo, además de su categoría normal.
              </p>
              <div className={m.formGroup}>
                {allCollections.map(c => (
                  <label key={c.id} className={s.combineToggleRow}>
                    <input
                      type="checkbox"
                      checked={selectedCollections.has(c.id)}
                      onChange={() => toggleCollection(c.id)}
                    />
                    <span>{c.name}</span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                className={m.btnSecondary}
                onClick={saveCollections}
                disabled={collectionsBusy || !collectionsDirty}
              >
                {collectionsBusy ? 'Guardando...' : 'Guardar colecciones'}
              </button>
            </div>
          )}

          {/* Opciones del plato (grupos "Tocineta: Pavo / Cochino", extras): fuera del <form> principal, con su propio PUT
              /api/products/[id]/options (reemplazo completo). Solo existe con el producto ya guardado. */}
          <div className={s.card}>
            <ProductOptionsEditor productId={Number(productId)} />
          </div>

          {/* Puente Kredix: «Lleva serial (garantía)», viaja en el mismo PATCH del formulario. Sin el módulo no se pinta. */}
          <KredixSerialCard valor={llevaSerial} onChange={setLlevaSerial} className={s.card} />
        </>
      )}

      <CategoryModal
        isOpen={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        onSave={handleSaveCategory}
      />

      {!loading && !loadError && (
        <SaveBar formId={FORM_ID} isSaving={f.isSaving} onCancel={() => router.back()} saveLabel="Guardar cambios" disabled={!editProduct} />
      )}

      <UpgradeModal reason={upgradeReason} onClose={clearUpgrade} />
    </div>
  )
}
