import { prisma } from '@/lib/prisma'
import { CATALOG_WHERE_FILTER, STATUS_QTY_CAP, stockDisplayOf } from '@/lib/catalog'
import { FOTO_ANCHOS } from '@/lib/catalog/v2'
import { subcategoryKey } from '@/lib/subcategory'
import type { FichaProductoV2, ProductoV2 } from '@/types/catalogo-v2'
import { cargarProductosV2 } from './cargar'

const RELACIONADOS_MAX = 4

function fotos(raw: string | null): string[] {
  if (!raw) return []
  try {
    const arr = JSON.parse(raw) as unknown
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/**
 * Ficha del catálogo 360 (servidor). El estado, el precio y el tope salen de cargarProductosV2 (misma regla que la lista):
 * lo que dice la ficha y lo que dice la fila nunca difieren. null = el producto no existe o no es público en este negocio.
 */
export async function cargarFichaV2(
  businessId: number, settings: unknown, slug: string, productId: number,
): Promise<{ producto: FichaProductoV2; relacionados: ProductoV2[]; categoriaId: number | null } | null> {
  const [base, extra] = await Promise.all([
    cargarProductosV2(businessId, settings, { id: productId }).then(l => l[0] ?? null),
    prisma.product.findFirst({
      where:  { id: productId, business_id: businessId, active: true, available_in_pos: true, ...CATALOG_WHERE_FILTER },
      select: {
        description: true, images: true, subcategory: true, category_id: true, updated_at: true,
        variants: {
          where:   { is_active: true },
          select:  { id: true, tipo: true, valor: true, stock: true, precio_extra: true, combination_key: true, variant_group: true, sku: true },
          orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
        },
      },
    }),
  ])
  if (!base || !extra) return null

  const soloEstado = stockDisplayOf(settings) === 'status'
  const v = extra.updated_at.getTime()
  const producto: FichaProductoV2 = {
    ...base,
    descripcion:  extra.description?.trim() || null,
    subcategoria: extra.subcategory?.trim() || null,
    fotos: fotos(extra.images).slice(0, 12).map((src, i) => ({
      src,
      srcSet: FOTO_ANCHOS.map(w => `/api/catalog/${slug}/foto/${productId}?i=${i}&w=${w}&v=${v} ${w}w`).join(', '),
    })),
    variantes: extra.variants.map(x => ({
      id:          x.id,
      tipo:        x.tipo,
      valor:       x.valor,
      extraUsd:    Number(x.precio_extra),
      agotada:     x.stock <= 0,
      tope:        soloEstado ? STATUS_QTY_CAP : Math.max(0, x.stock),
      combinacion: x.combination_key,
      grupo:       x.variant_group,
      sku:         x.sku,
    })),
  }

  // Relacionados: misma categoría, primero la misma subcategoría (clave normalizada), luego el resto; máximo 4 (igual que antes).
  let relacionados: ProductoV2[] = []
  if (extra.category_id !== null) {
    const candidatos = await prisma.product.findMany({
      where:   { business_id: businessId, active: true, available_in_pos: true, category_id: extra.category_id, id: { not: productId }, ...CATALOG_WHERE_FILTER },
      select:  { id: true, subcategory: true },
      orderBy: [{ is_featured: 'desc' }, { name: 'asc' }],
      take:    40,
    })
    const sub = extra.subcategory ? subcategoryKey(extra.subcategory) : null
    const misma = (s: string | null): boolean => sub !== null && s !== null && subcategoryKey(s) === sub
    const ids = [...candidatos].sort((a, b) => Number(misma(b.subcategory)) - Number(misma(a.subcategory))).slice(0, RELACIONADOS_MAX).map(c => c.id)
    if (ids.length) {
      const lista = await cargarProductosV2(businessId, settings, { id: { in: ids } })
      relacionados = ids.map(id => lista.find(p => p.id === id)).filter((p): p is ProductoV2 => !!p)
    }
  }
  return { producto, relacionados, categoriaId: extra.category_id }
}
