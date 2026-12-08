'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Volume2 } from 'lucide-react'
import { HelpButton } from '@/components/help/HelpButton'
import { useToast, ToastProvider } from '@/components/ui/Toast'
import { playBeep } from '@/lib/audio'
import { callApi } from '@/lib/restaurante-client'
import { pickSpanishVoice, speak, spokenTicket, voiceSupported } from '@/lib/voz'
import type { KdsBoardDTO, KdsItemDTO, KdsTicketDTO, StationDTO } from '@/types/restaurante'
import { columnOf, clock, liveItems, shownMs, type Action, type Column, type TicketProps } from './comanda'
import { TicketVisual } from './TicketVisual'
import styles from './estacion.module.css'

/* ── Constantes ── */

const POLL_MS = 3_000
const TICK_MS = 1_000
const QUEUE_MAX = 20
const STALE_AFTER_S = 10
const BEEP_HZ = 880
const BEEP_MS = 180
const SOUND_KEY = 'rs-kds-sound'
const OFFLINE_PREFIX = 'Sin conexión'
/** Si el equipo no entrega su lista de voces en este tiempo, se avisa que no habla. */
const VOICES_WAIT_MS = 2_500
const VOICE_ON_TEXT = 'Voz activada'

type Outcome = 'ok' | 'stale' | 'offline' | 'error'
interface QueuedAction { itemId: number; action: Action }
type VoiceState = 'cargando' | 'si' | 'no'

const COLUMN_LABEL: Record<Column, string> = { nuevas: 'Nuevas', prep: 'En preparación', atrasadas: 'Atrasadas', listas: 'Listas' }
const COLUMNS: readonly Column[] = ['nuevas', 'prep', 'atrasadas', 'listas']
type MobileTab = 'nuevas' | 'prep' | 'listas'
const MOBILE_TABS: ReadonlyArray<{ id: MobileTab; label: string }> = [{ id: 'nuevas', label: 'Nuevas' }, { id: 'prep', label: 'Prep.' }, { id: 'listas', label: 'Listas' }]
const EMPTY_TEXT: Record<Column, string> = { nuevas: 'Sin comandas nuevas', prep: 'Nada en preparación', atrasadas: '', listas: 'Nada listo todavía' }

/* ── Helpers puros ── */

const tabOf = (c: Column): MobileTab => (c === 'atrasadas' ? 'prep' : c)

function matches(t: KdsTicketDTO, q: string): boolean {
  if (q === '') return true
  return (t.table_label ?? '').toLowerCase().includes(q) || t.items.some(i => i.product_name.toLowerCase().includes(q))
}

const ticketKey = (t: KdsTicketDTO): string => `${t.order_id}:${t.station_id}`

/* ── Comanda de texto ── */

function Ticket({ ticket, column, station, now, queued, dispatch, canRepeat, onAct, onFire, onRepeat }: TicketProps) {
  const ms = shownMs(ticket, column, now)
  const warn = station !== undefined && column !== 'listas' && ms >= station.warn_min * 60_000
  const cls = [styles.tk, column === 'atrasadas' ? styles.late : warn ? styles.warn : '', column === 'listas' ? styles.done : ''].filter(Boolean).join(' ')
  const startable = ticket.items.find(i => i.status === 'sent' && !i.held)
  const preparing = ticket.items.find(i => i.status === 'preparing')
  const voided = ticket.items.find(i => i.status === 'void')
  const readyOne = ticket.items.find(i => i.status === 'ready')
  const heldCourses = Array.from(new Set(ticket.items.filter(i => i.held).map(i => i.course))).sort()
  const who = [ticket.waiter_name, `curso ${Math.min(...ticket.items.map(i => i.course))}`].filter(Boolean).join(' · ')

  return (
    <article className={cls} aria-label={`Comanda ${ticket.table_label ?? ticket.order_number}`}>
      <div className={styles.th}>
        <div>
          <div className={styles.mesa}>{ticket.table_label ?? ticket.order_number}</div>
          <div className={styles.who}>{who}{ticket.area_name ? ` · ${ticket.area_name}` : ''}</div>
        </div>
        {queued ? <span className={styles.queued}>EN COLA</span> : <div className={styles.tm}>{clock(ms)}</div>}
      </div>
      <ul className={styles.items}>
        {ticket.items.map(i => (
          <li key={i.id} className={[styles.item, i.held ? styles.hold : '', i.status === 'void' ? styles.voided : '', i.status === 'ready' && column !== 'listas' ? styles.itemReady : ''].filter(Boolean).join(' ')}>
            <b>{i.quantity}</b>
            <span>{i.product_name}</span>
            {i.modifiers.length > 0 && <em>{i.modifiers.map(m => m.option).join(' · ')}</em>}
            {i.note && <em>{i.note}</em>}
            {i.held && <em>espera curso {i.course - 1}</em>}
            {i.status === 'void' && <em>anulado{i.void_reason ? `: ${i.void_reason}` : ''}</em>}
            {i.status === 'ready' && column !== 'listas' && <em>listo</em>}
          </li>
        ))}
        {heldCourses.map(c => (
          <li key={`fire-${c}`} className={styles.item}>
            <button type="button" className={styles.fire} onClick={() => onFire(ticket.order_id, c)}>DISPARAR CURSO {c}</button>
          </li>
        ))}
      </ul>

      {column === 'listas' ? (
        <>
          {!dispatch && <p className={styles.notified}>Avisado al mesonero</p>}
          <div className={styles.actions}>
            {dispatch && readyOne && <button type="button" className={styles.bump} onClick={() => onAct(readyOne, 'entregado')}>Entregado</button>}
            {readyOne && <button type="button" className={`${styles.bump} ${styles.bumpGhost}`} onClick={() => onAct(readyOne, 'deshacer')}>Deshacer</button>}
            {canRepeat && <button type="button" className={`${styles.bump} ${styles.bumpGhost} ${styles.bumpSide}`} onClick={() => onRepeat(ticket)}>Repetir</button>}
          </div>
        </>
      ) : (
        <div className={styles.actions}>
          {startable && <button type="button" className={`${styles.bump} ${preparing ? '' : styles.bumpGhost}`} onClick={() => onAct(startable, 'iniciar')}>Empezar</button>}
          {preparing && <button type="button" className={styles.bump} onClick={() => onAct(preparing, 'listo')}>Listo</button>}
          {preparing && !startable && <button type="button" className={`${styles.bump} ${styles.bumpGhost} ${styles.bumpSide}`} onClick={() => onAct(preparing, 'deshacer')}>Deshacer</button>}
          {voided && <button type="button" className={`${styles.bump} ${styles.bumpGhost} ${styles.bumpSide}`} onClick={() => onAct(voided, 'visto')}>Visto</button>}
          {canRepeat && <button type="button" className={`${styles.bump} ${styles.bumpGhost} ${styles.bumpSide}`} onClick={() => onRepeat(ticket)}>Repetir</button>}
        </div>
      )}
    </article>
  )
}

/* ── Tablero ── */

interface Props {
  isAdmin: boolean
  /** Despacho (caja): todas las comandas de todos los puntos, con "Listo" y "Entregado". */
  dispatch?: boolean
}

function Board({ isAdmin, dispatch = false }: Props) {
  const { toast } = useToast()
  const [stations, setStations] = useState<StationDTO[]>([])
  const [tickets, setTickets] = useState<KdsTicketDTO[]>([])
  const [sel, setSel] = useState<number | 'todas' | null>(dispatch ? 'todas' : null)
  const [tab, setTab] = useState<MobileTab>('nuevas')
  const [query, setQuery] = useState('')
  const [sound, setSound] = useState(false)
  const [audioOn, setAudioOn] = useState(false)
  const [voiceState, setVoiceState] = useState<VoiceState>('cargando')
  const [online, setOnline] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [lastOk, setLastOk] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [queue, setQueue] = useState<QueuedAction[]>([])

  const cursor = useRef<string | null>(null)
  const known = useRef<Set<string> | null>(null)
  const knownItems = useRef<Set<number> | null>(null)
  const ticketsRef = useRef<KdsTicketDTO[]>([])
  const selRef = useRef<number | 'todas' | null>(dispatch ? 'todas' : null)
  const soundRef = useRef(false)
  const audioRef = useRef(false)
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null)
  const queueRef = useRef<QueuedAction[]>([])
  const inFlight = useRef(false)

  useEffect(() => {
    try { if (window.localStorage.getItem(SOUND_KEY) === '1') { setSound(true); soundRef.current = true } } catch { /* sin almacenamiento: queda apagado */ }
  }, [])

  // Voces del equipo: llegan de forma asíncrona. Si en un rato no hay ninguna en español, se avisa en pantalla.
  useEffect(() => {
    if (!voiceSupported()) { setVoiceState('no'); return }
    const load = () => {
      const list = window.speechSynthesis.getVoices()
      if (list.length === 0) return
      voiceRef.current = pickSpanishVoice(list)
      setVoiceState(voiceRef.current ? 'si' : 'no')
    }
    load()
    window.speechSynthesis.addEventListener('voiceschanged', load)
    const wait = window.setTimeout(() => setVoiceState(v => (v === 'cargando' ? 'no' : v)), VOICES_WAIT_MS)
    return () => { window.speechSynthesis.removeEventListener('voiceschanged', load); window.clearTimeout(wait) }
  }, [])

  const setQueueBoth = (next: QueuedAction[]) => { queueRef.current = next; setQueue(next) }

  const sendAction = useCallback(async (q: QueuedAction): Promise<Outcome> => {
    const r = await callApi<{ ok: true }>(`/api/restaurante/kds/items/${q.itemId}`, 'PATCH', { action: q.action, scope: 'comanda' })
    if (r.ok) return 'ok'
    if (r.error.startsWith(OFFLINE_PREFIX)) return 'offline'
    if (r.error.includes('ya cambió')) return 'stale'
    toast(r.error, 'error')
    return 'error'
  }, [toast])

  const poll = useCallback(async (full: boolean) => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      // Primero vacía la cola de lo hecho sin conexión, en orden; se detiene en el primer fallo de red.
      while (queueRef.current.length > 0) {
        const res = await sendAction(queueRef.current[0])
        if (res === 'offline') break
        setQueueBoth(queueRef.current.slice(1))
        if (res === 'stale') toast('Otra pantalla ya había cambiado esa comanda', 'info')
      }
      const since = !full && cursor.current ? `&since=${encodeURIComponent(cursor.current)}` : ''
      const r = await callApi<KdsBoardDTO>(`/api/restaurante/kds?station=todas${since}`, 'GET')
      if (!r.ok) {
        if (r.error.startsWith(OFFLINE_PREFIX)) setOnline(false)
        else toast(r.error, 'error')
        return
      }
      const b = r.data
      if (b.refresh_full) { cursor.current = null; window.setTimeout(() => void poll(true), 0); return } // demasiados cambios: tablero completo
      cursor.current = b.server_time
      setOnline(true); setLastOk(Date.now()); setLoaded(true); setStations(b.stations)
      if (selRef.current === null) selRef.current = b.stations[0]?.id ?? 'todas'
      setSel(cur => cur ?? (b.stations[0]?.id ?? 'todas'))

      const prev = ticketsRef.current
      const changed = b.changed
      const next = changed === null ? b.tickets : [...prev.filter(t => !changed.includes(t.order_id)), ...b.tickets]
      ticketsRef.current = next
      setTickets(next)

      const keys = new Set(next.map(ticketKey))
      const fresh = known.current !== null && next.some(t => !known.current?.has(ticketKey(t)) && t.items.some(i => i.status === 'sent'))
      known.current = keys

      // Voz: solo en un punto con voz y mirando ESE punto (en "Todas" / Despacho no habla). Dice solo lo que llegó nuevo, una vez.
      const here = selRef.current
      const speaking = typeof here === 'number' && audioRef.current && b.stations.some(s => s.id === here && s.voice_enabled)
      const seen = knownItems.current
      knownItems.current = new Set(next.flatMap(t => t.items.filter(i => !i.held).map(i => i.id)))
      if (speaking && seen !== null) {
        for (const t of next) {
          if (t.station_id !== here) continue
          const arrived = t.items.filter(i => i.status === 'sent' && !i.held && !seen.has(i.id))
          if (arrived.length > 0) speak(spokenTicket(t, arrived), voiceRef.current)
        }
      }
      if (fresh && soundRef.current && !speaking) playBeep(BEEP_HZ, BEEP_MS)
    } finally {
      inFlight.current = false
    }
  }, [sendAction, toast])

  // Sondeo cada 3 s (solo lo que cambió, por cursor); el reloj de las comandas corre cada segundo sin red.
  useEffect(() => {
    void poll(true)
    const p = window.setInterval(() => void poll(false), POLL_MS)
    const t = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => { window.clearInterval(p); window.clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- el intervalo se arma una vez; poll solo lee refs y setters estables
  }, [])

  const choose = (next: number | 'todas') => { selRef.current = next; setSel(next) }

  const toggleSound = () => {
    const next = !sound
    setSound(next); soundRef.current = next
    try { window.localStorage.setItem(SOUND_KEY, next ? '1' : '0') } catch { /* sin almacenamiento */ }
    if (next) playBeep(BEEP_HZ, BEEP_MS) // también desbloquea el audio del navegador
  }

  /** El navegador solo deja sonar tras un toque: este toque enciende el sonido y la voz. */
  const activateAudio = () => {
    audioRef.current = true; setAudioOn(true)
    soundRef.current = true; setSound(true)
    try { window.localStorage.setItem(SOUND_KEY, '1') } catch { /* sin almacenamiento */ }
    playBeep(BEEP_HZ, BEEP_MS)
    speak(VOICE_ON_TEXT, voiceRef.current)
  }

  const act = useCallback(async (item: KdsItemDTO, action: Action) => {
    const q: QueuedAction = { itemId: item.id, action }
    const res = await sendAction(q)
    if (res === 'offline') {
      if (queueRef.current.length >= QUEUE_MAX) { toast('Cola llena: espera a recuperar la conexión', 'error'); return }
      setQueueBoth([...queueRef.current, q]); setOnline(false)
      return
    }
    if (res === 'stale') toast('Otra pantalla ya había cambiado esa comanda', 'info')
    void poll(false)
  }, [poll, sendAction, toast])

  /** "Listo" de un solo toque (modo visual): empieza lo que falte y lo termina. Reutiliza las mismas acciones, en el mismo orden. */
  const finish = useCallback(async (t: KdsTicketDTO) => {
    const start = t.items.find(i => i.status === 'sent' && !i.held)
    const prep = t.items.find(i => i.status === 'preparing')
    if (start) await act(start, 'iniciar')
    const any = start ?? prep
    if (any) await act(any, 'listo')
  }, [act])

  const fire = useCallback(async (orderId: number, course: number) => {
    const r = await callApi<{ ok: true }>('/api/restaurante/kds/disparar', 'POST', { order_id: orderId, course })
    if (!r.ok) toast(r.error, 'error')
    void poll(false)
  }, [poll, toast])

  const repeat = useCallback((t: KdsTicketDTO) => {
    if (!speak(spokenTicket(t, liveItems(t)), voiceRef.current)) toast('Este equipo no tiene voz', 'error')
  }, [toast])

  const stationById = useMemo(() => new Map(stations.map(s => [s.id, s])), [stations])
  const q = query.trim().toLowerCase()
  const queuedItems = useMemo(() => new Set(queue.map(x => x.itemId)), [queue])
  const grouped = useMemo(() => {
    const g: Record<Column, KdsTicketDTO[]> = { nuevas: [], prep: [], atrasadas: [], listas: [] }
    for (const t of tickets) {
      if (typeof sel === 'number' && t.station_id !== sel) continue
      if (matches(t, q)) g[columnOf(t, stationById.get(t.station_id), now)].push(t)
    }
    return g
  }, [tickets, sel, q, stationById, now])

  const secsAgo = lastOk === null ? 0 : Math.max(0, Math.round((now - lastOk) / 1000))
  const stale = !online || secsAgo > STALE_AFTER_S
  const current = typeof sel === 'number' ? stationById.get(sel) : undefined
  const total = stations.reduce((n, s) => n + (s.open_tickets ?? 0), 0)
  const talks = current?.voice_enabled === true
  const noVoice = talks && voiceState === 'no'

  if (loaded && stations.length === 0) {
    return (
      <section className={styles.root} aria-label="KDS">
        <div className={styles.empty}>
          <b>Todavía no hay puntos de preparación</b>
          {isAdmin ? 'Crea el primero (Cocina, Barra…) para que los pedidos lleguen a esta pantalla.' : 'Pídele a un administrador que te asigne un punto de preparación.'}
          {isAdmin && <Link className={styles.chip} href="/configuracion?tab=restaurante&sec=puntos">Crear un punto de preparación</Link>}
        </div>
        <HelpButton module="kds" />
      </section>
    )
  }

  return (
    <section className={styles.root} aria-label={dispatch ? 'Despacho' : 'Pantalla de cocina'}>
      {talks && !audioOn && (
        <div className={styles.unlock} role="dialog" aria-label="Activar sonido y voz">
          <button type="button" className={styles.unlockBtn} onClick={activateAudio}>
            <Volume2 size={72} aria-hidden="true" />
            Toca para activar el sonido y la voz
          </button>
          {noVoice && <p className={styles.voiceWarn} role="alert">Este equipo no tiene voz en español. La pantalla funciona, pero no va a hablar. Instala una voz en español en los ajustes de idioma del equipo.</p>}
        </div>
      )}
      {!online && <div className={styles.offline} role="alert">SIN CONEXIÓN · reintentando{queue.length > 0 ? ` · ${queue.length} ${queue.length === 1 ? 'acción' : 'acciones'} en cola` : ''}</div>}
      {noVoice && audioOn && <div className={styles.offline} role="alert">Este equipo no tiene voz en español: la pantalla no va a hablar.</div>}
      <div className={styles.bar}>
        <h2 className={styles.title}>{dispatch ? 'Despacho' : current?.name ?? 'Cocina'}</h2>
        {stations.map(s => (
          <button key={s.id} type="button" className={`${styles.chip} ${sel === s.id ? styles.chipOn : ''}`} aria-pressed={sel === s.id} onClick={() => choose(s.id)}>
            {s.name}<span className={styles.chipCount}>{s.open_tickets ?? 0}</span>
          </button>
        ))}
        {stations.length > 1 && (
          <button type="button" className={`${styles.chip} ${sel === 'todas' ? styles.chipOn : ''}`} aria-pressed={sel === 'todas'} onClick={() => choose('todas')}>
            Todas<span className={styles.chipCount}>{total}</span>
          </button>
        )}
        <input className={styles.search} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Mesa o producto…" aria-label="Buscar mesa o producto" />
        <button type="button" className={`${styles.chip} ${styles.sound}`} aria-pressed={sound} onClick={toggleSound}>SONIDO {sound ? 'ON' : 'OFF'}</button>
        <span className={`${styles.live} ${stale ? styles.liveStale : ''}`} role="status">{stale ? '' : 'EN VIVO · '}hace {secsAgo} s</span>
        {isAdmin && !dispatch && <Link className={styles.chip} href="/kds?vista=despacho">Despacho</Link>}
        {isAdmin && dispatch && <Link className={styles.chip} href="/kds">Cocina</Link>}
        {isAdmin && <Link className={styles.chip} href="/kds?vista=pedidos">Pedidos normales</Link>}
      </div>

      <div className={styles.mobileTabs} role="tablist" aria-label="Estado de las comandas">
        {MOBILE_TABS.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`${styles.chip} ${tab === t.id ? styles.chipOn : ''}`} onClick={() => setTab(t.id)}>
            {t.label}<span className={styles.chipCount}>{t.id === 'prep' ? grouped.prep.length + grouped.atrasadas.length : grouped[t.id].length}</span>
          </button>
        ))}
      </div>

      <div className={styles.board}>
        {COLUMNS.map(c => (
          <div key={c} className={tabOf(c) === tab ? '' : styles.colHidden}>
            <div className={styles.colHead}>{COLUMN_LABEL[c]} · {grouped[c].length}</div>
            <div className={styles.col}>
              {grouped[c].length === 0 && c !== 'atrasadas' && <div className={styles.empty}><b>{EMPTY_TEXT[c]}</b></div>}
              {grouped[c].map(t => {
                const st = stationById.get(t.station_id)
                const props: TicketProps = {
                  ticket: t, column: c, station: st, now, dispatch,
                  queued: t.items.some(i => queuedItems.has(i.id)),
                  canRepeat: !dispatch && st?.voice_enabled === true && voiceState === 'si' && sel === t.station_id,
                  onAct: (i, a) => void act(i, a), onFire: (o, k) => void fire(o, k), onFinish: x => void finish(x), onRepeat: repeat,
                }
                return st?.display_mode === 'visual' ? <TicketVisual key={ticketKey(t)} {...props} /> : <Ticket key={ticketKey(t)} {...props} />
              })}
            </div>
          </div>
        ))}
      </div>

      <HelpButton module="kds" />
      {current && <div className={styles.foot}><span>{current.name}: aviso amarillo a los {current.warn_min} min · aviso rojo a los {current.critical_min} min</span></div>}
    </section>
  )
}

export function EstacionKds(props: Props) {
  return <ToastProvider><Board {...props} /></ToastProvider>
}
