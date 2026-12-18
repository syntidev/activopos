'use client'

import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Bike, ChevronDown, Home, Shirt, Store, Tag, type LucideIcon } from 'lucide-react'
import { useCatalogHref, useKitHref } from '@/components/catalog/CatalogLinks'
import type { CatalogNavData } from '@/lib/catalog-nav'
import { NAV_NEGOCIO_BASE, navPara, type NavNegocio } from '@/lib/catalog/nav'
import styles from './NavCatalogo.module.css'

/** Ícono de cada entrada del menú por su id de lib/catalog/nav.ts (la barra del teléfono tiene los suyos en MobileTabBar). */
const ICONOS: Record<string, LucideIcon> = { inicio: Home, tienda: Store, deportes: Bike, marcas: Tag, '200k': Shirt }

// Sin provider (p. ej. /kit-200k) no hay desplegable de deportes.
const NavContext = createContext<CatalogNavData>({ ...NAV_NEGOCIO_BASE, razonSocial: null, eventoNombre: null })

/** Datos de navegación del negocio (los carga el layout); el pie y la barra los leen igual que el menú. */
export const useNavNegocio = (): CatalogNavData => useContext(NavContext)

export function CatalogNavProvider({ data, children }: { data: CatalogNavData; children: ReactNode }): JSX.Element {
  return <NavContext.Provider value={data}>{children}</NavContext.Provider>
}

interface Props {
  slug:        string
  showKitLink: boolean
  /** `header` = barra de escritorio; `menu` = las mismas entradas dentro del ☰ del teléfono. */
  variante:    'header' | 'menu'
  onElegir?:   () => void
}

/** Las entradas del menú, TODAS leídas de lib/catalog/nav.ts (Inicio, Tienda, Deportes, Marcas, 200K…). */
export function EntradasNav({ slug, showKitLink, variante, onElegir }: Props) {
  const negocio = useContext(NavContext)
  const href = useCatalogHref(slug)
  const kitHref = useKitHref()
  const pathname = usePathname()
  const enMenu = variante === 'menu'
  const item = enMenu ? { role: 'menuitem' as const, className: styles.menuItem, onClick: onElegir } : { className: styles.link, onClick: onElegir }
  const aqui = (destino: string): 'page' | undefined =>
    pathname.replace(/\/$/, '') === destino.split(/[?#]/)[0].replace(/\/$/, '') ? 'page' : undefined
  const datos: NavNegocio = { ...negocio, kitMenu: showKitLink }

  return (
    <>
      {navPara('menu', datos).map(l => {
        const hijos = l.hijos?.(datos) ?? []
        if (hijos.length > 0) {
          return enMenu ? (
            <div key={l.id} role="group" aria-label={l.etiqueta}>
              <p className={styles.menuGrupo}>{l.etiqueta}</p>
              {hijos.map(h => <Link key={h.ruta} href={href(h.ruta)} {...item} className={`${styles.menuItem} ${styles.menuSub}`}>{h.etiqueta}</Link>)}
            </div>
          ) : <Desplegable key={l.id} etiqueta={l.etiqueta} Icono={ICONOS[l.id]} hijos={hijos.map(h => ({ etiqueta: h.etiqueta, href: href(h.ruta) }))} />
        }
        const destino = l.accion === 'kit' ? kitHref : href(l.ruta)
        const Icono = ICONOS[l.id]
        const texto = l.etiquetaDe?.(datos) ?? l.etiqueta
        if (l.accion === 'kit') {
          // El kit es la "función" del menú: píldora vinotinto con el color del telón y un brillo que la cruza cada tanto.
          return (
            <Link key={l.id} href={destino} {...item} className={`${item.className} ${enMenu ? styles.kitMenu : styles.kitLink}`} aria-current={aqui(destino)} data-testid="nav-kit">
              <span className={enMenu ? styles.kitFila : styles.kitPildora}>
                <Shirt size={16} aria-hidden="true" className={styles.kitIcono} />
                {texto}
              </span>
            </Link>
          )
        }
        return (
          <Link key={l.id} href={destino} {...item} aria-current={aqui(destino)}>
            {Icono && <Icono size={16} aria-hidden="true" className={styles.icono} />}
            {texto}
          </Link>
        )
      })}
    </>
  )
}

function Desplegable({ etiqueta, Icono, hijos }: { etiqueta: string; Icono?: LucideIcon; hijos: Array<{ etiqueta: string; href: string }> }) {
  const [abierto, setAbierto] = useState(false)
  const caja = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!abierto) return
    const fuera = (e: Event): void => { if (!caja.current?.contains(e.target as Node)) setAbierto(false) }
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setAbierto(false)
      caja.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', fuera)
    document.addEventListener('focusin', fuera)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', fuera)
      document.removeEventListener('focusin', fuera)
      document.removeEventListener('keydown', escape)
    }
  }, [abierto])

  return (
    <div ref={caja} className={styles.desplegable}>
      <button type="button" className={styles.link} aria-expanded={abierto} onClick={() => setAbierto(o => !o)}>
        {Icono && <Icono size={16} aria-hidden="true" className={styles.icono} />}
        {etiqueta}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {abierto && (
        <ul className={styles.panel}>
          {hijos.map(h => (
            <li key={h.href}>
              <Link href={h.href} className={styles.menuItem} onClick={() => setAbierto(false)}>{h.etiqueta}</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
