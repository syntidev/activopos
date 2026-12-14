'use client'

import { useState } from 'react'
import type { FormEvent } from 'react'
import { X } from 'lucide-react'
import { CampoConAccion } from './Campo'
import styles from './GrupoChips.module.css'

interface GrupoChipsProps {
  /** Nombre del grupo, para los lectores de pantalla ("Tallas del corte Dama"). */
  etiqueta: string
  chips: string[]
  /** Si se pasa, cada chip se puede quitar con su botón ×. */
  onQuitar?: (chip: string) => void
  /** Si se pasa, aparece un campo para agregar chips nuevos. */
  agregar?: {
    label: string
    placeholder?: string
    maxLength?: number
    /** Devuelve un texto de error para mostrar bajo el campo, o null si se aceptó. */
    onAgregar: (valor: string) => string | null
  }
}

/**
 * Chips con quitar y agregar. Hacen wrap ordenado (nunca se desbordan) y cada uno mide
 * `--ctl-h` de alto. El campo de agregar usa CampoConAccion: apila el botón en espacios angostos.
 */
export function GrupoChips({ etiqueta, chips, onQuitar, agregar }: GrupoChipsProps) {
  const [valor, setValor] = useState('')
  const [error, setError] = useState<string | undefined>()

  const enviar = (e: FormEvent): void => {
    e.preventDefault()
    if (!agregar || !valor.trim()) return
    const resultado = agregar.onAgregar(valor.trim())
    setError(resultado ?? undefined)
    if (!resultado) setValor('')
  }

  return (
    <div className={styles.grupo} role="group" aria-label={etiqueta}>
      {chips.length > 0 && (
        <ul className={styles.chips}>
          {chips.map(c => (
            <li key={c}>
              {onQuitar ? (
                <button type="button" className={styles.chip} onClick={() => onQuitar(c)} aria-label={`Quitar ${c}`}>
                  <span>{c}</span>
                  <X size={14} aria-hidden="true" />
                </button>
              ) : <span className={styles.chip} data-fijo="">{c}</span>}
            </li>
          ))}
        </ul>
      )}
      {agregar && (
        <form onSubmit={enviar} className={styles.agregar}>
          <CampoConAccion
            label={agregar.label}
            placeholder={agregar.placeholder}
            maxLength={agregar.maxLength}
            value={valor}
            error={error}
            onChange={e => { setValor(e.target.value); if (error) setError(undefined) }}
            accion={{ texto: 'Agregar', type: 'submit' }}
          />
        </form>
      )}
    </div>
  )
}
