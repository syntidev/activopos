'use client'

import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { Button } from './Button'
import { FilaScroll } from './Pestanas'
import styles from './Busqueda.module.css'

interface BarraBusquedaProps {
  valor: string
  onChange: (v: string) => void
  placeholder: string
  ariaLabel: string
  /** Chips o filtros: se muestran en UNA fila con scroll horizontal, sin cajas anidadas. */
  filtros?: ReactNode
  /** Acción principal ("Nuevo producto"). En móvil queda junto al buscador, solo con el icono. */
  accion?: { texto: string; icono: ReactNode; onClick: () => void; /** Solo en móvil: en escritorio la acción vive en el encabezado de la página. */ soloMovil?: boolean }
  /** Controles extra pegados al buscador (p. ej. escáner), antes de la acción. */
  lateral?: ReactNode
}

/**
 * Buscador de las páginas de trabajo: arriba, visible sin scroll y fijo (sticky) al subir.
 * Input de 16 px (sin zoom de iOS). La acción principal no roba una fila entera en móvil.
 */
export function BarraBusqueda({ valor, onChange, placeholder, ariaLabel, filtros, accion, lateral }: BarraBusquedaProps) {
  return (
    <div className={styles.barra}>
      <div className={styles.linea}>
        <label className={styles.buscar}>
          <Search size={18} aria-hidden="true" className={styles.lupa} />
          <input
            type="search"
            className={styles.input}
            value={valor}
            placeholder={placeholder}
            aria-label={ariaLabel}
            onChange={e => onChange(e.target.value)}
          />
        </label>
        {lateral}
        {accion && (
          <Button variant="primary" size="sm" onClick={accion.onClick} className={[styles.accion, accion.soloMovil ? styles.soloMovil : ''].join(' ')} leftIcon={accion.icono} aria-label={accion.texto}>
            <span className={styles.accionTexto}>{accion.texto}</span>
          </Button>
        )}
      </div>
      {filtros && <FilaScroll ariaLabel="Filtros" className={styles.filtros}>{filtros}</FilaScroll>}
    </div>
  )
}

interface ResumenContraibleProps {
  /** Una línea con lo esencial: "Inversión $7.863 · Venta est. $462.568". */
  resumen: string
  /** Clave única por pantalla: recuerda si el usuario lo dejó expandido. */
  clave: string
  /** Las tarjetas de cifras completas (KpiCard, etc.). */
  children: ReactNode
}

const PREFIJO = 'panel.resumen.'

/**
 * KPI de páginas de trabajo. En móvil van CONTRAÍDOS en una línea resumen y se expanden con
 * un toque (recuerda el estado). En escritorio se ven siempre completos. El Escritorio
 * (dashboard) NO usa esto: mantiene sus KPI.
 */
export function ResumenContraible({ resumen, clave, children }: ResumenContraibleProps) {
  const [abierto, setAbierto] = useState(false)

  useEffect(() => {
    try { setAbierto(window.localStorage.getItem(PREFIJO + clave) === '1') } catch { /* sin almacenamiento: queda contraído */ }
  }, [clave])

  const alternar = (): void => {
    const nuevo = !abierto
    setAbierto(nuevo)
    try { window.localStorage.setItem(PREFIJO + clave, nuevo ? '1' : '0') } catch { /* sin almacenamiento */ }
  }

  return (
    <div className={styles.resumen} data-abierto={abierto}>
      <button type="button" className={styles.resumenBtn} aria-expanded={abierto} onClick={alternar}>
        <span className={styles.resumenTexto}>{resumen}</span>
        <ChevronDown size={18} aria-hidden="true" className={styles.chevron} />
      </button>
      <div className={styles.resumenCuerpo}>{children}</div>
    </div>
  )
}
