'use client'

import { useCatalogHref, useStoredHref } from '@/components/catalog/CatalogLinks'
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { ChevronLeft, ChevronRight, PackageSearch } from 'lucide-react'
import type {
  RenderableLandingSection, HeroConfig, EventSliderConfig, CommunityConfig, StoryConfig,
  CollectionGridRenderConfig,
} from '@/lib/landing-sections'
import { ImgWithFallback } from './ImgWithFallback'
import { SlideImage, useMobileViewport } from '@/components/catalog/SlideImage'
import { isVisibleOn, mediaOf } from '@/lib/slide-media'
import { AnnouncementPopup } from './AnnouncementPopup'
import { HeroGrilla } from './HeroGrilla'
import { ProductCard } from './ProductCard'
import { AdaptiveGrid } from '@/components/ui/AdaptiveGrid'
import styles from './catalogo.module.css'

interface Props {
  sections:   RenderableLandingSection[]
  slug:       string
  businessId: number
}

const SLIDER_INTERVAL_MS = 6000

// Placeholder de imagen faltante: primera letra real del texto, no el primer
// carácter -- textos de marketing arrancan seguido con dígitos o comillas
// ("15 años...", "\"Organización..."), y charAt(0) mostraba eso suelto.
function initialLetter(text: string | null | undefined, fallback: string): string {
  return (text?.match(/[A-Za-zÀ-ÿ]/)?.[0] ?? fallback).toUpperCase()
}

export function LandingSections({ sections, slug, businessId }: Props) {
  if (sections.length === 0) return null
  return (
    <>
      {sections.map(s => {
        switch (s.type) {
          case 'hero':               return s.config.layout === 'grilla'
            ? <HeroGrilla key={s.id} config={s.config} youtubeUrl={s.config.video_url ? youtubeEmbedUrl(s.config.video_url) : null} />
            : <HeroSection key={s.id} config={s.config} />
          case 'event_slider':       return <EventSlider          key={s.id} config={s.config} />
          case 'community':          return <CommunitySection     key={s.id} config={s.config} />
          case 'story':              return <StorySection         key={s.id} config={s.config} />
          case 'collection_grid':    return <CollectionGridSection key={s.id} config={s.config} slug={slug} />
          case 'product_list':        return <ProductListSection   key={s.id} config={s.config} slug={slug} />
          case 'category_list':       return <CategoryListSection  key={s.id} config={s.config} slug={slug} />
          // No es una <section> del flujo -- overlay position:fixed propio,
          // por eso vive fuera del <> sin afectar el layout de las demás.
          case 'announcement_popup': return <AnnouncementPopup key={s.id} config={s.config} businessId={businessId} sectionId={s.id} />
          default:                    return null
        }
      })}
    </>
  )
}

/* ── HERO ────────────────────────────────────────────────────────────── */

// video_url acepta DOS formatos (ver TabLanding.tsx): archivo directo (.mp4/.webm,
// va a <video src>) o link de YouTube (youtu.be/ID o youtube.com/watch?v=ID, va a
// <iframe> con la URL de embed). null si no matchea ninguno de los 2 patrones de
// YouTube -- ese caso cae al <video> nativo (archivo directo).
// ponytail: solo esos 2 patrones (los que pide el campo), no Shorts/live/embed ya
// hecho -- agregar si algún día alguien pega uno de esos y no funciona.
function youtubeEmbedUrl(url: string): string | null {
  const id = url.match(/(?:youtu\.be\/|youtube\.com\/watch\?v=)([\w-]{11})/)?.[1]
  if (!id) return null
  // autoplay+mute+loop silencioso sin controles -- mismo comportamiento que el
  // <video autoPlay muted loop playsInline> que reemplaza (pedido explícito:
  // loop continuo, sin sonido, sin que se detenga).
  return `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&modestbranding=1&playsinline=1`
}

function HeroSection({ config }: { config: HeroConfig }) {
  const youtubeUrl = config.video_url ? youtubeEmbedUrl(config.video_url) : null
  const stored = useStoredHref()
  // Sin texto ni botón: solo la imagen (sin bloque vacío ni degradado sobre nada).
  const hayBoton = !!config.cta_text && !!config.cta_link
  const hayTexto = !!config.title || !!config.subtitle || hayBoton
  return (
    <section className={styles.lsHero}>
      {youtubeUrl ? (
        <iframe
          className={styles.lsHeroMedia}
          src={youtubeUrl}
          title={config.title || 'Video'}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : config.video_url ? (
        <video className={styles.lsHeroMedia} src={config.video_url} autoPlay muted loop playsInline />
      ) : (
        <ImgWithFallback
          src={config.image_url}
          className={styles.lsHeroMedia}
          fallback={
            <div className={styles.lsHeroMediaPlaceholder} aria-hidden="true">
              <span>{initialLetter(config.title, 'H')}</span>
            </div>
          }
        />
      )}
      {hayTexto && <div className={styles.lsHeroScrim} aria-hidden="true" />}
      {hayTexto && (
        <div className={styles.lsHeroContent}>
          {config.title && <h1 className={styles.lsHeroTitle}>{config.title}</h1>}
          {config.subtitle && <p className={styles.lsHeroSubtitle}>{config.subtitle}</p>}
          {hayBoton && <a href={stored(config.cta_link)} className={styles.lsHeroCta}>{config.cta_text}</a>}
        </div>
      )}
    </section>
  )
}

/* ── EVENT SLIDER — carrusel real, autoplay 6s, pausa en hover ────────── */

function EventSlider({ config }: { config: EventSliderConfig }) {
  const [idx, setIdx]       = useState(0)
  const [paused, setPaused] = useState(false)
  const stored               = useStoredHref()
  const mobile               = useMobileViewport()
  // "Mostrar en": solo los slides visibles en este viewport (los puntos del carrusel cuentan solo esos).
  const slides               = config.slides.filter(s => isVisibleOn(s.show_on ?? 'all', mobile))
  const total                = slides.length
  const reducedMotion        = useReducedMotion()
  const fadeDuration          = reducedMotion ? 0 : 0.7

  useEffect(() => {
    if (paused || total <= 1) return
    const t = setInterval(() => setIdx(i => (i + 1) % total), SLIDER_INTERVAL_MS)
    return () => clearInterval(t)
  }, [paused, total])

  if (total === 0) return null
  const slide = slides[idx % total]
  const first = idx % total === 0

  return (
    <section
      className={styles.lsSlider}
      data-movil={slides.some(s => s.mobile_path) ? 'true' : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-roledescription="carrusel"
    >
      {/* mode="sync" -> entrada y salida corren a la vez (crossfade real, no
          secuencial). Imagen y contenido viven en la misma capa: se
          desvanecen juntos con un solo transition. */}
      <AnimatePresence mode="sync">
        <motion.div
          key={idx}
          className={styles.lsSlideLayer}
          data-show={slide.show_on ?? 'all'}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: fadeDuration, ease: 'easeInOut' }}
        >
          <SlideImage
            media={mediaOf(slide.image_url, slide)}
            priority={first}
            className={styles.lsSliderImg}
            fallback={
              <div className={styles.lsSliderImgPlaceholder} aria-hidden="true">
                <span>{initialLetter(slide.title, 'E')}</span>
              </div>
            }
          />
          <div
            className={`${styles.lsSliderScrim} ${slide.text_theme === 'dark' ? styles.lsSliderScrimLight : ''}`}
            aria-hidden="true"
          />
          <div
            className={[
              styles.lsSliderContent,
              idx % 2 === 1 ? styles.lsSliderContentRight : '',
              slide.text_theme === 'dark' ? styles.lsSliderContentDark : '',
            ].filter(Boolean).join(' ')}
          >
            <h2 className={styles.lsSliderTitle}>{slide.title}</h2>
            <p className={styles.lsSliderSubtitle}>{slide.subtitle}</p>
            <a
              href={stored(slide.cta_link)}
              className={`${styles.lsSliderCta} ${slide.text_theme === 'dark' ? styles.lsSliderCtaDark : ''}`}
            >
              {slide.cta_text}
            </a>
          </div>
        </motion.div>
      </AnimatePresence>

      {total > 1 && (
        <>
          <button
            type="button"
            className={`${styles.lsSliderArrow} ${styles.lsSliderArrowPrev}`}
            onClick={() => setIdx(i => (i - 1 + total) % total)}
            aria-label="Slide anterior"
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`${styles.lsSliderArrow} ${styles.lsSliderArrowNext}`}
            onClick={() => setIdx(i => (i + 1) % total)}
            aria-label="Slide siguiente"
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <div className={styles.lsSliderDots} aria-hidden="true">
            {slides.map((_, i) => (
              <span key={i} className={`${styles.lsSliderDot} ${i === idx ? styles.lsSliderDotActive : ''}`} />
            ))}
          </div>
        </>
      )}
    </section>
  )
}

/* ── COMMUNITY ───────────────────────────────────────────────────────── */

function CommunitySection({ config }: { config: CommunityConfig }) {
  return (
    <section className={styles.lsCommunity}>
      {config.heading && <h2 className={styles.lsCommunityHeading}>{config.heading}</h2>}
      {config.subheading && <p className={styles.lsCommunitySubheading}>{config.subheading}</p>}
      <AdaptiveGrid>
        {config.items.map((item, i) => (
          <div key={i} className={styles.lsCommunityItem}>
            <ImgWithFallback
              src={item.image_url}
              className={styles.lsCommunityImg}
              loading="lazy"
              fallback={
                <div className={styles.lsCommunityImgPlaceholder} aria-hidden="true">
                  <span>{initialLetter(item.product_tag, 'C')}</span>
                </div>
              }
            />
            <span className={styles.lsCommunityTag}>{item.product_tag}</span>
          </div>
        ))}
      </AdaptiveGrid>
    </section>
  )
}

/* ── COLLECTION GRID — carrusel horizontal, productos de la colección ──── */

function CollectionGridSection({ config, slug }: { config: CollectionGridRenderConfig; slug: string }) {
  const href = useCatalogHref(slug)
  if (config.products.length === 0) {
    return (
      <section className={styles.lsCollection}>
        <h2 className={styles.lsCollectionHeading}>{config.collection_name}</h2>
        <div className={styles.lsCollectionEmpty}>
          <PackageSearch size={28} strokeWidth={1.5} aria-hidden="true" />
          <p>Muy pronto los productos de esta colección.</p>
        </div>
      </section>
    )
  }

  return (
    <section className={styles.lsCollection}>
      <h2 className={styles.lsCollectionHeading}>{config.collection_name}</h2>
      <AdaptiveGrid>
        {config.products.map(p => (
          <ProductCard key={p.id} p={{ ...p, categoryName: null }} href={href(`/p/${p.id}`)} />
        ))}
      </AdaptiveGrid>
    </section>
  )
}

/* ── PRODUCT LIST — mismo carrusel que la colección, con precio USD + Bs ── */

type ProductListRender = Extract<RenderableLandingSection, { type: 'product_list' }>['config']
type CategoryListRender = Extract<RenderableLandingSection, { type: 'category_list' }>['config']

function ProductListSection({ config, slug }: { config: ProductListRender; slug: string }) {
  const href = useCatalogHref(slug)
  return (
    <section className={styles.lsCollection}>
      {config.titulo && <h2 className={styles.lsCollectionHeading}>{config.titulo}</h2>}
      {config.subtitulo && <p className={styles.lsCommunitySubheading}>{config.subtitulo}</p>}
      <AdaptiveGrid>
        {config.products.map(p => (
          <ProductCard key={p.id} p={{ ...p, categoryName: null }} href={href(`/p/${p.id}`)} />
        ))}
      </AdaptiveGrid>
    </section>
  )
}

/* ── CATEGORY LIST — mismas tarjetas foto+nombre que "Comprá por marca" ── */

function CategoryListSection({ config, slug }: { config: CategoryListRender; slug: string }) {
  const href = useCatalogHref(slug)
  return (
    <section className={styles.lsCollection}>
      {config.titulo && <h2 className={styles.lsCollectionHeading}>{config.titulo}</h2>}
      {config.subtitulo && <p className={styles.lsCommunitySubheading}>{config.subtitulo}</p>}
      <AdaptiveGrid max={{ mobile: 3, tablet: 4, desktop: 6 }} centerItems>
        {config.categories.map(c => (
          <a
            key={c.name}
            href={href(`/productos?categoria=${encodeURIComponent(c.name)}`)}
            className={styles.brandCard}
          >
            <span className={styles.brandCardMedia}>
              {c.image
                ? <img src={c.image} alt="" className={styles.brandCardImg} loading="lazy" />
                : <span className={styles.brandCardInitial}>{initialLetter(c.name, 'C')}</span>}
            </span>
            <span className={styles.brandCardName}>{c.name}</span>
          </a>
        ))}
      </AdaptiveGrid>
    </section>
  )
}

/* ── STORY ───────────────────────────────────────────────────────────── */

function StorySection({ config }: { config: StoryConfig }) {
  return (
    <section className={styles.lsStory}>
      <div className={styles.lsStoryText}>
        {config.eyebrow && <span className={styles.lsStoryEyebrow}>{config.eyebrow}</span>}
        {config.title && <h2 className={styles.lsStoryTitle}>{config.title}</h2>}
        <p className={styles.lsStoryBody}>{config.body}</p>
      </div>
      <div className={styles.lsStoryMedia}>
        <ImgWithFallback
          src={config.image_url}
          className={styles.lsStoryImg}
          loading="lazy"
          fallback={
            <div className={styles.lsStoryImgPlaceholder} aria-hidden="true">
              <span>{initialLetter(config.title, 'S')}</span>
            </div>
          }
        />
      </div>
    </section>
  )
}
