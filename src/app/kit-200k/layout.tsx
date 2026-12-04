import type { ReactNode } from 'react'
import { CatalogLinksProvider } from '@/components/catalog/CatalogLinks'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import localFont from 'next/font/local'

// Fraunces ya se carga globalmente en app/layout.tsx (--font-fraunces, 700/800) —
// esta página solo necesita sumar DM Sans (cuerpo, per mockup aprobado), sin
// pisar --font-sans (Inter) que usa el resto del sistema.
const dmSans = localFont({
  src: [
    { path: '../../fonts/dm-sans-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '500', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-dm-sans',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-DM-Sans-Fallback'],
})

export default function Kit200KLayout({ children }: { children: ReactNode }) {
  // En el dominio propio premium, los enlaces del catálogo salen limpios (/, /tienda…); el kit es de OnBike (slug fijo).
  const clean = currentCustomDomain()?.kind === 'premium'
  return <div className={dmSans.variable}><CatalogLinksProvider kind="premium" clean={clean}>{children}</CatalogLinksProvider></div>
}
