'use client'

import { useId, useState, type FormEvent, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { businessDateKey } from '@/lib/business-day'
import { formatBs, formatUsd } from '@/app/(dashboard)/reservas/format'
import type { ActivoDTO, EventoPanelDTO, NivelDTO, PatrocinioDTO } from '@/types/patrocinios'
import config from '../../configuracion.module.css'
import styles from './tabEvento.module.css'

/** Todo lo que comparten las pestañas de patrocinio. */
export interface DatosPatrocinio {
  evento: EventoPanelDTO
  activos: ActivoDTO[]
  niveles: NivelDTO[]
  patrocinios: PatrocinioDTO[]
  rate: number | null
  recargar: () => Promise<void>
}

export const UBICACION_LABEL: Record<string, string> = {
  portada_oficial: 'Portada: patrocinador oficial',
  portada_franja:  'Portada: franja de aliados',
  pagina:          'Página de patrocinantes',
  kit:             'Página del kit',
  pie:             'Pie de página',
}

interface ErrorApi { error?: string; issues?: { path?: (string | number)[]; message: string }[] }

/** fetch del panel: devuelve el JSON o lanza el mensaje real del servidor. */
export async function api<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const esArchivo = body instanceof FormData
  const res = await fetch(url, {
    method,
    headers: body === undefined || esArchivo ? undefined : { 'Content-Type': 'application/json' },
    body:    body === undefined ? undefined : esArchivo ? body : JSON.stringify(body),
  })
  const data = await res.json().catch(() => null) as (T & ErrorApi) | null
  if (!res.ok || !data) {
    const issue = data?.issues?.[0]
    throw new Error(issue ? [issue.path?.join('.'), issue.message].filter(Boolean).join(': ') : data?.error ?? 'No se pudo completar. Intenta de nuevo.')
  }
  return data
}

export const mensajeDe = (err: unknown): string => (err instanceof Error ? err.message : 'Error de conexión. Intenta de nuevo.')

/* Fechas 'AAAA-MM-DD': en UTC para que no se corran un día en Caracas. */
export const fechaCorta = (key: string): string =>
  new Intl.DateTimeFormat('es-VE', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${key}T00:00:00Z`))

export const periodoLabel = (periodo: string): string =>
  periodo === 'temporada'
    ? 'Temporada completa'
    : new Intl.DateTimeFormat('es-VE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${periodo}-01T00:00:00Z`))

export type Tono = 'bien' | 'aviso' | 'mal' | 'info' | 'neutro'

export function Etiqueta({ tono, children }: { tono: Tono; children: ReactNode }) {
  return <span className={`${styles.etiqueta} ${styles[tono]}`}>{children}</span>
}

/** Activo sin ningún pago válido (p. ej. se anularon todos). */
export function sinPago(p: PatrocinioDTO): boolean {
  return p.estado === 'activo' && !p.cuotas.some(c => c.pagos.some(g => !g.anulado))
}

export function EstadoPatrocinio({ p }: { p: PatrocinioDTO }) {
  if (p.estado === 'solicitud') return <Etiqueta tono="info">Solicitud nueva</Etiqueta>
  if (p.estado === 'pendiente_pago') return <Etiqueta tono="aviso">Esperando pago</Etiqueta>
  if (p.estado === 'vencido') return <Etiqueta tono="neutro">Vencido</Etiqueta>
  if (p.estado === 'rechazado') return <Etiqueta tono="neutro">Rechazado</Etiqueta>
  if (p.estado === 'retirado') return <Etiqueta tono="neutro">Retirado</Etiqueta>
  const dias = p.dias_restantes
  // Con abonos o cuotas atrasadas tampoco se ve en el sitio: no puede salir en verde. Inicio futuro no cuenta.
  const debe = !p.al_dia && (p.vigente_desde ?? '') <= businessDateKey()
  return (
    <>
      {sinPago(p)
        ? <Etiqueta tono="mal">Activo sin pago</Etiqueta>
        : debe
          ? <Etiqueta tono="aviso">Falta pago</Etiqueta>
          : <Etiqueta tono="bien">Activo{p.vigente_hasta ? ` hasta ${fechaCorta(p.vigente_hasta)}` : ''}</Etiqueta>}
      {dias !== null && dias >= 0 && dias <= 7 && <Etiqueta tono="aviso">{dias === 0 ? 'Vence hoy' : `Vence en ${dias} ${dias === 1 ? 'día' : 'días'}`}</Etiqueta>}
    </>
  )
}

/** Regla monetaria: USD y Bs siempre juntos. */
export function Monto({ usd, rate }: { usd: number; rate: number | null }) {
  return (
    <span className={styles.monto}>
      <strong>{formatUsd(usd)}</strong>
      <small>{formatBs(usd, rate) ?? 'Bs. sin tasa'}</small>
    </span>
  )
}

export function Selector({ label, children, ...props }: { label: string } & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId()
  return (
    <div className={config.fieldGroup}>
      <label className={config.label} htmlFor={id}>{label}</label>
      <select id={id} className={config.select} {...props}>{children}</select>
    </div>
  )
}

export function Casilla({ name, value, defaultChecked, children }: { name: string; value?: string; defaultChecked?: boolean; children: ReactNode }) {
  return (
    <label className={styles.casilla}>
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} />
      <span>{children}</span>
    </label>
  )
}

interface FormModalProps {
  title: string
  confirmar: string
  peligro?: boolean
  onClose: () => void
  /** Si lanza, el modal queda abierto y se muestra el mensaje. */
  onSubmit: (datos: FormData) => Promise<void>
  children: ReactNode
}

/** Modal con formulario nativo: los campos se leen de FormData al guardar. */
export function FormModal({ title, confirmar, peligro, onClose, onSubmit, children }: FormModalProps) {
  const { toast } = useToast()
  const [guardando, setGuardando] = useState(false)
  const id = useId()
  const enviar = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault()
    const datos = new FormData(e.currentTarget)
    setGuardando(true)
    try {
      await onSubmit(datos)
      onClose()
    } catch (err) {
      toast(mensajeDe(err), 'error')
    } finally {
      setGuardando(false)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button variant={peligro ? 'danger' : 'primary'} type="submit" form={id} loading={guardando}>{confirmar}</Button>
        </>
      }
    >
      <form id={id} className={config.formFields} onSubmit={e => void enviar(e)}>{children}</form>
    </Modal>
  )
}

export const texto = (d: FormData, campo: string): string => String(d.get(campo) ?? '').trim()
