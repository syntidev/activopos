import type { CSSProperties } from 'react'
import localFont from 'next/font/local'
import { prisma } from '@/lib/prisma'
import { StoreSchema } from '@/components/catalog/CatalogSeo'
import { loadCatalogNav } from '@/lib/catalog-nav'
import { navPara } from '@/lib/catalog/nav'
import { readSynonyms, withDefaultSynonyms } from '@/lib/search-synonyms'
import { cargarCatalogoV2 } from './cargar'
import { CatalogoV2 } from './CatalogoV2'
import styles from './catalogoV2.module.css'

/** Inter autoalojada (OFL-inter.txt): una sola familia, liviana, para todo el catálogo 360. */
const inter = localFont({
  src: [
    { path: '../../../../fonts/inter-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../../../fonts/inter-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../../../fonts/inter-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-gen-inter',
  display: 'swap',
})

/**
 * Catálogo estándar 360 (v2) — portada. La monta page.tsx cuando settings.catalogo_v2 está encendido (o el dueño pide la
 * vista previa con ?vista=v2). Mismas reglas de acceso que la portada actual: page.tsx ya validó negocio y plan.
 */
export async function PaginaV2({ slug, businessId }: { slug: string; businessId: number }) {
  const b = await prisma.business.findUniqueOrThrow({
    where:  { id: businessId },
    select: {
      id: true, name: true, catalog_title: true, logo_path: true, phone: true, city: true, state: true, catalog_desc: true,
      catalog_desc_enabled: true, catalog_hours: true, catalog_instagram: true, catalog_cover_path: true, settings: true,
      theme_color: true, updated_at: true,
    },
  })
  const [datos, nav] = await Promise.all([
    cargarCatalogoV2({ ...b, catalog_desc: b.catalog_desc_enabled ? b.catalog_desc : null }, slug, b.updated_at.getTime()),
    loadCatalogNav(slug),
  ])
  // Pie: SOLO de lib/catalog/nav.ts (fuente única). Las acciones buscar/info abren su panel en esta misma página.
  const pie = navPara('pie', nav).map(l => ({ id: l.id, etiqueta: l.etiqueta, ruta: l.ruta, accion: l.accion ?? null }))

  return (
    <div
      data-theme="light"
      className={`${inter.variable} ${styles.raiz}`}
      style={b.theme_color ? ({ '--biz-color': b.theme_color } as CSSProperties) : undefined}
    >
      <StoreSchema slug={slug} />
      <CatalogoV2
        datos={datos}
        pie={pie}
        razonSocial={nav.razonSocial}
        sinonimos={withDefaultSynonyms(readSynonyms(b.settings))}
      />
    </div>
  )
}
