'use client'

import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { useStoredHref } from '@/components/catalog/CatalogLinks'
import type { HeroConfig } from '@/lib/landing-sections'
import { ImgWithFallback } from './ImgWithFallback'
import base from './catalogo.module.css'
import styles from './HeroGrilla.module.css'

interface HeroGrillaProps {
  config:     HeroConfig
  youtubeUrl: string | null
}

interface TarjetaProps {
  href?:     string
  className: string
  children:  ReactNode
}

// Con link, la tarjeta entera es el <a>; sin link no es clicable.
function Tarjeta({ href, className, children }: TarjetaProps) {
  if (!href) return <div className={className}>{children}</div>
  return <a href={href} className={`${className} ${styles.link}`}>{children}</a>
}

// Solo se ve como botón: el link es la tarjeta entera (nunca un segundo <a>).
function Boton({ texto }: { texto: string | undefined }) {
  return (
    <span className={styles.boton}>
      {texto || 'Ver más'}
      <ArrowRight className={styles.flecha} size={16} aria-hidden="true" />
    </span>
  )
}

export function HeroGrilla({ config, youtubeUrl }: HeroGrillaProps) {
  const stored = useStoredHref()
  const link = (v: string | undefined): string | undefined => (v ? stored(v) : undefined)
  const tiles = (config.tiles ?? []).filter(t => t.image_url)
  const hayTexto = !!(config.title || config.subtitle || config.cta_link)

  return (
    <section className={tiles.length ? styles.grilla : `${styles.grilla} ${styles.sola}`}>
      <Tarjeta href={link(config.cta_link)} className={`${styles.tarjeta} ${styles.grande}`}>
        {youtubeUrl ? (
          <iframe
            className={`${base.lsHeroMedia} ${styles.video}`}
            src={youtubeUrl}
            title={config.title || 'Video'}
            allow="autoplay; encrypted-media"
            referrerPolicy="strict-origin-when-cross-origin"
            tabIndex={-1}
          />
        ) : config.video_url ? (
          <video className={base.lsHeroMedia} src={config.video_url} autoPlay muted loop playsInline />
        ) : (
          <ImgWithFallback src={config.image_url} alt={config.title} className={base.lsHeroMedia} loading="eager" fetchPriority="high" fallback={null} />
        )}
        {hayTexto && (
          <div className={styles.pie}>
            {config.title && <h1 className={styles.titulo}>{config.title}</h1>}
            {config.subtitle && <p className={styles.subtitulo}>{config.subtitle}</p>}
            {config.cta_link && <Boton texto={config.cta_text} />}
          </div>
        )}
      </Tarjeta>

      {tiles.length > 0 && (
        <div className={styles.lado}>
          {tiles.map((t, i) => (
            <Tarjeta key={i} href={link(t.cta_link)} className={styles.tarjeta}>
              <ImgWithFallback src={t.image_url} alt={t.cta_link ? '' : (t.title ?? '')} className={base.lsHeroMedia} loading="lazy" fallback={null} />
              {(t.title || t.cta_link) && (
                <div className={styles.pie}>
                  {t.title && <h2 className={styles.tituloChico}>{t.title}</h2>}
                  {t.cta_link && <Boton texto={t.cta_text} />}
                </div>
              )}
            </Tarjeta>
          ))}
        </div>
      )}
    </section>
  )
}
