'use client'

import { useCatalogHref } from '@/components/catalog/CatalogLinks'
import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Home, Store, Search, ShoppingBag, Info } from 'lucide-react'
import { useCart } from './CartContext'
import styles from './catalogo.module.css'
import { irEnElListado } from '@/lib/catalog/useCatalogUrlState'
import { navPara, type NavLink } from '@/lib/catalog/nav'
import { useNavNegocio } from './NavCatalogo'

interface Props {
  slug:           string
  onSearchClick:  () => void
  onAccountClick: () => void
  /** Modo vitrina de marca: Inicio lleva a la vitrina y no hay "Tienda". */
  vitrinaHref?:   string
}

interface TabItem {
  key:     string
  label:   string
  Icon:    typeof Home
  active:  boolean
  onClick: () => void
  badge?:  number
}

// Fijo abajo, solo mobile (oculto vía CSS desde 1024px — ver .mobileTabBar).
// Inicio/Tienda navegan de verdad; Buscar/Cuenta reusan los overlays que ya
// existen en el header (setSearchExpanded/setInfoOpen, pasados por el padre)
// en vez de duplicar esa UI. Carrito reusa useCart() — mismo estado que
// CartHeaderButton, para que el badge nunca se desincronice entre los dos.
export function MobileTabBar({ slug, onSearchClick, onAccountClick, vitrinaHref }: Props) {
  const pathname = usePathname()
  const href     = useCatalogHref(slug)
  const router   = useRouter()
  const barRef   = useRef<HTMLElement>(null)

  // Reserva medida (como CartaFicha): alto real que la barra ocupa desde el borde inferior (alto + separación + safe-area).
  // .root la usa como padding-bottom (+16px) para que ni el último contenido ni los botones de compra queden debajo de la barra.
  useEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const root = bar.closest<HTMLElement>('[data-theme]')
    const medir = (): void => {
      const oculta = getComputedStyle(bar).display === 'none'
      root?.style.setProperty('--tab-reserva', `${oculta ? 0 : Math.ceil(window.innerHeight - bar.getBoundingClientRect().top)}px`)
    }
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(bar)
    window.addEventListener('resize', medir)
    return () => { ro.disconnect(); window.removeEventListener('resize', medir); root?.style.removeProperty('--tab-reserva') }
  }, [])
  const { totalItems, cartOpen, setCartOpen } = useCart()

  const homeHref   = vitrinaHref ?? href()
  const isHome     = pathname === homeHref
  const negocio    = useNavNegocio()

  // En la misma ruta limpia filtros y búsqueda y sube al tope; si no, navega.
  const ir = (destino: string): void => { if (!irEnElListado(destino, document.querySelector('header'))) router.push(destino) }

  // Las entradas salen de lib/catalog/nav.ts; el carrito es una acción de la página (no una ruta) y va antes de Info.
  const ICONOS: Record<string, typeof Home> = { inicio: Home, tienda: Store, buscar: Search, info: Info }
  const pestana = (l: NavLink): TabItem => {
    const destino = l.id === 'inicio' ? homeHref : href(l.ruta)
    return {
      key: l.id, label: l.etiquetaBarra ?? l.etiqueta, Icon: ICONOS[l.id] ?? Home,
      active:  l.id === 'inicio' ? isHome : l.id === 'tienda' ? pathname.startsWith(destino) : false,
      onClick: l.accion === 'buscar' ? onSearchClick : l.accion === 'info' ? onAccountClick : () => ir(destino),
    }
  }
  const carrito: TabItem = { key: 'carrito', label: 'Carrito', Icon: ShoppingBag, active: cartOpen, onClick: () => setCartOpen(true), badge: totalItems }
  const enlaces = navPara('barra', negocio).filter(l => !(vitrinaHref && l.id === 'tienda')).map(pestana)
  const items = [...enlaces.filter(i => i.key !== 'info'), carrito, ...enlaces.filter(i => i.key === 'info')]

  return (
    <nav ref={barRef} className={styles.mobileTabBar} aria-label="Navegación móvil">
      {items.map(({ key, label, Icon, active, onClick, badge }) => (
        <button
          key={key}
          type="button"
          data-testid={key === 'buscar' ? 'catalog-search-fab' : undefined}
          className={`${styles.mobileTabItem} ${active ? styles.mobileTabItemActive : ''}`}
          onClick={onClick}
          aria-current={active ? 'page' : undefined}
        >
          <span className={styles.mobileTabIconWrap}>
            <Icon
              size={22}
              aria-hidden="true"
              fill={active ? 'currentColor' : 'none'}
              strokeWidth={active ? 1.75 : 2}
            />
            {!!badge && badge > 0 && (
              <span className={styles.mobileTabBadge} aria-hidden="true">
                {badge > 9 ? '9+' : badge}
              </span>
            )}
          </span>
          <span className={styles.mobileTabLabel}>{label}</span>
        </button>
      ))}
    </nav>
  )
}
