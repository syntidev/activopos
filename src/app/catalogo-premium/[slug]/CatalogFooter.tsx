'use client'

import { useCatalogHref, useKitHref } from '@/components/catalog/CatalogLinks'
import { useState, useRef, useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronDown, MapPin, MessageCircle, AtSign, Clock } from 'lucide-react'
import styles from './catalogo.module.css'
import nav from './CatalogFooterNav.module.css'
import { PlatformCredit } from '@/components/catalog/PlatformCredit'
import { navPara, type NavGrupo, type NavLink } from '@/lib/catalog/nav'
import { ejecutarAccion } from '@/lib/catalog/acciones'
import { formatTelefonoVE } from '@/lib/telefono'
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
    <div className={`${nav.col} ${abierta ? nav.abierta : ''}`}>
      <button type="button" className={nav.titulo} aria-expanded={abierta} onClick={() => setAbierta(v => !v)}>
        <span className={nav.tituloTexto}>{titulo}</span>
        <ChevronDown size={16} className={nav.chevron} aria-hidden="true" />
      </button>
      <div className={nav.cuerpo}>{children}</div>
    </div>
  )
}

export function CatalogFooter({
  slug, displayTitle, logoPath, catalogDesc, rif, address, location,
  waPhone, catalogInstagram, catalogHours, hideNav = false,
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
  // Etiqueta del enlace en el pie: el evento 200K invita a reservar el kit (el nombre del evento ya es el título de su columna).
  const etiquetaPie = (l: NavLink): string => (l.accion === 'kit' ? 'Reserva tu kit' : l.etiqueta)
  const renderLink = (l: NavLink): ReactNode => {
    if (l.accion === 'buscar' || l.accion === 'info') {
      return <button type="button" className={nav.enlace} onClick={() => accionar(l)}>{etiquetaPie(l)}</button>
    }
    return <Link href={l.accion === 'kit' ? kitHref : href(l.ruta)} className={nav.enlace}>{etiquetaPie(l)}</Link>
  }
  // Una entrada = un enlace: las sub-listas (p. ej. los deportes) son solo del menú, nunca del pie.
  const lista = (links: NavLink[]): ReactNode => (
    <ul className={nav.lista}>
      {links.map(l => <li key={l.id}>{renderLink(l)}</li>)}
    </ul>
  )

  const tienda = hideNav ? [] : enlaces('tienda')
  const info = enlaces('info')
  const legal = enlaces('legal')
  const evento = enlaces('evento')
  const columnas = (tienda.length > 0 ? 1 : 0) + 1 + (legal.length > 0 ? 1 : 0) + (evento.length > 0 ? 1 : 0)
  // Un tramo por línea; la hora y am/pm van pegadas (espacio de no separación) para que nunca se parta "8:00 / am".
  const tramosHorario = (catalogHours ?? '').split(/\r?\n|;/).map(t => t.trim().replace(/(\d{1,2}:\d{2})\s(am|pm)/gi, '$1 $2')).filter(Boolean)
  const direccion = address || location

  return (
    <footer className={styles.footer}>
      <div className={nav.fondo}>
      <div className={nav.top} data-cols={columnas}>

        {/* BLOQUE A — logo, nombre y bio */}
        <div className={`${styles.footerBrand} ${nav.marca}`}>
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
                className={`${styles.footerBizDesc} ${nav.desc} ${expanded ? styles.footerBizDescOpen : ''}`}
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
        <div className={nav.cols} data-testid="footer-cols">
          {tienda.length > 0 && <Columna titulo="Tienda">{lista(tienda)}</Columna>}

          <Columna titulo="Visítanos">
            {lista(info)}
            {direccion && <div className={nav.fila}><MapPin size={14} className={nav.icono} aria-hidden="true" /><span className={nav.direccion} title={direccion}>{direccion}</span></div>}
            {tramosHorario.length > 0 && (
              <div className={nav.fila}>
                <Clock size={14} className={nav.icono} aria-hidden="true" />
                <span>{tramosHorario.map(t => <span key={t} className={nav.tramo}>{t}</span>)}</span>
              </div>
            )}
            {waPhone && (
              <div className={nav.fila}>
                <MessageCircle size={14} className={nav.icono} aria-hidden="true" />
                <a href={`https://wa.me/${waPhone}`} target="_blank" rel="noopener noreferrer" className={`${nav.enlace} ${nav.numero}`} aria-label={`WhatsApp ${formatTelefonoVE(waPhone)}`}>{formatTelefonoVE(waPhone)}</a>
              </div>
            )}
            {igHandle && (
              <div className={nav.fila}>
                <AtSign size={14} className={nav.icono} aria-hidden="true" />
                <a href={`https://instagram.com/${igHandle}`} target="_blank" rel="noopener noreferrer" className={nav.enlace}>@{igHandle}</a>
              </div>
            )}
          </Columna>

          {legal.length > 0 && (
            <Columna titulo="Ayuda y legal">
              <div data-testid="legal-links">{lista(legal)}</div>
            </Columna>
          )}
          {evento.length > 0 && <Columna titulo="Gran Fondo 200K">{lista(evento)}</Columna>}
        </div>
      </div>
      </div>

      {/* Barra de cierre */}
      <div className={nav.base}>
        <span className={nav.baseCopy}>© {displayTitle} · {new Date().getFullYear()}</span>
        <span className={nav.basePrecios} data-testid="footer-precios">Precios en USD; pagos en Bs a la tasa oficial del BCV del día</span>
        <div className={nav.baseCredito}><PlatformCredit slug={slug} /></div>
      </div>
    </footer>
  )
}
