import type { ReactNode } from 'react'
import type { Metadata, Viewport } from 'next'
import { identityMetadata, identityViewport } from '@/lib/web-identity'
import { Ga4 } from '@/components/catalog/CatalogSeo'
import { CatalogLinksProvider } from '@/components/catalog/CatalogLinks'
import { currentCustomDomain, isCleanFor } from '@/lib/catalog-links-server'
import localFont from 'next/font/local'
import { CartProvider } from '@/app/catalogo-premium/[slug]/CartContext'
import { ConfirmProvider } from '@/context/ConfirmContext'
import { getCartaBusiness } from '@/lib/carta/load'
import { readCartaSettings } from '@/lib/carta/settings'
import { CobroFlagsProvider } from '@/components/catalog/CobroFlags'
import { loadCobroFlags } from '@/lib/catalog-checkout-financing'
import { cx, esLeyD } from './util'
import styles from './carta.module.css'

// Pares de fuentes de los presets (tokens --carta-font-*): Brasa = Fraunces + Instrument Sans; Noche = Cormorant Garamond + Instrument Sans.
const fraunces = localFont({
  src: [
    { path: '../../../fonts/fraunces-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../../fonts/fraunces-latin.woff2', weight: '700', style: 'normal' },
    { path: '../../../fonts/fraunces-latin.woff2', weight: '800', style: 'normal' },
    { path: '../../../fonts/fraunces-latin-italic.woff2', weight: '400', style: 'italic' },
  ],
  variable: '--font-carta-fraunces',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
  fallback: ['GF-Fraunces-Fallback'],
})
const cormorant = localFont({
  src: [
    { path: '../../../fonts/cormorant-garamond-latin.woff2', weight: '500', style: 'normal' },
    { path: '../../../fonts/cormorant-garamond-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../../fonts/cormorant-garamond-latin.woff2', weight: '700', style: 'normal' },
    { path: '../../../fonts/cormorant-garamond-latin-italic.woff2', weight: '500', style: 'italic' },
    { path: '../../../fonts/cormorant-garamond-latin-italic.woff2', weight: '600', style: 'italic' },
    { path: '../../../fonts/cormorant-garamond-latin-italic.woff2', weight: '700', style: 'italic' },
  ],
  variable: '--font-carta-cormorant',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
  fallback: ['GF-Cormorant-Garamond-Fallback'],
})
const sans = localFont({
  src: [
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '500', style: 'normal' },
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-carta-sans',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
  fallback: ['GF-Instrument-Sans-Fallback'],
})

// Ley D: Barlow Condensed (títulos, nombres, precios, pestañas) + Barlow (cuerpo). Subset latino, autoalojadas (OFL-barlow.txt).
const barlowCond = localFont({
  src: [
    { path: '../../../fonts/barlow-condensed-latin-700.woff2', weight: '700', style: 'normal' },
    { path: '../../../fonts/barlow-condensed-latin-800.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-carta-barlow-cond',
  display: 'swap',
})
const barlow = localFont({
  src: [
    { path: '../../../fonts/barlow-latin-400.woff2', weight: '400', style: 'normal' },
    { path: '../../../fonts/barlow-latin-500.woff2', weight: '500', style: 'normal' },
  ],
  variable: '--font-carta-barlow',
  display: 'swap',
})

interface CartaLayoutProps {
  children: ReactNode
  params:   { slug: string }
}

// Identidad web del negocio (favicon/manifest/theme-color); sin favicon propio quedan los de ActivoPOS.
export const generateMetadata = ({ params }: CartaLayoutProps): Promise<Metadata> => identityMetadata(params.slug)
export const generateViewport = ({ params }: CartaLayoutProps): Promise<Viewport> => identityViewport(params.slug)

/** El carrito vive aquí para sobrevivir a la navegación carta ↔ ficha (mismo CartProvider que el catálogo premium). */
export default async function CartaLayout({ children, params }: CartaLayoutProps) {
  const business = await getCartaBusiness(params.slug)
  const settings = readCartaSettings(business?.settings)
  const { casheaActive, pay, bsSoloTotal } = await loadCobroFlags(params.slug)
  return (
    <div
      className={cx(styles.root, fraunces.variable, cormorant.variable, sans.variable, barlowCond.variable, barlow.variable)}
      data-testid="carta-root"
      data-carta-preset={settings.preset}
      data-carta-accent={settings.accent ?? undefined}
      data-carta-style={settings.style}
      data-carta-ley={esLeyD(settings) ? 'd' : undefined}
    >
      <ConfirmProvider>
        <Ga4 slug={params.slug} />
        <CobroFlagsProvider casheaActive={casheaActive} pay={pay} bsSoloTotal={bsSoloTotal}><CartProvider slug={params.slug}><CatalogLinksProvider kind="carta" clean={isCleanFor('carta', params.slug)} domain={isCleanFor('carta', params.slug) ? currentCustomDomain() : null}>{children}</CatalogLinksProvider></CartProvider></CobroFlagsProvider>
      </ConfirmProvider>
    </div>
  )
}
