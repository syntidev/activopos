import { loadCatalogNav } from '@/lib/catalog-nav'
import { readSynonyms, withDefaultSynonyms } from '@/lib/search-synonyms'
import { cargarCatalogoV2, leerNegocioV2 } from './cargar'
import { ListadoCliente } from './ListadoCliente'
import { RaizV2 } from './RaizV2'
import { piePublico } from './pie-publico'

/** Recorte por caracteres reales (mismo criterio que lib/catalog/useCatalogUrlState, que es de cliente). */
const clip = (v: string | null, n = 80): string => Array.from(v ?? '').slice(0, n).join('')

interface Props {
  slug:       string
  businessId: number
  vista:      boolean
  /** Parámetros de la URL (?categoria=, ?buscar= o ?q=, ?orden=, ?pagina=): mismos nombres que el listado anterior. */
  params:     { categoria?: string; buscar?: string; q?: string; pagina?: string; orden?: string }
}

/**
 * Catálogo estándar 360 (v2) — listado y búsqueda (/productos). Lo monta productos/page.tsx con el mismo interruptor que la
 * portada (settings.catalogo_v2) o la vista previa del dueño; page.tsx ya validó negocio y plan.
 */
export async function ListadoV2({ slug, businessId, vista, params }: Props) {
  const { fila, version, color } = await leerNegocioV2(businessId)
  const [datos, nav] = await Promise.all([cargarCatalogoV2(fila, slug, version, { masPedidos: false }), loadCatalogNav(slug)])
  const pagina = Number(params.pagina)

  return (
    <RaizV2 slug={slug} color={color} vista={vista}>
      <ListadoCliente
        negocio={datos.negocio}
        tasa={datos.tasa}
        secciones={datos.secciones}
        pie={piePublico(nav)}
        razonSocial={nav.razonSocial}
        sinonimos={withDefaultSynonyms(readSynonyms(fila.settings))}
        inicial={{
          categoria: clip(params.categoria ?? null) || null,
          buscar:    clip(params.buscar ?? params.q ?? null),
          pagina:    Number.isInteger(pagina) && pagina > 1 && pagina <= 200 ? pagina : 1,
          orden:     clip(params.orden ?? null, 20),
        }}
      />
    </RaizV2>
  )
}
