import type { ReactNode } from 'react'
import { CatalogLinksProvider } from '@/components/catalog/CatalogLinks'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { PANEL_ORIGIN, getStoreDomains } from '@/lib/custom-domains'
import { dmSans } from '@/app/kit-200k/dm-sans'
import { fuentesV200 } from '../fuentes'

// El encabezado y el pie de la reserva enlazan a la tienda. En el subdominio del evento esas rutas son 404,
// así que salen absolutas al dominio de la tienda (o a activopos.com si el negocio no tiene uno).
// fuentesV200: la reserva usa las tipografías del sistema 200K (Rubik Doodle, Caveat, Inter).
export default function EventoKitLayout({ children, params }: { children: ReactNode; params: { slug: string } }) {
  const enSubdominio = currentCustomDomain()?.kind === 'evento'
  const tienda = getStoreDomains().find(d => d.kind === 'premium' && d.slug === params.slug)
  return (
    <div className={`${dmSans.variable} ${fuentesV200}`}>
      <CatalogLinksProvider
        kind="premium"
        clean={enSubdominio && !!tienda}
        storeOrigin={enSubdominio ? (tienda ? `https://${tienda.host}` : PANEL_ORIGIN) : undefined}
      >
        {children}
      </CatalogLinksProvider>
    </div>
  )
}
