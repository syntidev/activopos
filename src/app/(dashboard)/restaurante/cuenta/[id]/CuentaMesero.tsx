'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, Plus, Send, Trash2 } from 'lucide-react'
import { HelpButton } from '@/components/help/HelpButton'
import { useToast } from '@/components/ui'
import { confirmAction } from '@/context/ConfirmContext'
import { callApi } from '@/lib/restaurante-client'
import { canCancelAccount, elapsedLabel, formatBs, formatUsd, itemLabel, salonHref } from '@/lib/restaurante'
import type { AccountDTO, AccountItemDTO, ItemKdsStatus } from '@/types/restaurante'
import { AccionesCuenta } from './AccionesCuenta'
import { AnularPlato } from './AnularPlato'
import { CancelarMesa } from './CancelarMesa'
import { CobroMesa } from './CobroMesa'
import { SelectorProducto } from './SelectorProducto'
import styles from './cuenta.module.css'
import cobro from './cobro.module.css'

const COURSE_NAME: Record<number, string> = { 1: 'Entrada', 2: 'Fondo', 3: 'Postre' }

const POLL_MS = 4_000
const STATUS_LABEL: Record<ItemKdsStatus, string> = { draft: 'Sin enviar', sent: 'En cocina', preparing: 'Preparando', ready: 'Listo para servir', served: 'Servido', void: 'Anulado' }

const qtyLabel = (n: number): string => String(Number(n.toFixed(3)))

/** Cuenta de mesa del mesonero (móvil primero): ítems por curso, modificadores, notas y total en USD y Bs. */
export function CuentaMesero({ initial, userId, canCharge, isAdmin, hasStations }: { initial: AccountDTO; userId: number; canCharge: boolean; isAdmin: boolean; hasStations: boolean }) {
  const { toast } = useToast()
  const [account, setAccount] = useState<AccountDTO>(initial)
  const [adding, setAdding] = useState(false)
  const [busyItem, setBusyItem] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [charging, setCharging] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [anulando, setAnulando] = useState<AccountItemDTO | null>(null)
  const canCancel = canCancelAccount(account, { id: userId, isAdmin })

  // El estado de cocina (preparando, listo) llega por sondeo; sin polling el mesonero no se enteraría de que un plato salió.
  const accountId = initial.id
  useEffect(() => {
    const id = window.setInterval(() => {
      void callApi<{ account: AccountDTO }>(`/api/restaurante/cuentas/${accountId}`, 'GET').then(r => { if (r.ok) setAccount(r.data.account) })
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [accountId])

  const live = account.items.filter(i => i.kds_status !== 'void')
  const courses = Array.from(new Set(account.items.map(i => i.course))).sort((a, b) => a - b)
  const pay = account.status === 'bill_requested'
  const closed = account.status === 'closed'
  const money = (usd: number): { usd: string; bs: string } => ({ usd: formatUsd(usd), bs: formatBs(usd * account.rate_used) })

  const drafts = account.items.filter(i => i.kds_status === 'draft').length

  async function send(): Promise<void> {
    setSending(true)
    const res = await callApi<{ account: AccountDTO; sent: number; direct: number }>(`/api/restaurante/cuentas/${account.id}/enviar`, 'POST', {})
    setSending(false)
    if (!res.ok) { toast(res.error, 'error'); return }
    setAccount(res.data.account)
    toast(res.data.sent > 0 ? 'Enviado a cocina' : 'Listo para servir', 'success')
  }

  async function serve(item: AccountItemDTO): Promise<void> {
    setBusyItem(item.id)
    const res = await callApi<{ ok: true }>(`/api/restaurante/kds/items/${item.id}`, 'PATCH', { action: 'servido', order_id: account.id })
    setBusyItem(null)
    if (!res.ok) { toast(res.error, 'error'); return }
    const fresh = await callApi<{ account: AccountDTO }>(`/api/restaurante/cuentas/${account.id}`, 'GET')
    if (fresh.ok) setAccount(fresh.data.account)
  }

  async function remove(item: AccountItemDTO): Promise<void> {
    const ok = await confirmAction({
      title: 'Quitar ítem',
      message: `Se quita «${itemLabel(item)}» de la cuenta. Todavía no se envió a cocina.`,
      confirmLabel: 'Quitar ítem',
    })
    if (!ok) return
    setBusyItem(item.id)
    const res = await callApi<{ account: AccountDTO }>(`/api/restaurante/cuentas/${account.id}/items/${item.id}`, 'DELETE', { reason: 'Quitado por el mesonero' })
    setBusyItem(null)
    if (!res.ok) { toast(res.error, 'error'); return }
    setAccount(res.data.account)
    toast('Ítem quitado', 'success')
  }

  return (
    <div className={styles.root}>
      <header className={styles.top}>
        <div className={styles.topRow}>
          <Link href={salonHref(account.area_id)} className={styles.back} aria-label="Volver al salón"><ChevronLeft size={24} aria-hidden="true" /></Link>
          <h1 className={styles.title}>Mesa {account.table_label}<small>{account.area_name}</small></h1>
          <span className={`${styles.pill} ${pay ? styles.pillPay : ''}`}>{closed ? 'Cerrada' : pay ? 'Por cobrar' : 'Ocupada'}</span>
        </div>
        <ul className={styles.meta}>
          {account.guests !== null && <li>{account.guests} {account.guests === 1 ? 'comensal' : 'comensales'}</li>}
          <li>{elapsedLabel(account.opened_at)}</li>
          {account.waiter_name && <li>{account.waiter_name}</li>}
          {account.client_name && <li>{account.client_name}</li>}
          <li>{account.order_number}</li>
        </ul>
      </header>

      <div className={styles.body}>
        {!hasStations && drafts > 0 && (
          <section className={`${styles.card} ${styles.warn}`} role="alert" aria-label="Falta un punto de preparación">
            <p className={styles.emptyTitle}>Todavía no hay a dónde enviar. Crea un punto de preparación (Cocina, Barra…){isAdmin ? '' : '. Pídele a un administrador que lo cree.'}</p>
            {isAdmin && <Link href="/configuracion?tab=restaurante&sec=puntos" className={`${styles.btn} ${styles.btnPrimary}`}>Crear un punto de preparación</Link>}
          </section>
        )}
        {account.items.length === 0 && (
          <div className={`${styles.card} ${styles.empty}`}>
            <p className={styles.emptyTitle}>Esta mesa todavía no tiene pedidos</p>
            <p className={styles.tip}>Agrega lo que pidió el cliente, o cancela la mesa si se abrió por error.</p>
            <div className={styles.emptyActs}>
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={closed} onClick={() => setAdding(true)}>Agregar el primer plato</button>
              {canCancel && <button type="button" className={`${styles.btn} ${styles.btnDanger}`} disabled={closed} onClick={() => setCancelling(true)}>Cancelar esta mesa</button>}
            </div>
          </div>
        )}

        {courses.map(course => (
          <section key={course} className={styles.card} aria-label={`Curso ${course}`}>
            <h2 className={styles.course}>
              <span>Curso {course} · {COURSE_NAME[course] ?? ''}</span>
              <span>{account.items.filter(i => i.course === course && i.kds_status === 'draft').length > 0 ? 'sin enviar' : ''}</span>
            </h2>
            <ul className={styles.lines}>
              {account.items.filter(i => i.course === course).map(item => {
                const voided = item.kds_status === 'void'
                const m = money(item.subtotal_usd)
                return (
                  <li key={item.id} className={`${styles.line} ${voided ? styles.lineVoid : ''}`}>
                    <span className={styles.qty}>{qtyLabel(item.quantity)}×</span>
                    <div>
                      <div className={styles.nm}>{itemLabel(item)}</div>
                      {item.modifiers.length > 0 && <p className={styles.mod}>{item.modifiers.map(x => x.option).join(' · ')}</p>}
                      {item.note && <p className={styles.note}>{item.note}</p>}
                      <span className={`${styles.tag} ${voided ? styles.tagVoid : ''}`}>{voided ? `Anulado${item.void_reason ? ` · ${item.void_reason}` : ''}` : STATUS_LABEL[item.kds_status]}</span>
                      {item.kds_status === 'ready' && (
                        <div>
                          <button type="button" className={styles.remove} disabled={busyItem === item.id} onClick={() => { void serve(item) }}>Marcar servido</button>
                        </div>
                      )}
                      {isAdmin && !closed && account.sales.length === 0 && (item.kds_status === 'sent' || item.kds_status === 'preparing' || item.kds_status === 'ready') && (
                        <div>
                          {/* ui-ok: mismo botón de línea que «Quitar» (cuenta.module.css) */}
                          <button type="button" className={styles.remove} disabled={busyItem === item.id} onClick={() => setAnulando(item)} aria-label={`Anular ${itemLabel(item)}`} data-testid="anular-plato-abrir">
                            <Trash2 size={16} aria-hidden="true" />Anular
                          </button>
                        </div>
                      )}
                      {item.kds_status === 'draft' && (
                        <div>
                          <button type="button" className={styles.remove} disabled={busyItem === item.id} onClick={() => { void remove(item) }} aria-label={`Quitar ${itemLabel(item)}`}>
                            <Trash2 size={16} aria-hidden="true" />Quitar
                          </button>
                        </div>
                      )}
                    </div>
                    <div className={styles.amt}>{m.usd}<small>{m.bs}</small></div>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}

        <section className={styles.card} aria-label="Total de la cuenta">
          <div className={styles.tot}>
            <span>Total · {live.length} {live.length === 1 ? 'ítem' : 'ítems'}</span>
            <div className={styles.totAmt}>{formatUsd(account.total_usd)}<small>{formatBs(account.total_bs)}</small></div>
          </div>
        </section>
        {account.sales.length > 0 && (
          <section className={styles.card} aria-label="Cobros de la cuenta">
            <ul className={cobro.salesList}>
              {account.sales.map(s => (
                <li key={s.id} className={cobro.saleRow}>
                  <span>{s.ticket_number}</span>
                  <span className={s.status === 'paid' ? cobro.badgePaid : ''}>{s.status === 'paid' ? 'Pagada' : 'Pendiente'} · {formatUsd(s.total_usd)}{s.tip_usd > 0 ? ` · propina ${formatUsd(s.tip_usd)}` : ''}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <AccionesCuenta account={account} isAdmin={isAdmin} canCharge={canCharge} onCharge={() => setCharging(true)} canCancel={canCancel} onCancel={() => setCancelling(true)} onAccount={setAccount} />
        <p className={styles.tip}>Lo que ya se mandó a cocina solo lo puede anular un administrador.</p>
      </div>

      <div className={styles.bar}>
        <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={closed || account.sales.length > 0} onClick={() => setAdding(true)}>
          <Plus size={18} aria-hidden="true" />Agregar ítem
        </button>
        <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={drafts === 0 || sending || !hasStations} onClick={() => { void send() }}>
          <Send size={18} aria-hidden="true" />{drafts > 0 ? `Enviar a cocina (${drafts})` : 'Enviar a cocina'}
        </button>
      </div>

      {canCharge && <CobroMesa open={charging} account={account} isAdmin={isAdmin} onClose={() => setCharging(false)} onAccount={setAccount} />}

      <HelpButton module="restaurante" lifted />

      <CancelarMesa open={cancelling} account={account} onClose={() => setCancelling(false)} />

      <AnularPlato item={anulando} accountId={account.id} onClose={() => setAnulando(null)} onAccount={setAccount} />

      <SelectorProducto open={adding} accountId={account.id} onClose={() => setAdding(false)} onAdded={acc => { setAccount(acc); setAdding(false) }} />
    </div>
  )
}
