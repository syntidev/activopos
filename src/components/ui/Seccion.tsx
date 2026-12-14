'use client'

import type { ReactNode } from 'react'
import { Button } from './Button'
import styles from './Seccion.module.css'

interface SeccionProps {
  titulo: string
  descripcion?: string
  icono?: ReactNode
  children: ReactNode
}

/**
 * Título + descripción + contenido, con UN solo nivel de tarjeta. Prohibido poner una Seccion
 * (u otra tarjeta) dentro de otra: en móvil los márgenes se suman y la pantalla se llena de marcos.
 * Para agrupar dentro de una Seccion usa `<hr>` o espacio, no otra tarjeta.
 */
export function Seccion({ titulo, descripcion, icono, children }: SeccionProps) {
  return (
    <section className={styles.seccion}>
      <header className={styles.cabecera}>
        <h3 className={styles.titulo}>{icono}{titulo}</h3>
        {descripcion && <p className={styles.descripcion}>{descripcion}</p>}
      </header>
      <div className={styles.cuerpo}>{children}</div>
    </section>
  )
}

interface FilaSwitchProps {
  etiqueta: string
  ayuda?: string
  activo: boolean
  onChange: (activo: boolean) => void
  disabled?: boolean
}

/** Fila completa tocable (mín. 44 px): etiqueta a la izquierda, interruptor a la derecha. */
export function FilaSwitch({ etiqueta, ayuda, activo, onChange, disabled }: FilaSwitchProps) {
  return (
    <button
      type="button"
      aria-pressed={activo}
      aria-label={etiqueta}
      disabled={disabled}
      className={styles.fila}
      onClick={() => onChange(!activo)}
    >
      <span className={styles.filaTexto}>
        <span className={styles.filaEtiqueta}>{etiqueta}</span>
        {ayuda && <span className={styles.filaAyuda}>{ayuda}</span>}
      </span>
      <span className={styles.pista} aria-hidden="true"><span className={styles.perilla} /></span>
    </button>
  )
}

interface BarraGuardarProps {
  onGuardar: () => void
  guardando?: boolean
  disabled?: boolean
  etiqueta?: string
  /** Texto de estado a la izquierda ("Cambios sin guardar"). */
  estado?: string
}

/**
 * Barra de guardado fija abajo (sticky) para formularios largos: el botón siempre está a un
 * toque. Debe ser el último hijo del contenedor del formulario.
 */
export function BarraGuardar({ onGuardar, guardando, disabled, etiqueta = 'Guardar', estado }: BarraGuardarProps) {
  return (
    <div className={styles.barra}>
      {estado && <span className={styles.estado} role="status">{estado}</span>}
      <Button variant="primary" onClick={onGuardar} loading={guardando} disabled={disabled} className={styles.guardar}>{etiqueta}</Button>
    </div>
  )
}
