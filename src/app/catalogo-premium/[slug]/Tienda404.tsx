'use client'

import Link from 'next/link'
import { MessageCircle, Search, Store } from 'lucide-react'
import { useCatalogHref } from '@/components/catalog/CatalogLinks'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import type { Tienda404Datos } from '@/types/tienda-404'
import { CatalogHeader } from './CatalogHeader'
import { CatalogFooter } from './CatalogFooter'
import { ProductCard } from './ProductCard'
import cat from './catalogo.module.css'
import styles from './tienda404.module.css'

/** 404 con la marca de la tienda: encabezado y pie del catálogo, buscador, sugeridos, "Ir a la tienda" y WhatsApp. El 404 real lo da `notFound()`. */
export function Tienda404({ t }: { t: Tienda404Datos }) {
  const href = useCatalogHref(t.slug)
  return (
    <div data-theme="light" className={`${cat.root} ${cat.rootDetail}`} style={t.color ? ({ '--biz-color': t.color } as React.CSSProperties) : undefined} data-testid="tienda-404">
      <CatalogHeader slug={t.slug} businessName={t.nombre} businessLogo={t.logo} businessCity={t.ciudad} isScrolled={false} showIconCluster={false} showKitLink={t.mostrarKit} />
      <main className={styles.cuerpo}>
        <h1 className={styles.titulo}>Este producto ya no está disponible</h1>
        <p className={styles.texto}>Puede que se haya agotado, que haya cambiado de lugar o que el enlace sea viejo. Busca otro o mira lo que tenemos en {t.nombre}.</p>
        <form className={styles.buscador} role="search" method="get" action={href('/productos')}>
          <input className={styles.campo} type="search" name="buscar" maxLength={60} placeholder={`Buscar en ${t.nombre}`} aria-label="Buscar en la tienda" />
          <button type="submit" className={styles.secundario} aria-label="Buscar"><Search size={18} aria-hidden="true" /></button>
        </form>
        <div className={styles.acciones}>
          <Link href={href()} className={styles.primario} data-testid="tienda-404-ir"><Store size={18} aria-hidden="true" />Ir a la tienda</Link>
          {t.whatsapp && <a href={t.whatsapp} target="_blank" rel="noopener noreferrer" className={styles.secundario} data-testid="tienda-404-whatsapp"><MessageCircle size={18} aria-hidden="true" />Escríbenos por WhatsApp</a>}
        </div>
        {t.productos.length > 0 && (
          <section className={styles.sugeridos} aria-labelledby="t404-sug" data-testid="tienda-404-sugeridos">
            <h2 id="t404-sug" className={styles.subtitulo}>{t.misma_categoria ? 'Más de esta categoría' : 'Te puede interesar'}</h2>
            <AdaptiveGrid max={{ mobile: 2, tablet: 3, desktop: 3 }}>
              {t.productos.map((p, i) => (
                <ProductCard key={p.id} index={i} href={href(`/p/${p.id}`)} p={{ ...p, image: p.image, isFeatured: false }} accentColor={t.color} />
              ))}
            </AdaptiveGrid>
          </section>
        )}
      </main>
      <CatalogFooter
        slug={t.slug} displayTitle={t.nombre} logoPath={t.logo} catalogDesc={t.descripcion} rif={t.rif} address={t.direccion}
        location={t.ciudad ?? ''} waPhone={t.telefono?.replace(/\D/g, '') ?? ''} phone={t.telefono} catalogInstagram={t.instagram} catalogHours={t.horario}
      />
    </div>
  )
}
