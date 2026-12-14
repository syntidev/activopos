import { CatalogLinksProvider } from '@/components/catalog/CatalogLinks'
import { currentCustomDomain, isCleanFor } from '@/lib/catalog-links-server'
import { loadCatalogNav } from '@/lib/catalog-nav'
import type { Tienda404Datos } from '@/types/tienda-404'
import { CartProvider } from './CartContext'
import { CatalogNavProvider } from './NavCatalogo'
import { Tienda404 } from './Tienda404'

/**
 * Servidor: dentro de /catalogo-premium/<slug> los proveedores ya los puso el layout (`conProveedores` = false);
 * fuera de él (404 del dominio propio, que cae en el not-found raíz) se ponen aquí.
 */
export async function TiendaNoEncontrada({ t, conProveedores }: { t: Tienda404Datos; conProveedores: boolean }) {
  if (!conProveedores) return <Tienda404 t={t} />
  const nav = await loadCatalogNav(t.slug)
  const limpio = isCleanFor('premium', t.slug)
  return (
    <CartProvider slug={t.slug}>
      <CatalogLinksProvider kind="premium" clean={limpio} domain={limpio ? currentCustomDomain() : null}>
        <CatalogNavProvider data={nav}><Tienda404 t={t} /></CatalogNavProvider>
      </CatalogLinksProvider>
    </CartProvider>
  )
}
