'use client'

import { useEffect, useRef, useState } from 'react'
import type { FocusEvent, FormEvent, KeyboardEvent, RefObject } from 'react'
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
  /** Campo de texto: ModoCaja lo usa para volver a él si se toca "+ Nueva" con el campo ya abierto. */
  campoRef: RefObject<HTMLInputElement>
  /** false = la cuenta nace siempre con mesa o nombre (Modo mesero: sin etiqueta no se compartiría con la caja). */
  permitirSinNombre?: boolean
}

/**
 * "+ Nueva" en Cuentas de hoy: pide la mesa o el nombre AHÍ, debajo del botón (Carlos, 2026-12-16 — el cajero mira arriba a la
 * izquierda; mandarlo al lápiz de la derecha rompía el gesto). Enter crea; Enter vacío o «Sin nombre» crea sin etiqueta.
 * Sin estados colgados (Carlos, 2026-12-16): Esc o «Cancelar» cierran; si el campo pierde el foco VACÍO se cierra solo; con
 * texto se queda abierto y conserva el texto hasta Crear o Cancelar.
 */
export function NuevaCuenta({ abiertas, onCrear, onAbrir, onCerrar, campoRef: inputRef, permitirSinNombre = true }: NuevaCuentaProps) {
  const [texto, setTexto] = useState('')
  const [repetida, setRepetida] = useState<CuentaConEtiqueta | null>(null)
  const formRef = useRef<HTMLFormElement | null>(null)
  /** Un toque dentro del formulario (Crear, Cancelar, «Para llevar») quita el foco del campo ANTES del clic: no es salir. */
  const tocando = useRef(false)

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
    } else if (!permitirSinNombre) { inputRef.current?.focus(); return }
    onCrear(etiqueta)
  }

  const enviar = (e: FormEvent): void => { e.preventDefault(); crear(texto) }
  const teclas = (e: KeyboardEvent<HTMLFormElement>): void => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCerrar() }
  }

  // Salir del campo vacío lo cierra. No cuenta como salir: pasar a un botón del propio formulario, ni volver a "+ Nueva"
  // (ese botón ya devuelve el foco al campo). Safari no enfoca botones al tocarlos: de ahí la marca `tocando`.
  const alSalir = (e: FocusEvent<HTMLInputElement>): void => {
    const destino = e.relatedTarget as HTMLElement | null
    if (tocando.current || (destino && (formRef.current?.contains(destino) || destino.dataset.testid === 'cuentas-nueva'))) return
    if (!texto.trim()) onCerrar()
  }
  const marcarToque = (): void => {
    tocando.current = true
    window.setTimeout(() => { tocando.current = false }, 0)
  }

  return (
    <form ref={formRef} className={s.nuevaForm} onSubmit={enviar} onKeyDown={teclas} onPointerDown={marcarToque} aria-label="Nueva cuenta" data-testid="nueva-cuenta">
      <div className={s.etiquetaFila}>
        <Input
          ref={inputRef}
          value={texto}
          onChange={e => { setTexto(e.target.value.slice(0, ETIQUETA_MAX)); setRepetida(null) }}
          onBlur={alSalir}
          placeholder="Mesa o nombre…"
          aria-label="Mesa o nombre de la cuenta nueva"
          aria-describedby={repetida ? undefined : 'nueva-cuenta-ayuda'}
          maxLength={ETIQUETA_MAX}
          enterKeyHint="go"
          autoComplete="off"
          data-testid="nueva-cuenta-etiqueta"
        />
      </div>
      {/* El campo a todo el ancho de la columna; Crear y Cancelar juntos debajo (a 280 px los tres en una fila apretaban el campo). */}
      <div className={s.nuevaAcciones}>
        <Button type="submit" variant="primary" size="md" data-testid="nueva-cuenta-crear">Crear</Button>
        <Button type="button" variant="secondary" size="md" onClick={onCerrar} data-testid="nueva-cuenta-cancelar">Cancelar</Button>
        {!repetida && <p id="nueva-cuenta-ayuda" className={s.nuevaAyuda}>{permitirSinNombre ? 'Enter crea · Esc cancela' : 'Escribe la mesa o el nombre · Esc cancela'}</p>}
      </div>

      {repetida && (
        <div className={s.nuevaRepetida} role="alert" data-testid="nueva-cuenta-repetida">
          <span>Ya hay una cuenta abierta «{repetida.etiqueta}».</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => onAbrir(repetida.id)} data-testid="nueva-cuenta-abrir">Abrir {repetida.etiqueta}</Button>
        </div>
      )}

      <div className={s.sugerencias}>
        {SUGERENCIAS_ETIQUETA.map(t => (
          // ui-ok: atajo de etiqueta frecuente (el mismo de la cabecera de la cuenta)
          <button key={t} type="button" className={s.chip} onClick={() => crear(t)}>{t}</button>
        ))}
        {permitirSinNombre && (
          // ui-ok: atajo «sin nombre» con la misma forma que los atajos de etiqueta
          <button type="button" className={`${s.chip} ${s.chipTenue}`} onClick={() => onCrear('')} data-testid="nueva-cuenta-sin-nombre">Sin nombre</button>
        )}
      </div>
    </form>
  )
}
