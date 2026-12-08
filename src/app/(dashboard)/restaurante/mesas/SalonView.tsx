'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { PencilRuler, Search, Settings2 } from 'lucide-react'
import { HelpButton } from '@/components/help/HelpButton'
import { useToast } from '@/components/ui'
import { callApi, reloadSalon } from '@/lib/restaurante-client'
import { confirmAction } from '@/context/ConfirmContext'
import { elapsedLabel, formatBs, formatUsd, isEmptyForLong, isListo, matchesTableSearch, searchTokens, statusLabel, tableWord } from '@/lib/restaurante'
import type { DiningTableDTO, SalonSnapshot, TableStatus } from '@/types/restaurante'
import { GuiaPrimerosPasos } from '../GuiaPrimerosPasos'
import { EditorPlano } from './EditorPlano'
import { MesaDetalle, type OpenAccountBody } from './MesaDetalle'
import { PlanoSalon, STATUS_TEXT } from './PlanoSalon'
import styles from './salon.module.css'

interface SalonViewProps {
  initial: SalonSnapshot
  isAdmin: boolean
  /** Quién puede atender mesas: admin y cajero escogen mesonero al abrir una cuenta. */
  waiters: ReadonlyArray<{ id: number; name: string }>
  currentUserId: number
  /** admin y cajero escogen mesonero; el mesonero siempre abre a su nombre. */
  canPickWaiter: boolean
  /** Área donde estaba la mesa al volver de una cuenta (?area=). */
  initialAreaId?: number | null
}

const LEGEND: readonly TableStatus[] = ['libre', 'ocupada', 'por_cobrar', 'reservada', 'por_limpiar']
const LEGEND_TEXT: Record<TableStatus, string> = { libre: 'Libre', ocupada: 'Ocupada', por_cobrar: 'Por cobrar', reservada: 'Reservada', por_limpiar: 'Por limpiar' }

function byLabel(a: DiningTableDTO, b: DiningTableDTO): number {
  return a.label.localeCompare(b.label, 'es', { numeric: true })
}

/** Salón en vivo: zonas, búsqueda, plano (escritorio) o fichas (móvil) y cola "Para hacer ahora". */
const TABLES_POLL_MS = 5_000

export function SalonView({ initial, isAdmin, waiters, currentUserId, canPickWaiter, initialAreaId = null }: SalonViewProps) {
  const { toast } = useToast()
  const router = useRouter()
  const [snap, setSnap] = useState<SalonSnapshot>(initial)
  const [areaId, setAreaId] = useState<number | null>(initialAreaId)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [detailId, setDetailId] = useState<number | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const areas = useMemo(() => snap.areas.filter(a => a.active), [snap.areas])
  const area = areas.find(a => a.id === areaId) ?? areas[0] ?? null
  const tokens = useMemo(() => searchTokens(query), [query])

  const liveTables = useMemo(() => {
    const ids = new Set(areas.map(a => a.id))
    return snap.tables.filter(t => t.active && ids.has(t.area_id)).sort(byLabel)
  }, [snap.tables, areas])

  const areaTables = useMemo(() => liveTables.filter(t => t.area_id === area?.id), [liveTables, area])
  const areaElements = useMemo(() => snap.elements.filter(e => e.area_id === area?.id), [snap.elements, area])
  const visibleTables = tokens.length ? areaTables.filter(t => matchesTableSearch(t, tokens)) : areaTables
  const dimmed = useMemo(
    () => (tokens.length ? new Set(areaTables.filter(t => !matchesTableSearch(t, tokens)).map(t => t.id)) : undefined),
    [areaTables, tokens],
  )

  const count = (s: TableStatus): number => liveTables.filter(t => t.status === s).length
  const queue = useMemo(
    () => [
      ...liveTables.filter(t => t.account_id !== null).sort((a, b) => (a.account_opened_at ?? '').localeCompare(b.account_opened_at ?? '')),
      ...liveTables.filter(t => t.account_id === null && t.status === 'reservada').sort((a, b) => (a.reserved_at ?? '').localeCompare(b.reserved_at ?? '')),
      ...liveTables.filter(t => t.account_id === null && t.status === 'por_limpiar'),
    ],
    [liveTables],
  )
  const detail = snap.tables.find(t => t.id === detailId) ?? null

  /* Sondeo de mesas cada 5 s (estado, totales y platos listos de cocina). En edición no: pisaría lo que se está moviendo. */
  useEffect(() => {
    if (editing) return
    const id = window.setInterval(() => {
      void callApi<{ tables: DiningTableDTO[] }>('/api/restaurante/mesas', 'GET').then(r => { if (r.ok) setSnap(prev => ({ ...prev, tables: r.data.tables })) })
    }, TABLES_POLL_MS)
    return () => window.clearInterval(id)
  }, [editing])

  /* Atajo "/": enfoca la búsqueda sin interferir cuando se escribe en un campo. */
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const el = e.target as HTMLElement | null
      if (e.key !== '/' || el?.closest('input, textarea, select, [contenteditable="true"]')) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const patchTable = useCallback(async (id: number, body: Record<string, unknown>): Promise<boolean> => {
    const res = await callApi<{ table: DiningTableDTO }>(`/api/restaurante/mesas/${id}`, 'PATCH', body)
    if (!res.ok) { toast(res.error, 'error'); return false }
    // El PATCH devuelve la mesa sin su cuenta: se conserva la que ya traíamos.
    setSnap(s => ({ ...s, tables: s.tables.map(t => (t.id === id ? { ...res.data.table, account_id: t.account_id, account_total_usd: t.account_total_usd, account_total_bs: t.account_total_bs, account_opened_at: t.account_opened_at, ready_items: t.ready_items, account_items: t.account_items } : t)) }))
    toast(`Mesa ${res.data.table.label} actualizada`, 'success')
    return true
  }, [toast])

  /** Mesa con cuenta → a la cuenta; mesa libre, reservada o por limpiar → formulario de apertura. */
  const pickTable = useCallback((id: number): void => {
    const t = snap.tables.find(x => x.id === id)
    if (!t) return
    if (t.account_id !== null) router.push(`/restaurante/cuenta/${t.account_id}`)
    else setDetailId(id)
  }, [snap.tables, router])

  const openAccount = useCallback(async (tableId: number, body: OpenAccountBody): Promise<boolean> => {
    const res = await callApi<{ account: { id: number } }>('/api/restaurante/cuentas', 'POST', { table_id: tableId, ...body })
    if (res.ok) {
      router.push(`/restaurante/cuenta/${res.data.account.id}`)
      return true
    }
    toast(res.error, 'error')
    // Otro dispositivo la abrió primero: se vuelve a leer el salón y la mesa pasa a ocupada.
    const again = await reloadSalon()
    if (again.ok) setSnap(again.data)
    return false
  }, [router, toast])

  /** Mesa abierta sin pedidos: se cancela desde la cola, sin entrar a la cuenta. */
  const cancelEmpty = useCallback(async (t: DiningTableDTO): Promise<void> => {
    if (t.account_id === null) return
    const ok = await confirmAction({ title: `Cancelar la mesa ${t.label}`, message: 'Esta mesa se cancela y queda libre. No se cobra nada.', confirmLabel: 'Sí, cancelar mesa' })
    if (!ok) return
    const res = await callApi<{ ok: true }>(`/api/restaurante/cuentas/${t.account_id}/cancelar`, 'POST', {})
    if (!res.ok) { toast(res.error, 'error'); return }
    toast(`Mesa ${t.label} cancelada`, 'success')
    const again = await reloadSalon()
    if (again.ok) setSnap(again.data)
  }, [toast])

  const afterSave = useCallback(async (): Promise<void> => {
    const res = await reloadSalon()
    if (!res.ok) { toast(res.error, 'error'); return }
    setSnap(res.data)
    setDirty(false)
    setEditing(false)
    toast('Plano guardado', 'success')
  }, [toast])

  function areaCount(id: number, total: number): number {
    return tokens.length ? liveTables.filter(t => t.area_id === id && matchesTableSearch(t, tokens)).length : total
  }

  if (areas.length === 0) {
    return (
      <div className={styles.root}>
        <h1 className={styles.title}>Salón</h1>
        {isAdmin && <GuiaPrimerosPasos />}
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>Todavía no hay mesas</p>
          <p className={styles.emptyText}>{isAdmin ? 'Crea tu primera área (Salón, Terraza, Barra…) y sus mesas.' : 'Pídele a un administrador que cree las áreas y las mesas del local.'}</p>
          {isAdmin && <Link href="/configuracion?tab=restaurante&sec=salon" className={`${styles.btn} ${styles.btnPrimary}`}>Crear áreas y mesas</Link>}
        </div>
        <HelpButton module="restaurante" />
      </div>
    )
  }

  return (
    <div className={styles.root}>
      <header className={styles.head}>
        <h1 className={styles.title}>{editing ? 'Editar plano' : 'Salón'}</h1>
        <div className={styles.zones} role="tablist" aria-label="Áreas del salón">
          {areas.map(a => (
            <button
              key={a.id} type="button" role="tab" aria-selected={a.id === area?.id}
              className={`${styles.zone} ${a.id === area?.id ? styles.zoneOn : ''}`}
              disabled={editing && dirty && a.id !== area?.id}
              title={editing && dirty ? 'Guarda o descarta el plano antes de cambiar de área' : undefined}
              onClick={() => setAreaId(a.id)}
            >
              {a.name}<span className={styles.zoneCount}>{areaCount(a.id, a.table_count)}</span>
            </button>
          ))}
        </div>
        {!editing && (
          <label className={styles.search}>
            <Search size={16} aria-hidden="true" />
            <input
              ref={searchRef} type="search" value={query} onChange={e => setQuery(e.target.value)}
              placeholder="Buscar mesa, cliente o cuenta" aria-label="Buscar mesa" maxLength={60} autoComplete="off"
            />
            <kbd className={styles.kbd} aria-hidden="true">/</kbd>
          </label>
        )}
        <div className={styles.actions}>
          {isAdmin && !editing && (
            <button type="button" className={styles.btn} onClick={() => setEditing(true)}>
              <PencilRuler size={16} aria-hidden="true" />Editar plano
            </button>
          )}
          {isAdmin && (
            <Link href="/configuracion?tab=restaurante" className={styles.btn}><Settings2 size={16} aria-hidden="true" />Configurar</Link>
          )}
        </div>
      </header>

      {isAdmin && !editing && <GuiaPrimerosPasos />}

      {editing && area ? (
        <EditorPlano
          key={area.id} area={area}
          tables={snap.tables.filter(t => t.area_id === area.id)}
          elements={areaElements}
          onDirtyChange={setDirty}
          onDiscard={() => { setDirty(false); setEditing(false) }}
          onSaved={afterSave}
        />
      ) : (
        <>
          <ul className={styles.strip} aria-label="Resumen del salón">
            <li className={styles.stat}><b>{count('ocupada') + count('por_cobrar')}/{liveTables.length}</b>ocupadas</li>
            <li className={`${styles.stat} ${count('por_cobrar') > 0 ? styles.statWarn : ''}`}><b>{count('por_cobrar')}</b>por cobrar</li>
            <li className={styles.stat}><b>{count('reservada')}</b>reservadas</li>
            <li className={styles.stat}><b>{count('por_limpiar')}</b>por limpiar</li>
          </ul>

          <div className={styles.board}>
            <section className={styles.planCard} aria-label={`Plano de ${area?.name ?? 'salón'}`}>
              {areaTables.length === 0 && areaElements.length === 0 ? (
                <div className={styles.empty}>
                  <p className={styles.emptyTitle}>{area?.name} todavía no tiene mesas</p>
                  <p className={styles.emptyText}>{isAdmin ? 'Créalas de una vez desde Configurar y luego acomódalas en el plano.' : 'Pídele a un administrador que cree las mesas de esta área.'}</p>
                  {isAdmin && <Link href="/configuracion?tab=restaurante&sec=salon" className={`${styles.btn} ${styles.btnPrimary}`}>Crear mesas</Link>}
                </div>
              ) : (
                <>
                  <div className={styles.planWide}>
                    <PlanoSalon
                      label={`Plano de ${area?.name ?? 'salón'}`} tables={areaTables} elements={areaElements} dimmed={dimmed}
                      onPick={(kind, id) => { if (kind === 'table') pickTable(id) }}
                    />
                  </div>
                  <ul className={styles.tiles} aria-label={`Mesas de ${area?.name ?? 'salón'}`}>
                    {visibleTables.map(t => (
                      <li key={t.id}>
                        <button
                          type="button" className={`${styles.tile} ${styles[`tile_${isListo(t) ? 'listo' : t.status}`]}`} onClick={() => pickTable(t.id)}
                          aria-label={`Mesa ${t.label}, ${t.capacity} ${t.capacity === 1 ? 'persona' : 'personas'}, ${isListo(t) ? 'con platos listos' : STATUS_TEXT[t.status]}`}
                        >
                          <span className={styles.tileNum}>{t.label}</span>
                          <span className={styles.tileWord}>{tableWord(t)}</span>
                          <span className={styles.tileSub}>{statusLabel(t.status, t)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {tokens.length > 0 && visibleTables.length === 0 && (
                    <div className={styles.empty}>
                      <p className={styles.emptyText}>Ninguna mesa coincide con “{query.trim()}”.</p>
                      <button type="button" className={styles.btn} onClick={() => setQuery('')}>Quitar la búsqueda</button>
                    </div>
                  )}
                </>
              )}
              <ul className={styles.legend} aria-label="Leyenda de estados">
                {LEGEND.map(s => (
                  <li key={s}><i className={`${styles.sw} ${styles[`sw_${s}`]}`} aria-hidden="true" />{LEGEND_TEXT[s]}</li>
                ))}
                <li><i className={`${styles.sw} ${styles.sw_listo}`} aria-hidden="true" />Con platos listos</li>
              </ul>
            </section>

            <aside className={styles.queue} aria-labelledby="rs-cola">
              <h2 id="rs-cola" className={styles.qHead}>Para hacer ahora</h2>
              {queue.length === 0 && <p className={styles.emptyText}>No hay mesas abiertas. Toca una mesa libre para abrir su cuenta.</p>}
              {queue.map(t => (
                <div key={t.id} className={`${styles.act} ${styles[`act_${t.status}`]}`}>
                  <span className={styles.actTag}>{t.label}</span>
                  <div className={styles.actText}>
                    <p className={styles.actTitle}>
                      {t.account_id !== null ? (isEmptyForLong(t) ? 'Sin pedidos' : 'Cuenta abierta') : t.status === 'por_limpiar' ? (t.unbilled_alert ? 'Limpiar mesa · revisar cobro' : 'Limpiar mesa') : `Reservada · ${t.reserved_for ?? ''}`}
                    </p>
                    <p className={styles.actSub}>
                      {t.area_name}
                      {t.account_id !== null ? ` · ${elapsedLabel(t.account_opened_at)}` : t.status === 'reservada' ? ` · ${statusLabel('reservada', t)}` : t.unbilled_alert ? ' · la cuenta cerrada tiene ítems sin cobrar' : ''}
                    </p>
                    {t.account_id !== null && t.account_total_usd !== null && t.account_total_bs !== null && (
                      <p className={styles.actMoney}>{formatUsd(t.account_total_usd)}<small>{formatBs(t.account_total_bs)}</small></p>
                    )}
                  </div>
                  {t.account_id !== null
                    ? (
                      <div className={styles.actBtns}>
                        <button type="button" className={styles.actGo} onClick={() => pickTable(t.id)}>Abrir</button>
                        {isEmptyForLong(t) && <button type="button" className={`${styles.actGo} ${styles.actGoDanger}`} onClick={() => { void cancelEmpty(t) }}>Cancelar</button>}
                      </div>
                    )
                    : t.status === 'por_limpiar'
                      ? <button type="button" className={styles.actGo} onClick={() => patchTable(t.id, { cleaning_pending: false })}>Lista</button>
                      : <button type="button" className={styles.actGo} onClick={() => setDetailId(t.id)}>Ver</button>}
                </div>
              ))}
            </aside>
          </div>
        </>
      )}

      <HelpButton module="restaurante" />
      <MesaDetalle
        key={detail?.id ?? 'none'} table={detail} onClose={() => setDetailId(null)} onPatch={patchTable}
        waiters={waiters} currentUserId={currentUserId} canPickWaiter={canPickWaiter} onOpenAccount={openAccount}
      />
    </div>
  )
}
