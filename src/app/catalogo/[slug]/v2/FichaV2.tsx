import { notFound } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { ProductSchema } from '@/components/catalog/CatalogSeo'
import { loadCatalogNav } from '@/lib/catalog-nav'
import { isFinancingEffective, readFinancingConfig, toPublicFinancing } from '@/lib/financing'
import { cargarMarcoV2, leerNegocioV2 } from './cargar'
import { cargarFichaV2 } from './cargarFicha'
import { FichaCliente } from './FichaCliente'
import { RaizV2 } from './RaizV2'
import { piePublico } from './pie-publico'

interface Props { slug: string; businessId: number; productId: number; vista: boolean }

/**
 * Catálogo estándar 360 (v2) — ficha de producto (/p/[id]). La monta p/[id]/page.tsx con el mismo interruptor que la portada
 * (settings.catalogo_v2) o la vista previa del dueño; page.tsx ya validó negocio y plan. Comparte marco y pedido con la portada.
 */
export async function FichaV2({ slug, businessId, productId, vista }: Props) {
  const { fila, version, color } = await leerNegocioV2(businessId)
  const [marco, ficha, nav, excluido] = await Promise.all([
    cargarMarcoV2(fila, slug, version),
    cargarFichaV2(businessId, fila.settings, slug, productId),
    loadCatalogNav(slug),
    prisma.product.findFirst({ where: { id: productId, business_id: businessId }, select: { financing_excluded: true } }),
  ])
  if (!ficha || !excluido) notFound()

  // Sello de financiamiento: activado en Configuración Y producto no excluido (igual que la ficha anterior).
  const cfg = readFinancingConfig(fila.settings, businessId)
  const financing = isFinancingEffective(cfg, excluido) ? toPublicFinancing(cfg) : null

  return (
    <RaizV2 slug={slug} color={color} vista={vista}>
      <ProductSchema slug={slug} id={productId} />
      <FichaCliente
        negocio={marco.negocio}
        tasa={marco.tasa}
        producto={ficha.producto}
        relacionados={ficha.relacionados}
        financing={financing}
        pie={piePublico(nav)}
        razonSocial={nav.razonSocial}
      />
    </RaizV2>
  )
}
