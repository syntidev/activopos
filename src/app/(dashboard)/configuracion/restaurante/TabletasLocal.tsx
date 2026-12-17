'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useToast } from '@/components/ui'
import { confirmAction } from '@/context/ConfirmContext'
import { callApi } from '@/lib/restaurante-client'
import { leaveTablet } from '@/components/layout/TabletaSesion'
import type { TabletDTO } from '@/types/restaurante'
import styles from './config.module.css'

const IDLE_OPTIONS = [1, 2, 5, 10, 15, 30, 60] as const
const DEFAULT_IDLE = 5

const lastUse = (iso: string | null): string => (iso ? new Date(iso).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }) : 'Todavía no se ha usado')

/** Configuración › Equipo y accesos › Tabletas del local: equipos del local donde el personal entra con su nombre y un PIN. */
export function TabletasLocal() {
  const { toast } = useToast()
  const [tablets, setTablets] = useState<TabletDTO[] | null>(null)
  const [name, setName] = useState('')
  const [idle, setIdle] = useState(DEFAULT_IDLE)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    const res = await callApi<{ tablets: TabletDTO[] }>('/api/restaurante/tabletas', 'GET')
    if (res.ok) setTablets(res.data.tablets); else toast(res.error, 'error')
  }, [toast])

  useEffect(() => { void load() }, [load])

  async function register(e: FormEvent): Promise<void> {
    e.preventDefault()
    setBusy(true)
    const res = await callApi('/api/restaurante/tabletas', 'POST', { name: name.trim(), idle_minutes: idle })
    setBusy(false)
    if (!res.ok) { toast(res.error, 'error'); return }
    // El equipo queda como tableta: se cierra la sesión del administrador y pasa directo a la pantalla de nombres.
    await leaveTablet()
  }

  async function setIdleOf(t: TabletDTO, minutes: number): Promise<void> {
    const res = await callApi(`/api/restaurante/tabletas/${t.id}`, 'PATCH', { idle_minutes: minutes })
    if (!res.ok) { toast(res.error, 'error'); return }
    await load()
  }

  async function revoke(t: TabletDTO): Promise<void> {
    const ok = await confirmAction({ title: `¿Quitar la tableta «${t.name}»?`, message: 'Ese equipo ya no podrá entrar con PIN y se cerrarán sus sesiones. Para volver a usarlo hay que registrarlo de nuevo.', confirmLabel: 'Quitar tableta' })
    if (!ok) return
    const res = await callApi(`/api/restaurante/tabletas/${t.id}`, 'DELETE')
    if (!res.ok) { toast(res.error, 'error'); return }
    toast('Tableta quitada.', 'success')
    await load()
  }

  return (
    <div className={styles.root}>
      <header className={styles.head}><h2 className={styles.title}>Tabletas del local</h2></header>
      <p className={styles.hint}>Una tableta del local muestra los nombres del personal. Cada quien toca su nombre, escribe su PIN de 4 números y entra directo. Los PIN se asignan arriba, en Usuarios (botón «PIN» de cada persona). En cualquier otro equipo se sigue entrando con correo y contraseña.</p>

      <form className={styles.card} onSubmit={e => void register(e)} aria-labelledby="rs-tab-nueva">
        <h3 id="rs-tab-nueva" className={styles.cardTitle}>Usar este equipo como tableta del local</h3>
        <div className={styles.inline}>
          <label className={styles.field}><span>Nombre de la tableta</span>
            <input className={styles.input} value={name} onChange={e => setName(e.target.value)} maxLength={80} placeholder="Salón, Barra, Cocina…" autoComplete="off" />
          </label>
          <label className={styles.field}><span>Volver a los nombres tras</span>
            <select className={styles.input} value={idle} onChange={e => setIdle(Number(e.target.value))}>
              {IDLE_OPTIONS.map(m => <option key={m} value={m}>{m} {m === 1 ? 'minuto' : 'minutos'} sin tocarla</option>)}
            </select>
          </label>
          <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy || name.trim() === ''}>Registrar este equipo</button>
        </div>
        <p className={styles.hint}>Al registrarlo se cierra tu sesión en este equipo y queda en la pantalla de nombres.</p>
      </form>

      {tablets !== null && tablets.length === 0 && <p className={styles.hint}>Todavía no hay tabletas registradas.</p>}
      <ul className={styles.stack}>
        {(tablets ?? []).map(t => (
          <li key={t.id} className={styles.card}>
            <div className={styles.rowMain}>
              <strong>{t.name}</strong>
              {t.current && <span className={styles.badge}>Este equipo</span>}
            </div>
            <p className={styles.hint}>Último uso: {lastUse(t.last_used_at)}</p>
            <div className={styles.inline}>
              <label className={styles.field}><span>Vuelve a los nombres tras</span>
                <select className={styles.input} value={t.idle_minutes} onChange={e => void setIdleOf(t, Number(e.target.value))}>
                  {(IDLE_OPTIONS.includes(t.idle_minutes as (typeof IDLE_OPTIONS)[number]) ? IDLE_OPTIONS : [...IDLE_OPTIONS, t.idle_minutes]).map(m => <option key={m} value={m}>{m} {m === 1 ? 'minuto' : 'minutos'}</option>)}
                </select>
              </label>
              <button type="button" className={styles.btn} onClick={() => void revoke(t)}>Quitar tableta</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
