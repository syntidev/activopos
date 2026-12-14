import type { Metadata } from 'next'
import Link from 'next/link'
import type { CSSProperties } from 'react'
import GlobalNotFound from '@/app/not-found'
import { prisma } from '@/lib/prisma'
import { isCatalogLive } from '@/lib/catalog'
import { tiendaDeLaPeticion } from '@/lib/tienda-404'
import styles from './not-found.module.css'

export const metadata: Metadata = { title: 'Producto no disponible', robots: 'noindex, follow' }

/** 404 con la marca del negocio para lo que falle dentro de /catalogo/<slug>. Sin catálogo vivo, la de ActivoPOS. */
export default async function CatalogoNotFound() {
  // not-found no recibe params: el slug lo fija el layout del catálogo.
  const slug = tiendaDeLaPeticion()
  const business = slug
    ? await prisma.business.findFirst({
        where:  { catalog_slug: slug, catalog_active: true, active: true },
        select: {
          name: true, catalog_title: true, logo_path: true, theme_color: true,
          catalog_plan: true, subscription_active: true, subscription_expires_at: true,
        },
      })
    : null
  if (!business || !isCatalogLive(business)) return <GlobalNotFound />

  const name = business.catalog_title ?? business.name
  const logo = business.logo_path?.startsWith('/uploads/') ? business.logo_path : null

  return (
    <main className={styles.root} data-theme="light" style={{ '--biz-color': business.theme_color } as CSSProperties}>
      {logo
        ? <img src={logo} alt="" className={styles.logo} />
        : <span className={styles.initial} aria-hidden="true">{name.charAt(0).toUpperCase()}</span>}
      <p className={styles.business}>{name}</p>
      <h1 className={styles.title}>Este producto ya no está disponible</h1>
      <Link href={`/catalogo/${slug}`} className={styles.back}>Volver al catálogo</Link>
    </main>
  )
}
