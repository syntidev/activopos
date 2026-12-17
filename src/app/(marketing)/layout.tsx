import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { prisma } from '@/lib/prisma'
import MarketingNav from '@/components/marketing/MarketingNav'
import MarketingFooter from '@/components/marketing/MarketingFooter'
import styles from './marketing.module.css'

const fraunces = localFont({
  src: [
    { path: '../../fonts/fraunces-latin.woff2', weight: '300', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '700', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '800', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '900', style: 'normal' },
    { path: '../../fonts/fraunces-latin-italic.woff2', weight: '300', style: 'italic' },
    { path: '../../fonts/fraunces-latin-italic.woff2', weight: '400', style: 'italic' },
    { path: '../../fonts/fraunces-latin-italic.woff2', weight: '600', style: 'italic' },
    { path: '../../fonts/fraunces-latin-italic.woff2', weight: '700', style: 'italic' },
    { path: '../../fonts/fraunces-latin-italic.woff2', weight: '800', style: 'italic' },
    { path: '../../fonts/fraunces-latin-italic.woff2', weight: '900', style: 'italic' },
  ],
  variable: '--font-display',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-Fraunces-Fallback'],
})

const dmSans = localFont({
  src: [
    { path: '../../fonts/dm-sans-latin.woff2', weight: '300', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '500', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-sans',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-DM-Sans-Fallback'],
})

export const metadata: Metadata = {
  metadataBase: new URL('https://activopos.com'),
  title: {
    template: '%s | ActivoPOS',
    default: 'ActivoPOS — El POS para negocios que andan activos',
  },
  description:
    'Sistema de punto de venta e inventario diseñado para PYMES venezolanas. Control en tiempo real, precios en USD y Bs, catálogo público y más.',
  keywords: [
    'POS Venezuela', 'punto de venta', 'inventario PYME', 'sistema de ventas Venezuela',
    'control de caja', 'catálogo digital', 'POS restaurante Venezuela', 'modo mesero tableta',
  ],
  authors: [{ name: 'synti.dev' }],
  openGraph: {
    type: 'website',
    url: 'https://activopos.com/',
    locale: 'es_VE',
    siteName: 'ActivoPOS',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'ActivoPOS — El POS para negocios que andan activos' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ActivoPOS — El POS para negocios que andan activos',
    images: ['/og-image.png'],
  },
  robots: { index: true, follow: true },
}

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const segments = await prisma.segment.findMany({
    where:   { active: true },
    orderBy: { sort_order: 'asc' },
    select:  { slug: true, name: true, tag_line: true },
  })

  return (
    <div
      className={`${styles.root} ${fraunces.variable} ${dmSans.variable}`}
      data-theme="dark"
    >
      <MarketingNav segments={segments} />
      <main className={styles.main}>{children}</main>
      <MarketingFooter />
    </div>
  )
}
