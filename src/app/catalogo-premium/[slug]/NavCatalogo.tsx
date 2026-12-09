'use client'

import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ChevronDown } from 'lucide-react'
import { useCatalogHref, useKitHref } from '@/components/catalog/CatalogLinks'
import { subirAlTope } from '@/components/catalog/useHeaderSolid'
import type { CatalogNavData } from '@/lib/catalog-nav'
import styles from './NavCatalogo.module.css'

// Sin provider (p. ej. /kit-200k) no hay desplegable de deportes.
const NavContext = createContext<CatalogNavData>({ deportes: [], hayMarcas: true })

export function CatalogNavProvider({ data, children }: { data: CatalogNavData; children: ReactNode }): JSX.Element {
  return <NavContext.Provider value={data}>{children}</NavContext.Provider>
}

/** INICIO: si ya estás en la portada, sube al tope; si no, navega con el enlace normal. */
function irAlInicio(e: MouseEvent<HTMLAnchorElement>, destino: string): void {
  const url = new URL(destino, window.location.href)
  if (url.pathname.replace(/\/$/, '') !== window.location.pathname.replace(/\/$/, '')) return
  e.preventDefault()
  subirAlTope(e.currentTarget)
}

interface Props {
  slug:        string
  showKitLink: boolean
  /** `header` = barra de escritorio; `menu` = las mismas entradas dentro del ☰ del teléfono. */
  variante:    'header' | 'menu'
  onElegir?:   () => void
}

/** Las entradas del catálogo, una sola vez: Inicio · Tienda · Deportes · Marcas (+200K). */
export function EntradasNav({ slug, showKitLink, variante, onElegir }: Props) {
  const { deportes, hayMarcas } = useContext(NavContext)
  const href = useCatalogHref(slug)
  const kitHref = useKitHref()
  const pathname = usePathname()
  const enMenu = variante === 'menu'
  const item = enMenu ? { role: 'menuitem' as const, className: styles.menuItem, onClick: onElegir } : { className: styles.link, onClick: onElegir }
  const aqui = (destino: string): 'page' | undefined =>
    pathname.replace(/\/$/, '') === destino.split(/[?#]/)[0].replace(/\/$/, '') ? 'page' : undefined

  const irAMarcas = (e: MouseEvent<HTMLAnchorElement>): void => {
    onElegir?.()
    const target = document.getElementById('marcas')
    if (!target) return
    e.preventDefault()
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
  }

  return (
    <>
      <Link href={href()} {...item} aria-current={aqui(href())} onClick={e => { onElegir?.(); irAlInicio(e, href()) }}>Inicio</Link>
      <Link href={href('/productos')} {...item} aria-current={aqui(href('/productos'))}>Tienda</Link>
      {deportes.length > 0 && (enMenu ? (
        <div role="group" aria-label="Deportes">
          <p className={styles.menuGrupo}>Deportes</p>
          {deportes.map(d => (
            <Link key={d.slug} href={href(`/productos?deporte=${d.slug}`)} {...item} className={`${styles.menuItem} ${styles.menuSub}`}>{d.label}</Link>
          ))}
        </div>
      ) : (
        <Desplegable deportes={deportes} destino={slugDeporte => href(`/productos?deporte=${slugDeporte}`)} />
      ))}
      {hayMarcas && <Link href={href('#marcas')} {...item} onClick={irAMarcas}>Marcas</Link>}
      {showKitLink && <Link href={kitHref} {...item}>200K</Link>}
    </>
  )
}

function Desplegable({ deportes, destino }: { deportes: CatalogNavData['deportes']; destino: (slug: string) => string }) {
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
        Deportes
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {abierto && (
        <ul className={styles.panel}>
          {deportes.map(d => (
            <li key={d.slug}>
              <Link href={destino(d.slug)} className={styles.menuItem} onClick={() => setAbierto(false)}>{d.label}</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
