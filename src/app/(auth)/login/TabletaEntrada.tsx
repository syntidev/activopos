'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChefHat, Delete, UtensilsCrossed, Wallet, ArrowLeft, Tablet, type LucideIcon } from 'lucide-react'
import type { TabletUserDTO } from '@/types/restaurante'
import styles from './tableta.module.css'

const PIN_LENGTH = 4
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const
const ROLE_LABEL: Record<TabletUserDTO['role'], string> = { waiter: 'Mesonero', kitchen: 'Cocina', cashier: 'Caja', mesero: 'Mesero' }
const ROLE_ICON: Record<TabletUserDTO['role'], LucideIcon> = { waiter: UtensilsCrossed, kitchen: ChefHat, cashier: Wallet, mesero: Tablet }

interface TabletaEntradaProps {
  tabletName: string
  users: readonly TabletUserDTO[]
}

/**
 * Pantalla de inicio de una "Tableta del local": nombres en tarjetas grandes, toque, PIN de 4 números y entra directo.
 * El PIN solo vive en este estado mientras se escribe; se manda una vez y se borra. No se guarda ni se muestra.
 */
export function TabletaEntrada({ tabletName, users }: TabletaEntradaProps) {
  const router = useRouter()
  const [picked, setPicked] = useState<TabletUserDTO | null>(null)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const back = useCallback((): void => { setPicked(null); setPin(''); setError('') }, [])

  const submit = useCallback(async (user: TabletUserDTO, digits: string): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/api/auth/tableta/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: user.id, pin: digits }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; home?: string }
      if (!res.ok || !data.home) {
        setError(data.error ?? 'No se pudo entrar. Intenta de nuevo.')
        setPin('')
        return
      }
      router.push(data.home)
      router.refresh()
    } catch {
      setError('No hay conexión. Intenta de nuevo.')
      setPin('')
    } finally {
      setBusy(false)
    }
  }, [router])

  const press = useCallback((digit: string): void => {
    if (busy || !picked || pin.length >= PIN_LENGTH) return
    const next = pin + digit
    setPin(next)
    setError('')
    if (next.length === PIN_LENGTH) void submit(picked, next)
  }, [busy, picked, pin, submit])

  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <span className={styles.device}>Tableta: {tabletName}</span>
        <a className={styles.mail} href="/login?correo=1">Entrar con correo y contraseña</a>
      </header>

      {picked === null ? (
        <section className={styles.body} aria-labelledby="tb-quien">
          <h1 id="tb-quien" className={styles.title}>¿Quién eres?</h1>
          <ul className={styles.names}>
            {users.map(u => {
              const Icon = ROLE_ICON[u.role]
              return (
                <li key={u.id}>
                  <button type="button" className={styles.name} onClick={() => { setPicked(u); setPin(''); setError('') }}>
                    <Icon size={28} aria-hidden="true" />
                    <span className={styles.nameText}>{u.name}</span>
                    <span className={styles.role}>{ROLE_LABEL[u.role]}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          {users.length === 0 && <p className={styles.empty}>Todavía no hay nadie con PIN. El administrador lo asigna en Usuarios.</p>}
        </section>
      ) : (
        <section className={styles.body} aria-labelledby="tb-pin">
          <h1 id="tb-pin" className={styles.title}>Hola, {picked.name}</h1>
          <p className={styles.hint}>Escribe tu PIN de 4 números</p>
          <div className={styles.dots} role="img" aria-label={`${pin.length} de ${PIN_LENGTH} números escritos`}>
            {Array.from({ length: PIN_LENGTH }, (_, i) => <span key={i} className={`${styles.dot} ${i < pin.length ? styles.dotOn : ''}`} />)}
          </div>
          <p role="alert" className={styles.error}>{error}</p>
          <div className={styles.pad}>
            {KEYS.map(k => <button key={k} type="button" className={styles.key} disabled={busy} onClick={() => press(k)}>{k}</button>)}
            <button type="button" className={`${styles.key} ${styles.keyAux}`} disabled={busy} onClick={back}><ArrowLeft size={22} aria-hidden="true" /> Atrás</button>
            <button type="button" className={styles.key} disabled={busy} onClick={() => press('0')}>0</button>
            <button type="button" className={`${styles.key} ${styles.keyAux}`} disabled={busy || pin.length === 0} onClick={() => setPin(p => p.slice(0, -1))} aria-label="Borrar el último número"><Delete size={22} aria-hidden="true" /> Borrar</button>
          </div>
        </section>
      )}
    </main>
  )
}
