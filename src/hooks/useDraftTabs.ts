'use client'

import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { esPrecioManual, limpiarTicket, conTasa } from '@/lib/pos'
import type { TicketState, TicketItem, PriceMode, PriceSource } from '@/lib/pos'
import type { SaleMode } from '@/types/products'
import type { FinancingColumns } from '@/types/financing'
import { financingFromColumns } from '@/lib/financing-ui'

export interface DraftTab {
  id:       string   // DB Sale.id as string, or 'local-{ts}' when API unavailable
  label:    string
  snapshot: TicketState
  /** true = la etiqueta la puso una persona (draft_label); false = el "Ticket N" por defecto. Lo usa el Modo Caja. */
  named?:     boolean
  /** Apertura de la cuenta (ISO). Lo usa el Modo Caja para el envejecimiento. */
  createdAt?: string
}

export interface CloseTabResult {
  newTicket: TicketState
  switched:  boolean
}

// ── API response shapes ────────────────────────────────────────────────────

interface ApiDraftItem {
  id?:                number
  product_id:         number
  product_name:       string
  sale_mode:          string
  unit_label:         string
  quantity:           number
  price_per_unit_usd: number
  subtotal_usd:       number
  subtotal_bs:        number
  rate_used:          number
  discount_usd:       number
  variant_id?:        number | null
  price_source?:      PriceSource | null
}

export interface ApiDraft extends FinancingColumns {
  id:           number
  ticket_number:string
  notes:        string | null
  draft_label:  string | null
  client_id:    number | null
  client_name:  string | null
  client_phone: string | null
  created_at?:  string
  price_mode?:  PriceMode
  items:        ApiDraftItem[]
}

// ── Converters ────────────────────────────────────────────────────────────

function draftToTicketState(draft: ApiDraft, rate: number, ivaPct: number): TicketState {
  return {
    items: draft.items.map((item): TicketItem => ({
      product_id:         item.product_id,
      product_name:       item.product_name,
      sale_mode:          item.sale_mode as SaleMode,
      unit_label:         item.unit_label,
      quantity:           Number(item.quantity),
      price_per_unit_usd: Number(item.price_per_unit_usd),
      cost_per_unit_usd:  0,
      subtotal_usd:       Number(item.subtotal_usd),
      subtotal_bs:        Number(item.subtotal_bs),
      rate_used:          Number(item.rate_used),
      discount_usd:       Number(item.discount_usd),
      variant_id:         item.variant_id ?? undefined,
      variant_label:      '',
      precio_extra_usd:   0,
      price_source:       item.price_source ?? undefined,
    })),
    // El draft guarda el cliente (una cotización convertida lo trae desde
    // quotations/[id]/convert). Descartarlo obligaba al cajero a volver a
    // elegirlo, y una venta a crédito sin cliente no se puede cobrar.
    client_id:           draft.client_id,
    client_name:         draft.client_name ?? '',
    client_phone:        draft.client_phone ?? '',
    notes:               draft.notes ?? '',
    discount_global_pct: 0,
    cargo_global_pct:    0,
    iva_pct:             ivaPct,
    status:              'open',
    price_mode:          draft.price_mode === 'divisa' ? 'divisa' : 'bcv',
    financing:           financingFromColumns(draft),
    rate,
  }
}

/**
 * Borrador que vuelve del servidor (Separar cuenta) sobre lo que la pantalla ya sabía de esas líneas: la API no devuelve la
 * etiqueta de la variante ni el precio original de un precio manual; sin esto el extra perdería su nombre y el siguiente
 * guardado recalcularía el precio manual desde el producto. Se toma de las líneas en memoria con la misma clave y el mismo precio.
 */
function conDatosDePantalla(t: TicketState, conocidas: readonly TicketItem[]): TicketState {
  const clave = (i: TicketItem): string => `${i.product_id}-${i.variant_id ?? 'x'}`
  const porClave = new Map(conocidas.map(i => [clave(i), i]))
  return {
    ...t,
    items: t.items.map(i => {
      const k = porClave.get(clave(i))
      if (!k) return i
      const mismoPrecio = Math.abs(k.price_per_unit_usd - i.price_per_unit_usd) < 0.00005
      return {
        ...i,
        variant_label:    k.variant_label ?? i.variant_label,
        precio_extra_usd: k.precio_extra_usd,
        ...(mismoPrecio && k.price_override_original != null ? { price_override_original: k.price_override_original, override_reason: k.override_reason } : {}),
        ...(mismoPrecio && k.bcv_unit_usd !== undefined ? { bcv_unit_usd: k.bcv_unit_usd, divisa_unit_usd: k.divisa_unit_usd } : {}),
      }
    }),
  }
}

export function ticketToApiItems(ticket: TicketState) {
  return ticket.items.map(item => ({
    product_id:   item.product_id,
    quantity:     item.quantity,
    variant_id:   item.variant_id ?? undefined,  // null y ausente son lo mismo; así la API nunca recibe null
    discount_usd: item.discount_usd,
    // Un borrador recargado trae price_source='manual' sin price_override_original: también es precio manual.
    ...(esPrecioManual(item) ? { unit_price_override: item.price_per_unit_usd } : {}),
    ...(item.override_reason                 ? { override_reason:     item.override_reason }     : {}),
  }))
}

// ── API helpers (fire-and-forget or awaited) ───────────────────────────────

function isLocalId(id: string) { return id.startsWith('local-') }

async function postDraft(items: ReturnType<typeof ticketToApiItems> = [], notes?: string, label?: string): Promise<ApiDraft | null> {
  try {
    const res = await fetch('/api/pos/drafts', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ items, notes, ...(label ? { label } : {}) }),
    })
    if (!res.ok) return null
    const data = await res.json() as { draft: ApiDraft }
    return data.draft
  } catch {
    return null
  }
}

function patchDraft(draftId: string, ticket: TicketState, label?: string): void {
  if (isLocalId(draftId)) return
  fetch(`/api/pos/drafts/${draftId}`, {
    method:  'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({
      items: ticketToApiItems(ticket),
      notes: ticket.notes || undefined,
      price_mode: ticket.price_mode,
      ...(label !== undefined ? { label } : {}),
      ...(ticket.override_auth_pin ? { override_auth_pin: ticket.override_auth_pin } : {}),
    }),
  }).catch(() => {})
}

function deleteDraft(draftId: string): void {
  if (isLocalId(draftId)) return
  fetch(`/api/pos/drafts/${draftId}`, { method: 'DELETE' }).catch(() => {})
}

// ── Hook ──────────────────────────────────────────────────────────────────

interface UseDraftTabsResult {
  tabs:            DraftTab[]
  activeId:        string
  loading:         boolean
  switchTo:        (targetId: string, current: TicketState) => TicketState
  /** `label`: Modo Caja "+ Nueva" — la cuenta nace ya etiquetada (se guarda en el mismo POST). */
  addTab:          (current: TicketState, label?: string) => Promise<TicketState | null>
  closeTab:        (id: string, current: TicketState) => CloseTabResult | null
  renameTab:       (id: string, label: string) => void
  /** Modo Caja: guarda etiqueta y líneas de la cuenta en UN solo PATCH (renameTab usa el snapshot, que en la activa va atrasado). */
  holdTab:         (id: string, label: string, current: TicketState) => void
  paymentComplete: (opts?: PaymentCompleteOptions) => Promise<TicketState>
  /** Modo Caja: anular la ÚNICA cuenta borra su borrador y abre uno nuevo (id nuevo): lo marchado y el número de comanda
   *  viven en la bitácora por id de borrador, así que la cuenta nueva empieza en cero. */
  descartarActiva: () => Promise<TicketState>
  /** Separar cuenta: guarda la cuenta activa y ESPERA la respuesta (trae los id de línea que pide el servidor). */
  sincronizar:     (id: string, current: TicketState) => Promise<{ draft: ApiDraft | null; error: string | null }>
  /** Separar cuenta: aplica las dos cuentas que devolvió el servidor y deja activa la que se pide. Devuelve su ticket. */
  aplicarSeparacion: (origen: ApiDraft, destino: ApiDraft, current: TicketState, activar: 'origen' | 'destino') => TicketState
}

export interface PaymentCompleteOptions {
  /** Modo Caja: tras cobrar se abre una cuenta VACÍA (no la vecina, que es la cuenta de otra mesa). */
  preferEmpty?: boolean
}

// preferredId: id de draft a activar al montar (viene de /pos?draft=N). Si no
// existe entre los restaurados, se cae al primero.
// maxTickets: Business.max_open_tickets (Configuración > General) -- gate
// del lado cliente para evitar el viaje de red; el servidor (POST
// /api/pos/drafts) vuelve a validar el mismo tope de forma autoritativa.
export function useDraftTabs(rate: number, ivaPct: number, preferredId?: string | null, maxTickets = 5): UseDraftTabsResult {
  const [rawTabs,  setTabs]     = useState<DraftTab[]>([])
  const [activeId, setActiveId] = useState('')
  const [loading,  setLoading]  = useState(true)
  const initRef = useRef(false)

  // ── Initialization: restore from DB or create first draft ──────────────

  useEffect(() => {
    if (initRef.current) return
    initRef.current = true

    async function init() {
      try {
        const res    = await fetch('/api/pos/drafts')
        const data   = res.ok ? await res.json() as { drafts: ApiDraft[] } : { drafts: [] }
        const drafts = data.drafts ?? []

        if (drafts.length > 0) {
          const restored = drafts.map((d, i) => ({
            id:       String(d.id),
            label:    d.draft_label || `Ticket ${i + 1}`,
            snapshot: draftToTicketState(d, rate, ivaPct),
            named:    !!d.draft_label,
            createdAt: d.created_at,
          }))
          setTabs(restored)
          const preferred = preferredId
            ? restored.find(t => t.id === preferredId)
            : undefined
          setActiveId((preferred ?? restored[0]).id)
        } else {
          const fresh   = limpiarTicket(rate, ivaPct)
          const created = await postDraft()
          const id      = created ? String(created.id) : `local-${Date.now()}`
          setTabs([{ id, label: 'Ticket 1', snapshot: fresh, named: false, createdAt: created?.created_at ?? new Date().toISOString() }])
          setActiveId(id)
        }
      } catch {
        const id = `local-${Date.now()}`
        setTabs([{ id, label: 'Ticket 1', snapshot: limpiarTicket(rate, ivaPct) }])
        setActiveId(id)
      } finally {
        setLoading(false)
      }
    }

    void init()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Tasa reactiva ────────────────────────────────────────────────────────
  // La tasa nunca es un valor propio de una cuenta. Antes un efecto copiaba la tasa a las pestañas cuando CAMBIABA; si la
  // restauración (init) terminaba DESPUÉS de llegar la tasa, las cuentas quedaban congeladas con la del primer render
  // (36,50) y el cobro mostraba Bs. 1.642,50 por $45 con tasa 939,56. Ahora toda pestaña se entrega derivada con la tasa
  // activa, por cualquier camino (restaurar, crear, Modo Caja, Separar cuenta, cobrar y abrir otra).
  const tabs = useMemo(
    () => rawTabs.map(t => { const snapshot = conTasa(t.snapshot, rate); return snapshot === t.snapshot ? t : { ...t, snapshot } }),
    [rawTabs, rate],
  )

  // ── switchTo — save current to DB before switching ─────────────────────

  const switchTo = useCallback((targetId: string, current: TicketState): TicketState => {
    setTabs(prev => prev.map(t => t.id === activeId ? { ...t, snapshot: current } : t))
    setActiveId(targetId)
    patchDraft(activeId, current)
    return tabs.find(t => t.id === targetId)?.snapshot ?? limpiarTicket(rate, ivaPct)
  }, [tabs, activeId, rate, ivaPct])

  // ── addTab — create new draft in DB ────────────────────────────────────

  const addTab = useCallback(async (current: TicketState, rawLabel?: string): Promise<TicketState | null> => {
    if (tabs.length >= maxTickets) return null

    // Persist current tab before creating new one
    setTabs(prev => prev.map(t => t.id === activeId ? { ...t, snapshot: current } : t))
    patchDraft(activeId, current)

    const fresh   = limpiarTicket(rate, ivaPct)
    const label   = rawLabel?.trim().slice(0, 20) || undefined
    const created = await postDraft([], undefined, label)
    if (!created && !isLocalId(activeId)) {
      // Server returned MAX_DRAFTS or error
      return null
    }

    const newId  = created ? String(created.id) : `local-${Date.now()}`
    const num    = tabs.length + 1
    setTabs(prev => [...prev, { id: newId, label: label ?? `Ticket ${num}`, snapshot: fresh, named: !!label, createdAt: created?.created_at ?? new Date().toISOString() }])
    setActiveId(newId)
    return fresh
  }, [tabs, activeId, rate, ivaPct, maxTickets])

  // ── closeTab — remove tab + delete from DB ─────────────────────────────

  const closeTab = useCallback((id: string, current: TicketState): CloseTabResult | null => {
    if (tabs.length <= 1) return null
    const isActive  = id === activeId
    const idx       = tabs.findIndex(t => t.id === id)
    const remaining = tabs.filter(t => t.id !== id)

    deleteDraft(id)

    if (isActive) {
      const newActive = remaining[Math.max(0, idx - 1)]
      setTabs(remaining)
      setActiveId(newActive.id)
      return { newTicket: newActive.snapshot, switched: true }
    } else {
      setTabs(
        tabs
          .filter(t => t.id !== id)
          .map(t => t.id === activeId ? { ...t, snapshot: current } : t)
      )
      // Sync active tab to DB so its current items survive the tab close
      patchDraft(activeId, current)
      return { newTicket: current, switched: false }
    }
  }, [tabs, activeId])

  // ── renameTab — edit the tab label, persisted to DB ─────────────────────
  // Vacío o solo espacios -> vuelve al default "Ticket N" (posición actual
  // en `tabs`, no el índice de creación — igual que la restauración inicial).

  const renameTab = useCallback((id: string, rawLabel: string) => {
    const idx = tabs.findIndex(t => t.id === id)
    if (idx === -1) return
    const trimmedLabel = rawLabel.trim().slice(0, 20)
    const nextLabel    = trimmedLabel || `Ticket ${idx + 1}`
    setTabs(prev => prev.map(t => t.id === id ? { ...t, label: nextLabel, named: trimmedLabel !== '' } : t))
    patchDraft(id, tabs[idx].snapshot, trimmedLabel)
  }, [tabs])

  const holdTab = useCallback((id: string, rawLabel: string, current: TicketState) => {
    const label = rawLabel.trim().slice(0, 20)
    if (!label) return
    setTabs(prev => prev.map(t => t.id === id ? { ...t, label, named: true, snapshot: current } : t))
    patchDraft(id, current, label)
  }, [])

  // ── paymentComplete — called after successful payment ──────────────────
  // procesarPago already cleared pos.ticket; this cleans up the draft tab.

  const paymentComplete = useCallback(async (opts?: PaymentCompleteOptions): Promise<TicketState> => {
    const id = activeId
    deleteDraft(id)

    if (opts?.preferEmpty) {
      const remaining = tabs.filter(t => t.id !== id)
      const empty = remaining.find(t => !t.named && t.snapshot.items.length === 0)
      if (empty) {
        setTabs(remaining)
        setActiveId(empty.id)
        return empty.snapshot
      }
      const fresh   = limpiarTicket(rate, ivaPct)
      const created = await postDraft()
      const newId   = created ? String(created.id) : `local-${Date.now()}`
      setTabs([...remaining, { id: newId, label: `Ticket ${remaining.length + 1}`, snapshot: fresh, named: false, createdAt: created?.created_at ?? new Date().toISOString() }])
      setActiveId(newId)
      return fresh
    }

    if (tabs.length <= 1) {
      // Only tab — create a fresh draft
      const fresh   = limpiarTicket(rate, ivaPct)
      const created = await postDraft()
      const newId   = created ? String(created.id) : `local-${Date.now()}`
      setTabs([{ id: newId, label: 'Ticket 1', snapshot: fresh, named: false, createdAt: created?.created_at ?? new Date().toISOString() }])
      setActiveId(newId)
      return fresh
    }

    // Close active tab, switch to adjacent
    const idx       = tabs.findIndex(t => t.id === id)
    const remaining = tabs.filter(t => t.id !== id)
    const newActive = remaining[Math.max(0, idx - 1)]
    setTabs(remaining)
    setActiveId(newActive.id)
    return newActive.snapshot
  }, [tabs, activeId, rate, ivaPct])

  const descartarActiva = useCallback(async (): Promise<TicketState> => {
    deleteDraft(activeId)
    const fresh   = limpiarTicket(rate, ivaPct)
    const created = await postDraft()
    const newId   = created ? String(created.id) : `local-${Date.now()}`
    setTabs(prev => [...prev.filter(t => t.id !== activeId), { id: newId, label: 'Ticket 1', snapshot: fresh, named: false, createdAt: created?.created_at ?? new Date().toISOString() }])
    setActiveId(newId)
    return fresh
  }, [activeId, rate, ivaPct])

  const sincronizar = useCallback(async (id: string, current: TicketState): Promise<{ draft: ApiDraft | null; error: string | null }> => {
    if (isLocalId(id)) return { draft: null, error: 'La cuenta no está guardada todavía' }
    try {
      const res = await fetch(`/api/pos/drafts/${id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          items: ticketToApiItems(current), notes: current.notes || undefined, price_mode: current.price_mode,
          ...(current.override_auth_pin ? { override_auth_pin: current.override_auth_pin } : {}),
        }),
      })
      const data = await res.json().catch(() => ({})) as { draft?: ApiDraft; error?: string }
      if (!res.ok || !data.draft) return { draft: null, error: data.error ?? 'No se pudo guardar la cuenta' }
      setTabs(prev => prev.map(t => t.id === id ? { ...t, snapshot: current } : t))
      return { draft: data.draft, error: null }
    } catch {
      return { draft: null, error: 'Sin conexión: no se pudo guardar la cuenta' }
    }
  }, [])

  const aplicarSeparacion = useCallback((origen: ApiDraft, destino: ApiDraft, current: TicketState, activar: 'origen' | 'destino'): TicketState => {
    const origenId = String(origen.id)
    const destinoId = String(destino.id)
    const conocidas = [...current.items, ...(tabs.find(t => t.id === destinoId)?.snapshot.items ?? [])]
    // El ticket en pantalla conserva lo que no viaja por la API (cliente, cargo, descuento global); solo cambian las líneas.
    const snapOrigen: TicketState = { ...current, items: conDatosDePantalla(draftToTicketState(origen, rate, ivaPct), conocidas).items }
    const previoDestino = tabs.find(t => t.id === destinoId)?.snapshot
    const baseDestino = draftToTicketState(destino, rate, ivaPct)
    const snapDestino: TicketState = previoDestino
      ? { ...previoDestino, items: conDatosDePantalla(baseDestino, conocidas).items }
      : conDatosDePantalla(baseDestino, conocidas)
    setTabs(prev => {
      const conOrigen = prev.map(t => t.id === origenId ? { ...t, snapshot: snapOrigen } : t)
      if (conOrigen.some(t => t.id === destinoId)) return conOrigen.map(t => t.id === destinoId ? { ...t, snapshot: snapDestino } : t)
      return [...conOrigen, {
        id: destinoId, label: destino.draft_label || `Ticket ${conOrigen.length + 1}`, snapshot: snapDestino,
        named: !!destino.draft_label, createdAt: destino.created_at ?? new Date().toISOString(),
      }]
    })
    const activo = activar === 'origen' ? origenId : destinoId
    setActiveId(activo)
    return activo === origenId ? snapOrigen : snapDestino
  }, [tabs, rate, ivaPct])

  return { tabs, activeId, loading, switchTo, addTab, closeTab, renameTab, holdTab, paymentComplete, descartarActiva, sincronizar, aplicarSeparacion }
}
