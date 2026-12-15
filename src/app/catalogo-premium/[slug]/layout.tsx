import type { ReactNode } from 'react'
import type { Metadata, Viewport } from 'next'
import { identityMetadata, identityViewport } from '@/lib/web-identity'
import { Ga4 } from '@/components/catalog/CatalogSeo'
import { CatalogLinksProvider } from '@/components/catalog/CatalogLinks'
import { currentCustomDomain, isCleanFor } from '@/lib/catalog-links-server'
import { CartProvider } from './CartContext'
import { CatalogNavProvider } from './NavCatalogo'
import { loadCatalogNav } from '@/lib/catalog-nav'
import { CheckoutFinancingProvider } from '@/components/catalog/CheckoutFinancing'
import { loadCheckoutFinancing, loadCobroFlags } from '@/lib/catalog-checkout-financing'
import { CobroFlagsProvider } from '@/components/catalog/CobroFlags'
import PulsoTracker from '@/components/pulso/PulsoTracker'
import { fijarTienda } from '@/lib/tienda-404'
import { CookieNotice } from '@/components/catalog/CookieNotice'

interface LayoutProps {
  children: ReactNode
  params:   { slug: string }
}

// Identidad web del negocio (favicon/manifest/theme-color) para TODAS las rutas del catálogo; sin favicon propio: los de ActivoPOS.
export const generateMetadata = ({ params }: LayoutProps): Promise<Metadata> => identityMetadata(params.slug)
export const generateViewport = ({ params }: LayoutProps): Promise<Viewport> => identityViewport(params.slug)

// Compartido por page.tsx (home), productos/page.tsx y p/[id]/page.tsx —
// el CartProvider vive aquí para que el carrito no se resetee al navegar
// entre esas 3 rutas (cada una desmonta el componente de la anterior).
export default async function CatalogoSlugLayout({ children, params }: LayoutProps) {
  fijarTienda(params.slug)   // el not-found de la tienda no recibe params
  // Cashea en el checkout: solo si el negocio tiene financiamiento activo; los excluidos se cruzan con el carrito.
  const { financing, excludedIds } = await loadCheckoutFinancing(params.slug)
  const { casheaActive, pay, bsSoloTotal } = await loadCobroFlags(params.slug)
  const nav = await loadCatalogNav(params.slug)
  return (
    <CheckoutFinancingProvider financing={financing} excludedIds={excludedIds}>
      <CobroFlagsProvider casheaActive={casheaActive} pay={pay} bsSoloTotal={bsSoloTotal}>
        <CartProvider slug={params.slug}>
          <PulsoTracker slug={params.slug} />
          <Ga4 slug={params.slug} />
          <CatalogLinksProvider kind="premium" clean={isCleanFor('premium', params.slug)} domain={isCleanFor('premium', params.slug) ? currentCustomDomain() : null}>
            <CatalogNavProvider data={nav}>{children}</CatalogNavProvider>
            <CookieNotice slug={params.slug} />
          </CatalogLinksProvider>
        </CartProvider>
      </CobroFlagsProvider>
    </CheckoutFinancingProvider>
  )
}
