import type { ReactNode } from 'react'
import { CatalogLinksProvider } from '@/components/catalog/CatalogLinks'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { dmSans } from './dm-sans'
import { fuentesV200 } from '@/app/evento/[slug]/fuentes'

export default function Kit200KLayout({ children }: { children: ReactNode }) {
  // En el dominio propio premium, los enlaces del catálogo salen limpios (/, /tienda…); el kit es de OnBike (slug fijo).
  const clean = currentCustomDomain()?.kind === 'premium'
  return <div className={`${dmSans.variable} ${fuentesV200}`}><CatalogLinksProvider kind="premium" clean={clean}>{children}</CatalogLinksProvider></div>
}
