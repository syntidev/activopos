'use client'

import { useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { Button, Input } from '@/components/ui'
import { plano } from '@/lib/catalog-deportes'
import { ETIQUETA_MAX, SUGERENCIAS_ETIQUETA } from './CuentaPanel'
import s from './ModoCaja.module.css'

/** Cuenta abierta con etiqueta puesta por una persona (para avisar si la nueva se repite). */
export interface CuentaConEtiqueta { id: string; etiqueta: string }

interface NuevaCuentaProps {
  /** Cuentas abiertas con etiqueta: si la nueva coincide con una, se avisa y se ofrece abrirla (sin duplicado silencioso). */
  abiertas: ReadonlyArray<CuentaConEtiqueta>
  /** '' = sin nombre (la etiqueta se pide al cobrar, poner en espera o cambiar de cuenta). */
  onCrear:  (etiqueta: string) => void
  onAbrir:  (id: string) => void
  onCerrar: () => void
}

/**
 * "+ Nueva" en Cuentas de hoy: pide la mesa o el nombre AHÍ, debajo del botón (Carlos, 2026-12-16 — el cajero mira arriba a la
 * izquierda; mandarlo al lápiz de la derecha rompía el gesto). Enter crea; Enter vacío o «Sin nombre» crea sin etiqueta; Esc cierra.
 */
export function NuevaCuenta({ abiertas, onCrear, onAbrir, onCerrar }: NuevaCuentaProps) {
  const [texto, setTexto] = useState('')
  const [repetida, setRepetida] = useState<CuentaConEtiqueta | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const formRef = useRef<HTMLFormElement | null>(null)

  useEffect(() => {
    // En el teléfono el teclado sube: el campo queda a la vista (está arriba de la columna, nunca debajo del teclado).
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      formRef.current?.scrollIntoView({ block: 'nearest' })
    })
  }, [])

  const crear = (raw: string): void => {
    const etiqueta = raw.trim().slice(0, ETIQUETA_MAX)
    if (etiqueta) {
      const igual = abiertas.find(c => plano(c.etiqueta) === plano(etiqueta))
      if (igual) { setRepetida(igual); inputRef.current?.focus(); return }
    }
    onCrear(etiqueta)
  }

  const enviar = (e: FormEvent): void => { e.preventDefault(); crear(texto) }
  const teclas = (e: KeyboardEvent<HTMLFormElement>): void => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCerrar() }
  }

  return (
    <form ref={formRef} className={s.nuevaForm} onSubmit={enviar} onKeyDown={teclas} aria-label="Nueva cuenta" data-testid="nueva-cuenta">
      <div className={s.etiquetaFila}>
        <Input
          ref={inputRef}
          value={texto}
          onChange={e => { setTexto(e.target.value.slice(0, ETIQUETA_MAX)); setRepetida(null) }}
          placeholder="Mesa o nombre…"
          aria-label="Mesa o nombre de la cuenta nueva"
          aria-describedby={repetida ? undefined : 'nueva-cuenta-ayuda'}
          maxLength={ETIQUETA_MAX}
          enterKeyHint="go"
          autoComplete="off"
          data-testid="nueva-cuenta-etiqueta"
        />
        <Button type="submit" variant="primary" size="md" data-testid="nueva-cuenta-crear">Crear</Button>
      </div>

      {repetida ? (
        <div className={s.nuevaRepetida} role="alert" data-testid="nueva-cuenta-repetida">
          <span>Ya hay una cuenta abierta «{repetida.etiqueta}».</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => onAbrir(repetida.id)} data-testid="nueva-cuenta-abrir">Abrir {repetida.etiqueta}</Button>
        </div>
      ) : (
        <p id="nueva-cuenta-ayuda" className={s.nuevaAyuda}>Enter crea · Esc cancela</p>
      )}

      <div className={s.sugerencias}>
        {SUGERENCIAS_ETIQUETA.map(t => (
          // ui-ok: atajo de etiqueta frecuente (el mismo de la cabecera de la cuenta)
          <button key={t} type="button" className={s.chip} onClick={() => crear(t)}>{t}</button>
        ))}
        {/* ui-ok: atajo «sin nombre» con la misma forma que los atajos de etiqueta */}
        <button type="button" className={`${s.chip} ${s.chipTenue}`} onClick={() => onCrear('')} data-testid="nueva-cuenta-sin-nombre">Sin nombre</button>
      </div>
    </form>
  )
}
