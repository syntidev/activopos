import { StoreSchema } from '@/components/catalog/CatalogSeo'
import { loadCatalogNav } from '@/lib/catalog-nav'
import { readSynonyms, withDefaultSynonyms } from '@/lib/search-synonyms'
import { cargarCatalogoV2, leerNegocioV2 } from './cargar'
import { CatalogoV2 } from './CatalogoV2'
import { RaizV2 } from './RaizV2'
import { piePublico } from './pie-publico'

/**
 * Catálogo estándar 360 (v2) — portada. La monta page.tsx cuando settings.catalogo_v2 está encendido (o el dueño pide la
 * vista previa con ?vista=v2). Mismas reglas de acceso que la portada actual: page.tsx ya validó negocio y plan.
 */
export async function PaginaV2({ slug, businessId, vista = false }: { slug: string; businessId: number; vista?: boolean }) {
  const { fila, version, color } = await leerNegocioV2(businessId)
  const [datos, nav] = await Promise.all([cargarCatalogoV2(fila, slug, version), loadCatalogNav(slug)])

  return (
    <RaizV2 slug={slug} color={color} vista={vista}>
      <StoreSchema slug={slug} />
      <CatalogoV2
        datos={datos}
        pie={piePublico(nav)}
        razonSocial={nav.razonSocial}
        sinonimos={withDefaultSynonyms(readSynonyms(fila.settings))}
      />
    </RaizV2>
  )
}
