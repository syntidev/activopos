import { useId } from 'react'
import type {
  InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes,
} from 'react'
import { Button } from './Button'
import type { ButtonVariant } from './Button'
import styles from './Campo.module.css'

interface CampoBase {
  label: string
  /** Ayuda bajo el control. Se oculta si hay error. */
  hint?: string
  error?: string
}

export type CampoProps = CampoBase & (
  | ({ as?: 'input' } & InputHTMLAttributes<HTMLInputElement>)
  | ({ as: 'select'; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>)
  | ({ as: 'textarea' } & TextareaHTMLAttributes<HTMLTextAreaElement>)
)

/**
 * Etiqueta + control + ayuda/error. Ancho completo, alto `--ctl-h` y 16 px (sin zoom de iOS).
 * Referencia de uso: /dev/ui. Para un input más un botón usa `CampoConAccion`.
 */
export function Campo(props: CampoProps) {
  const auto = useId()
  const { label, hint, error } = props
  const id = props.id ?? auto
  const describedBy = error ? `${id}-e` : hint ? `${id}-h` : undefined
  const common = { id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy }

  let control: ReactNode
  if (props.as === 'select') {
    const { as: _a, label: _l, hint: _h, error: _e, children, className, ...rest } = props
    control = <select {...rest} {...common} className={[styles.control, styles.select, className ?? ''].join(' ')}>{children}</select>
  } else if (props.as === 'textarea') {
    const { as: _a, label: _l, hint: _h, error: _e, className, ...rest } = props
    control = <textarea {...rest} {...common} className={[styles.control, styles.textarea, className ?? ''].join(' ')} />
  } else {
    const { as: _a, label: _l, hint: _h, error: _e, className, ...rest } = props
    control = <input {...rest} {...common} className={[styles.control, className ?? ''].join(' ')} />
  }

  return (
    <div className={styles.campo}>
      <label htmlFor={id} className={styles.label}>{label}</label>
      {control}
      {error ? <p id={`${id}-e`} className={styles.error} role="alert">{error}</p>
        : hint ? <p id={`${id}-h`} className={styles.hint}>{hint}</p> : null}
    </div>
  )
}

export interface AccionCampo {
  texto: string
  onClick?: () => void
  /** `submit` cuando el campo vive dentro de un <form>. */
  type?: 'button' | 'submit'
  variant?: ButtonVariant
  loading?: boolean
  disabled?: boolean
  ariaLabel?: string
}

/**
 * Input + botón. Con menos de 480 px de ancho del propio bloque, el botón se APILA debajo
 * a ancho completo; nunca se corta contra el borde.
 */
export function CampoConAccion({ accion, ...campo }: Extract<CampoProps, { as?: 'input' }> & { accion: AccionCampo }) {
  return (
    <div className={styles.conAccionWrap}>
     <div className={styles.conAccion}>
      <div className={styles.conAccionCampo}><Campo {...campo} /></div>
      <Button
        className={styles.accion}
        variant={accion.variant ?? 'secondary'}
        size="sm"
        type={accion.type ?? 'button'}
        onClick={accion.onClick}
        loading={accion.loading}
        disabled={accion.disabled}
        aria-label={accion.ariaLabel}
      >
        {accion.texto}
      </Button>
     </div>
    </div>
  )
}
