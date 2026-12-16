'use client'

import Link from 'next/link'
import { MessageCircle, Phone } from 'lucide-react'
import { normalizePhone } from '@/lib/utils'
import { PlatformCredit } from '@/components/catalog/PlatformCredit'
import { useEnlaceV2 } from './enlaces'
import styles from './catalogoV2.module.css'

export interface EnlacePie { id: string; etiqueta: string; ruta: string; accion: 'buscar' | 'info' | 'kit' | null }

interface Props {
  slug:        string
  nombre:      string
  razonSocial: string | null
  /** Ya filtrados por navPara('pie', …) en el servidor (lib/catalog/nav.ts, fuente única). */
  enlaces:     EnlacePie[]
  /** Solo dígitos (WhatsApp del negocio). Vacío = sin contacto en el pie. */
  telefono:    string
  onBuscar:    () => void
  onInfo:      () => void
}

/** Pie del catálogo 360: contacto del negocio (si lo configuró), enlaces de lib/catalog/nav.ts (nunca rutas a mano) y crédito. */
export function Pie({ slug, nombre, razonSocial, enlaces, telefono, onBuscar, onInfo }: Props) {
  const href = useEnlaceV2()
  return (
    <footer className={styles.pie}>
      <p className={styles.pieNombre}>{razonSocial ?? nombre}</p>
      {telefono && (
        <p className={styles.pieContacto}>
          <a className={styles.pieEnlace} href={`https://wa.me/${normalizePhone(telefono)}`} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={16} aria-hidden="true" />WhatsApp
          </a>
          <a className={styles.pieEnlace} href={`tel:+${normalizePhone(telefono)}`}>
            <Phone size={16} aria-hidden="true" />Llamar
          </a>
        </p>
      )}
      <nav aria-label="Pie del catálogo">
        <ul className={styles.pieLista}>
          {enlaces.filter(l => l.accion !== 'kit').map(l => (
            <li key={l.id}>
              {l.accion === 'buscar' || l.accion === 'info' ? (
                <button type="button" className={styles.pieEnlace} onClick={l.accion === 'buscar' ? onBuscar : onInfo}>{l.etiqueta}</button>
              ) : (
                <Link href={href(l.ruta)} prefetch={false} className={styles.pieEnlace}>{l.etiqueta}</Link>
              )}
            </li>
          ))}
        </ul>
      </nav>
      <PlatformCredit slug={slug} />
    </footer>
  )
}
