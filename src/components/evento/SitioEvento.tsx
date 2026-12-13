import Link from 'next/link'
import type { ReactNode } from 'react'
import { fuentesV200 } from '@/app/evento/[slug]/fuentes'
import MarcaAgua from './MarcaAgua'
import styles from './SitioEvento.module.css'

/** Encabezado del sitio 200K (mismo de la portada): logotipo + llamado a reservar. */
export function EncabezadoEvento({ inicioHref, kitHref }: { inicioHref: string; kitHref: string }) {
  return (
    <header className={styles.encabezado}>
      <Link className={styles.logotipo} href={inicioHref} aria-label="200K, inicio">200K</Link>
      <Link href={kitHref} className={styles.btn} data-testid="cta-encabezado">Reserva tu kit</Link>
    </header>
  )
}

/** Pie del sitio 200K. */
export function PieEvento({ organizador, muroHref, creditoSlug }: { organizador: string; muroHref?: string; creditoSlug: string }) {
  return (
    <footer className={styles.pie}>
      <p><b>{organizador}</b></p>
      {muroHref && <p><Link href={muroHref}>Patrocinantes del 200K</Link></p>}
      <p className={styles.credito} data-testid="platform-credit">
        <a href={`https://activopos.com/?utm_source=${encodeURIComponent(creditoSlug)}&utm_medium=evento`} target="_blank" rel="noopener">
          Desarrollado por <b>ActivoPOS.com</b>
        </a>
      </p>
    </footer>
  )
}

/** Marco común de las páginas internas del sitio 200K (patrocinantes, kit pausado): mismas fuentes, encabezado y pie. */
export default function SitioEvento({ inicioHref, kitHref, organizador, muroHref, creditoSlug, children }: {
  inicioHref: string; kitHref: string; organizador: string; muroHref?: string; creditoSlug: string; children: ReactNode
}) {
  return (
    <div className={`${styles.sitio} ${fuentesV200}`} data-testid="sitio-evento">
      <MarcaAgua />
      <EncabezadoEvento inicioHref={inicioHref} kitHref={kitHref} />
      <main className={styles.principal}>{children}</main>
      <PieEvento organizador={organizador} muroHref={muroHref} creditoSlug={creditoSlug} />
    </div>
  )
}

/** Botón vino del sitio 200K para enlaces externos o internos (el mismo estilo del encabezado). */
export function BotonEvento({ href, children, externo = false }: { href: string; children: ReactNode; externo?: boolean }) {
  return externo
    ? <div className={styles.acciones}><a className={styles.btn} href={href} target="_blank" rel="noopener noreferrer">{children}</a></div>
    : <div className={styles.acciones}><Link className={styles.btn} href={href}>{children}</Link></div>
}

/** h1 de las páginas internas (Rubik Doodle, vino). */
export function TituloPagina({ children }: { children: ReactNode }) {
  return <h1 className={styles.h1}>{children}</h1>
}
