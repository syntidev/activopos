'use client'

import { useCatalogHref, useKitHref } from '@/components/catalog/CatalogLinks'
import { useState, useRef, useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronDown, MapPin, Phone, AtSign, Clock } from 'lucide-react'
import styles from './catalogo.module.css'
import nav from './CatalogFooterNav.module.css'
import { PlatformCredit } from '@/components/catalog/PlatformCredit'
import { navPara, type NavGrupo, type NavLink } from '@/lib/catalog/nav'
import { ejecutarAccion } from '@/lib/catalog/acciones'
import { useNavNegocio } from './NavCatalogo'

interface CatalogFooterProps {
  slug:             string
  displayTitle:     string
  logoPath:         string | null
  catalogDesc:      string | null
  rif:              string | null
  address:          string | null
  location:         string
  waPhone:          string
  phone:            string | null
  catalogInstagram: string | null
  catalogHours:     string | null
  /** Modo vitrina de marca: sin columnas de navegación de la tienda. */
  hideNav?:         boolean
}

/** Columna del pie: en móvil es un acordeón (botón + contenido); desde 768px siempre abierta. */
function Columna({ titulo, children }: { titulo: string; children: ReactNode }) {
  const [abierta, setAbierta] = useState(false)
  return (
    <div className={`${styles.footerCol} ${nav.col} ${abierta ? nav.abierta : ''}`}>
      <button type="button" className={nav.titulo} aria-expanded={abierta} onClick={() => setAbierta(v => !v)}>
        <span className={styles.footerColTitle}>{titulo}</span>
        <ChevronDown size={16} className={nav.chevron} aria-hidden="true" />
      </button>
      <div className={nav.cuerpo}>{children}</div>
    </div>
  )
}

export function CatalogFooter({
  slug, displayTitle, logoPath, catalogDesc, rif, address, location,
  waPhone, phone, catalogInstagram, catalogHours, hideNav = false,
}: CatalogFooterProps) {
  const href = useCatalogHref(slug)
  const kitHref = useKitHref()
  const router = useRouter()
  const negocio = useNavNegocio()
  const [expanded, setExpanded]   = useState(false)
  const [overflows, setOverflows] = useState(false)
  const descRef = useRef<HTMLParagraphElement>(null)

  // "Leer más" solo aparece si el texto excede el clamp. Medir es la única forma
  // fiable: el largo en caracteres no dice cuántas líneas termina ocupando.
  useEffect(() => {
    const el = descRef.current
    if (!el) return
    const check = () => setOverflows(el.scrollHeight > el.clientHeight + 1)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [catalogDesc])

  const igHandle = catalogInstagram?.replace('@', '') ?? null
  const enlaces = (grupo: NavGrupo): NavLink[] => navPara('pie', negocio, grupo)

  // buscar/info abren su panel si esta página lo tiene; si no, navegan a la ruta de nav.ts.
  const accionar = (l: NavLink): void => { if (l.accion === 'buscar' || l.accion === 'info') { if (!ejecutarAccion(l.accion)) router.push(href(l.ruta)) } }
  const renderLink = (l: NavLink): ReactNode => {
    if (l.accion === 'buscar' || l.accion === 'info') {
      return <button type="button" className={`${styles.footerLink} ${nav.accion}`} onClick={() => accionar(l)}>{l.etiqueta}</button>
    }
    return <Link href={l.accion === 'kit' ? kitHref : href(l.ruta)} className={styles.footerLink}>{l.etiqueta}</Link>
  }
  const lista = (links: NavLink[]): ReactNode => (
    <ul className={nav.lista}>
      {links.map(l => {
        const hijos = l.hijos?.(negocio) ?? []
        return (
          <li key={l.id}>
            {hijos.length === 0 ? renderLink(l) : <span className={nav.grupoNombre}>{l.etiqueta}</span>}
            {hijos.length > 0 && (
              <ul className={nav.sublista}>
                {hijos.map(h => <li key={h.ruta}><Link href={href(h.ruta)} className={styles.footerLink}>{h.etiqueta}</Link></li>)}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )

  const tienda = hideNav ? [] : enlaces('tienda')
  const info = enlaces('info')
  const legal = enlaces('legal')
  const evento = enlaces('evento')

  return (
    <footer className={styles.footer}>
      <div className={styles.footerTop}>

        {/* BLOQUE A — logo, nombre y bio */}
        <div className={styles.footerBrand}>
          {logoPath ? (
            <img src={logoPath} alt={displayTitle} className={styles.footerLogo} />
          ) : (
            <div className={styles.footerLogoFallback}>
              {displayTitle.charAt(0).toUpperCase()}
            </div>
          )}
          <p className={styles.footerBizName}>{displayTitle}</p>
          {catalogDesc && (
            <>
              <p
                ref={descRef}
                className={`${styles.footerBizDesc} ${expanded ? styles.footerBizDescOpen : ''}`}
              >
                {catalogDesc}
              </p>
              {(overflows || expanded) && (
                <button
                  type="button"
                  className={styles.footerDescToggle}
                  onClick={() => setExpanded(v => !v)}
                  aria-expanded={expanded}
                >
                  {expanded ? 'Leer menos' : 'Leer más'}
                </button>
              )}
            </>
          )}
          {(negocio.razonSocial || rif) && (
            <p className={styles.footerBizRif} data-testid="footer-empresa">
              {[negocio.razonSocial, rif ? `RIF: ${rif}` : null].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>

        {/* BLOQUE B — columnas desde lib/catalog/nav.ts (acordeón en móvil) */}
        <div className={`${styles.footerCols} ${nav.cols}`} data-testid="footer-cols">
          {tienda.length > 0 && <Columna titulo="Tienda">{lista(tienda)}</Columna>}

          <Columna titulo={displayTitle}>
            {lista(info)}
            {address && <div className={styles.footerContactRow}><MapPin size={14} className={styles.footerIcon} aria-hidden="true" /><span>{address}</span></div>}
            {location && <div className={styles.footerContactRow}><MapPin size={14} className={styles.footerIcon} aria-hidden="true" /><span>{location}</span></div>}
            {catalogHours && <div className={styles.footerContactRow}><Clock size={14} className={styles.footerIcon} aria-hidden="true" /><span>{catalogHours}</span></div>}
            {waPhone && (
              <div className={styles.footerContactRow}>
                <Phone size={14} className={styles.footerIcon} aria-hidden="true" />
                <a href={`https://wa.me/${waPhone}`} target="_blank" rel="noopener noreferrer" className={styles.footerLink}>WhatsApp {phone}</a>
              </div>
            )}
            {igHandle && (
              <div className={styles.footerContactRow}>
                <AtSign size={14} className={styles.footerIcon} aria-hidden="true" />
                <a href={`https://instagram.com/${igHandle}`} target="_blank" rel="noopener noreferrer" className={styles.footerLink}>@{igHandle}</a>
              </div>
            )}
          </Columna>

          {legal.length > 0 && (
            <Columna titulo="Ayuda y legal">
              <div data-testid="legal-links">{lista(legal)}</div>
            </Columna>
          )}
          {evento.length > 0 && <Columna titulo="200K">{lista(evento)}</Columna>}
        </div>
      </div>

      {/* Barra de cierre */}
      <div className={styles.footerBottom}>
        <span>© {displayTitle} · {new Date().getFullYear()}</span>
        <span data-testid="footer-precios">Precios en USD; pagos en Bs a la tasa oficial del BCV del día</span>
        <PlatformCredit slug={slug} />
      </div>
    </footer>
  )
}
