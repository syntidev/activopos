'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { draftToTicketState, firmaCuenta, ticketToApiItems } from '@/hooks/useDraftTabs'
import type { ApiDraft } from '@/hooks/useDraftTabs'
import { conTasa } from '@/lib/pos'
import type { TicketState } from '@/lib/pos'

/**
 * Cuentas del Modo mesero: las MISMAS del Modo Caja (borradores, GET/POST/PATCH /api/pos/drafts). Aquí no hay otro modelo:
 * la tableta lee la lista del salón, abre una cuenta con etiqueta y guarda sus líneas en el borrador; la caja las ve en su
 * ciclo de refresco. Lo que la tableta cambia se guarda solo (breve espera tras el último toque) y SIEMPRE antes de marchar
 * o pedir la cuenta.
 */

/** Cada cuánto la tableta relee el salón (cuentas nuevas de la caja u otro mesero, cobradas que salen). */
export const REFRESCO_MESERO_MS = 15_000
/** Espera tras el último toque antes de guardar la cuenta (varios toques seguidos = un solo guardado). */
const GUARDADO_MS = 600

export interface CuentaSalon {
  id:          string
  etiqueta:    string
  creada:      string | null
  abiertaPor:  { id: number; nombre: string; rol: string } | null
  pideCuenta:  string | null
  ticket:      TicketState
}

const aCuenta = (d: ApiDraft, rate: number): CuentaSalon => ({
  id:         String(d.id),
  etiqueta:   d.draft_label ?? '',
  creada:     d.created_at ?? null,
  abiertaPor: d.abierta_por ?? null,
  pideCuenta: d.pide_cuenta_at ?? null,
  ticket:     draftToTicketState(d, rate, 0),
})

interface Args {
  rate:      number
  /** La cuenta seleccionada ya no existe en el servidor (la caja la cobró o la anuló). */
  onCerrada: (etiqueta: string, id: string) => void
  onError:   (mensaje: string) => void
}

export interface CuentasMesero {
  cuentas:      CuentaSalon[]
  cargando:     boolean
  selId:        string | null
  ticket:       TicketState | null
  guardando:    boolean
  seleccionar:  (id: string | null) => Promise<void>
  crear:        (etiqueta: string) => Promise<boolean>
  mutar:        (fn: (t: TicketState) => TicketState) => void
  /** Guarda YA lo pendiente de la cuenta abierta (antes de marchar o pedir la cuenta). false = no se pudo. */
  guardarYa:    () => Promise<boolean>
  pedirCuenta:  (pide: boolean) => Promise<boolean>
  recargar:     () => Promise<void>
  /** Sube con cada lectura del salón: la pantalla relee entonces el estado de la comanda (la caja también marcha). */
  version:      number
}

export function useCuentasMesero({ rate, onCerrada, onError }: Args): CuentasMesero {
  const [lista, setLista] = useState<CuentaSalon[]>([])
  const [cargando, setCargando] = useState(true)
  const [selId, setSelId] = useState<string | null>(null)
  const [ticket, setTicket] = useState<TicketState | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [version, setVersion] = useState(0)

  // Estado vivo para temporizadores y respuestas que llegan tarde.
  const vivo = useRef({ selId, ticket, rate })
  vivo.current = { selId, ticket, rate }
  /** Firma de lo último guardado (o leído) de la cuenta abierta: distinta de la del ticket = hay cambios sin guardar. */
  const guardada = useRef<string>('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const enCurso = useRef<Promise<boolean> | null>(null)
  /** La próxima lectura reemplaza la cuenta abierta aunque haya cambios locales (tras un guardado rechazado). */
  const forzar = useRef(false)
  const recargarRef = useRef<() => Promise<void>>(async () => {})
  const avisos = useRef({ onCerrada, onError })
  avisos.current = { onCerrada, onError }

  const guardar = useCallback(async (): Promise<boolean> => {
    const { selId: id, ticket: t } = vivo.current
    if (!id || !t) return true
    const firma = firmaCuenta(t)
    if (firma === guardada.current) return true
    setGuardando(true)
    try {
      const res = await fetch(`/api/pos/drafts/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: ticketToApiItems(t), ...(t.notes ? { notes: t.notes } : {}) }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string }
        avisos.current.onError(body.error ?? 'No se pudo guardar la cuenta')
        // Rechazo de permiso (p. ej. bajar un plato ya marchado): la cuenta vuelve a lo que tiene el servidor.
        if (res.status === 403 && vivo.current.selId === id) { guardada.current = ''; forzar.current = true; void recargarRef.current() }
        return false
      }
      if (vivo.current.selId === id) guardada.current = firma
      return true
    } catch {
      avisos.current.onError('Sin conexión: la cuenta no se guardó. Revisa el wifi.')
      return false
    } finally {
      setGuardando(false)
    }
  }, [])

  const guardarYa = useCallback(async (): Promise<boolean> => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (enCurso.current) await enCurso.current
    const p = guardar()
    enCurso.current = p
    const ok = await p
    enCurso.current = null
    return ok
  }, [guardar])

  const recargar = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch('/api/pos/drafts', { cache: 'no-store' })
      if (!res.ok) return
      const drafts = ((await res.json()) as { drafts?: ApiDraft[] }).drafts ?? []
      const r = vivo.current.rate
      // Solo las cuentas con mesa o nombre: son las del salón (las mismas que la caja lista en "Abiertas").
      const nuevas = drafts.filter(d => d.draft_label).map(d => aCuenta(d, r))
      setLista(nuevas)
      const { selId: id, ticket: t } = vivo.current
      if (!id) return
      const remota = nuevas.find(c => c.id === id)
      if (!remota) {
        const etiqueta = lista.find(c => c.id === id)?.etiqueta ?? 'La cuenta'
        guardada.current = ''
        setSelId(null); setTicket(null)
        avisos.current.onCerrada(etiqueta, id)
        return
      }
      // La abierta toma lo del servidor solo si no hay cambios propios sin guardar (si los hay, el guardado manda), salvo que
      // un guardado acabe de ser rechazado: entonces vuelve a lo del servidor.
      const forzado = forzar.current
      forzar.current = false
      if (forzado && timer.current) { clearTimeout(timer.current); timer.current = null }
      const limpia = forzado || !t || firmaCuenta(t) === guardada.current
      const quieto = forzado || (!timer.current && !enCurso.current)
      if (limpia && quieto && (!t || firmaCuenta(remota.ticket) !== firmaCuenta(t))) {
        guardada.current = firmaCuenta(remota.ticket)
        setTicket(remota.ticket)
      }
    } catch { /* sin red: se queda lo último */ } finally {
      setCargando(false)
      setVersion(v => v + 1)
    }
  }, [lista])

  recargarRef.current = recargar
  useEffect(() => {
    void recargarRef.current()
    const t = setInterval(() => { void recargarRef.current() }, REFRESCO_MESERO_MS)
    const alVolver = (): void => { if (document.visibilityState === 'visible') void recargarRef.current() }
    document.addEventListener('visibilitychange', alVolver)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', alVolver) }
  }, [])

  const seleccionar = useCallback(async (id: string | null): Promise<void> => {
    if (id === vivo.current.selId) return
    await guardarYa()
    const c = id ? lista.find(x => x.id === id) : undefined
    guardada.current = c ? firmaCuenta(c.ticket) : ''
    setSelId(c ? c.id : null)
    setTicket(c ? c.ticket : null)
    // Se relee enseguida: la caja u otro mesero pudo cambiarla desde el último ciclo.
    if (c) setTimeout(() => { void recargarRef.current() }, 0)
  }, [guardarYa, lista])

  const crear = useCallback(async (etiqueta: string): Promise<boolean> => {
    await guardarYa()
    try {
      const res = await fetch('/api/pos/drafts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [], label: etiqueta }),
      })
      const body = await res.json().catch(() => ({})) as { draft?: ApiDraft; error?: string }
      if (!res.ok || !body.draft) { avisos.current.onError(body.error ?? 'No se pudo abrir la cuenta'); return false }
      const c = aCuenta(body.draft, vivo.current.rate)
      setLista(prev => [...prev.filter(x => x.id !== c.id), c])
      guardada.current = firmaCuenta(c.ticket)
      setSelId(c.id)
      setTicket(c.ticket)
      return true
    } catch {
      avisos.current.onError('Sin conexión: no se pudo abrir la cuenta')
      return false
    }
  }, [guardarYa])

  const mutar = useCallback((fn: (t: TicketState) => TicketState): void => {
    setTicket(prev => (prev ? fn(prev) : prev))
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { timer.current = null; void guardarYa() }, GUARDADO_MS)
  }, [guardarYa])

  const pedirCuenta = useCallback(async (pide: boolean): Promise<boolean> => {
    const id = vivo.current.selId
    if (!id || !(await guardarYa())) return false
    try {
      const res = await fetch(`/api/pos/cuentas/${id}/pedir-cuenta`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pide }),
      })
      const body = await res.json().catch(() => ({})) as { pide_cuenta_at?: string | null; error?: string }
      if (!res.ok) { avisos.current.onError(body.error ?? 'No se pudo pedir la cuenta'); return false }
      setLista(prev => prev.map(c => (c.id === id ? { ...c, pideCuenta: body.pide_cuenta_at ?? null } : c)))
      return true
    } catch {
      avisos.current.onError('Sin conexión: no se pudo pedir la cuenta')
      return false
    }
  }, [guardarYa])

  // La lista muestra la cuenta abierta con lo que hay en pantalla (total y platos al instante) y la tasa vigente.
  const cuentas = useMemo(
    () => lista.map(c => ({ ...c, ticket: c.id === selId && ticket ? ticket : conTasa(c.ticket, rate) })),
    [lista, selId, ticket, rate],
  )

  return {
    cuentas, cargando, selId, ticket: ticket ? conTasa(ticket, rate) : null, guardando,
    seleccionar, crear, mutar, guardarYa, pedirCuenta, recargar, version,
  }
}
