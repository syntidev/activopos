'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Campo } from '@/components/ui/Campo'
import { useToast } from '@/components/ui/Toast'
import { priceForMode, variantBases } from '@/lib/pricing'
import type { PriceMode } from '@/lib/pos'
import type { AdicionalLinea, AdicionalProducto, AdicionalVariante } from '@/types/pedidos'
import { bs, dual, usd } from './money'
import styles from './NuevoPedidoModal.module.css'
import d from './OrderDetalleModal.module.css'

interface PaymentMethod { id: number; name: string; is_active: boolean; is_financing?: boolean }

interface Props {
  open: boolean
  orderId: number
  orderNumber: string
  priceMode: PriceMode
  /** Tasa de respaldo para el estimado en Bs mientras llega la del día (el servidor cobra con la tasa del día). */
  rate: number
  onClose: () => void
  /** Venta adicional creada: el padre recarga el pedido. */
  onDone: (ticket: string) => void
}

const key = (l: { product_id: number; variant_id: number | null }): string => `${l.product_id}:${l.variant_id ?? 0}`

/**
 * "Agregar y cobrar aparte": mini-carrito + cobro de un EXTRA en un pedido ya cobrado o a crédito. El servidor
 * (POST /api/orders/[id]/cobro-adicional) reprecia desde la DB, crea una segunda venta pagada enlazada al pedido y manda a cocina
 * lo que requiere preparación. Aquí solo se elige qué, cuánto (por peso, decimales) y con qué se pagó.
 */
export function CobroAdicionalModal({ open, orderId, orderNumber, priceMode, rate: fallbackRate, onClose, onDone }: Props) {
  const { toast } = useToast()
  const [query, setQuery]       = useState('')
  const [results, setResults]   = useState<AdicionalProducto[]>([])
  const [picking, setPicking]   = useState<number | null>(null)
  const [lines, setLines]       = useState<AdicionalLinea[]>([])
  const [methods, setMethods]   = useState<PaymentMethod[]>([])
  const [method, setMethod]     = useState<number | null>(null)
  const [reference, setReference] = useState('')
  const [busy, setBusy]         = useState(false)
  const [error, setError]       = useState('')
  const [todayRate, setTodayRate] = useState<number | null>(null)
  const rate = todayRate ?? fallbackRate
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!open) {
      setQuery(''); setResults([]); setPicking(null); setLines([]); setReference(''); setError(''); setBusy(false)
      return
    }
    fetch('/api/payment-methods')
      .then((r) => r.json() as Promise<{ methods?: PaymentMethod[] }>)
      .then((j) => {
        // Un extra se cobra con un método real: el financiador (Cashea) no aplica.
        const real = (j.methods ?? []).filter((m) => m.is_active && !m.is_financing)
        setMethods(real)
        setMethod(real[0]?.id ?? null)
      })
      .catch(() => setError('No se pudieron cargar los métodos de pago.'))
    // Tasa del día (la misma con la que cobra el servidor): el Bs del estimado sale de aquí.
    fetch('/api/rates/bcv')
      .then((r) => r.json() as Promise<{ rate?: number }>)
      .then((j) => { if (typeof j.rate === 'number' && j.rate > 0) setTodayRate(j.rate) })
      .catch(() => {})
  }, [open])

  const search = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); return }
    try {
      const res = await fetch(`/api/products/search?q=${encodeURIComponent(q)}&limit=6`)
      if (res.ok) setResults(((await res.json()) as { products?: AdicionalProducto[] }).products ?? [])
    } catch { /* la búsqueda se puede reintentar escribiendo */ }
  }, [])

  const onQuery = (v: string) => {
    setQuery(v)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { void search(v) }, 300)
  }

  const add = (p: AdicionalProducto, v?: AdicionalVariante) => {
    const price = priceForMode(variantBases(p, v, p.sale_mode), priceMode).price
    const line: AdicionalLinea = {
      product_id: p.id, product_name: p.name, variant_id: v?.id ?? null, variant_label: v?.valor ?? null,
      sale_mode: p.sale_mode, quantity: '1', price_usd: price,
    }
    setLines((prev) => (prev.some((l) => key(l) === key(line))
      ? prev.map((l) => (key(l) === key(line) && l.sale_mode === 'unit' ? { ...l, quantity: String(Number(l.quantity) + 1) } : l))
      : [...prev, line]))
    setQuery(''); setResults([]); setPicking(null)
  }

  const qtyOf = (l: AdicionalLinea): number => Number(l.quantity.replace(',', '.'))
  const qtyOk = (l: AdicionalLinea): boolean => {
    const q = qtyOf(l)
    return Number.isFinite(q) && q > 0 && (l.sale_mode === 'weight' || Number.isInteger(q))
  }
  const total = lines.reduce((a, l) => a + (qtyOk(l) ? qtyOf(l) * l.price_usd : 0), 0)
  const valid = lines.length > 0 && lines.every(qtyOk) && method !== null

  const confirm = async () => {
    if (!valid || busy) return
    setBusy(true); setError('')
    try {
      const res = await fetch(`/api/orders/${orderId}/cobro-adicional`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          items: lines.map((l) => ({ product_id: l.product_id, ...(l.variant_id ? { variant_id: l.variant_id } : {}), quantity: qtyOf(l) })),
          payment_method_id: method,
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        }),
      })
      const j = await res.json().catch(() => null) as { ok?: boolean; ticket_number?: string; error?: string } | null
      if (!res.ok || !j?.ok || !j.ticket_number) { setError(j?.error ?? 'No se pudo cobrar el adicional.'); return }
      toast(`Adicional cobrado: venta ${j.ticket_number}`, 'success')
      onDone(j.ticket_number)
    } catch {
      setError('Error de conexión. Intenta de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  const footer = (
    <>
      <Button variant="ghost" size="md" onClick={onClose} disabled={busy}>Cancelar</Button>
      <Button variant="primary" size="md" onClick={confirm} disabled={!valid} loading={busy} data-testid="adicional-confirmar">
        Cobrar adicional {total > 0 ? usd(total) : ''}
      </Button>
    </>
  )

  return (
    <Modal open={open} onClose={() => { if (!busy) onClose() }} title={`Agregar y cobrar aparte · ${orderNumber}`} size="md" footer={footer}>
      <div className={styles.form}>
        <p className={styles.cartEmpty}>Se crea una venta aparte, pagada y enlazada al pedido. La venta original no cambia.</p>

        <div className={styles.field}>
          <Campo label="Producto" type="search" placeholder="Buscar producto..." value={query} autoComplete="off"
            onChange={(e) => onQuery(e.target.value)} data-testid="adicional-buscar" />
          {results.length > 0 && (
            <ul className={d.results} role="listbox" aria-label="Productos encontrados">
              {results.map((p) => {
                const hasVariants = p.variants.length > 0
                const base = priceForMode(variantBases(p, undefined, p.sale_mode), priceMode).price
                return (
                  <li key={p.id} role="option" aria-selected={false}>
                    {/* ui-ok: fila de resultado de búsqueda (mismo patrón que el detalle del pedido) */}
                    <button type="button" className={d.result} onClick={() => (hasVariants ? setPicking(picking === p.id ? null : p.id) : add(p))}>
                      <span className={d.info}>
                        <span className={d.name}>{p.name}</span>
                        <span className={d.sub}>{hasVariants ? `${p.variants.length} variantes: elige una` : p.sale_mode === 'weight' ? 'Por peso (kg)' : 'Por unidad'}</span>
                        {!hasVariants && <span className={d.unit}>{base > 0 ? dual(base, rate) : '—'}</span>}
                      </span>
                    </button>
                    {hasVariants && picking === p.id && (
                      <div className={d.variantList}>
                        {p.variants.map((v) => {
                          const vp = priceForMode(variantBases(p, v, p.sale_mode), priceMode).price
                          return (
                            // ui-ok: opción de variante (mismo patrón que el detalle del pedido)
                            <button key={v.id} type="button" className={d.variantBtn} onClick={() => add(p, v)}>
                              <span className={d.variant}>{v.valor}</span>
                              <span className={d.unit}>{vp > 0 ? dual(vp, rate) : '—'}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <div className={styles.field}>
          <span className={styles.label}>Adicional</span>
          {lines.length === 0 ? <p className={styles.cartEmpty}>Busca y agrega lo que pidió el cliente.</p> : (
            <ul className={styles.cart} aria-label="Líneas del adicional">
              {lines.map((l, idx) => (
                <li key={key(l)} className={d.row} data-testid="adicional-linea">
                  <span className={d.thumbEmpty} aria-hidden="true">{l.product_name.trim().charAt(0).toUpperCase() || '?'}</span>
                  <div className={d.info}>
                    <span className={d.name}>{l.product_name}{l.variant_label ? ` · ${l.variant_label}` : ''}</span>
                    <span className={d.unit}>{usd(l.price_usd)} {l.sale_mode === 'weight' ? 'por kg' : 'c/u'}{rate > 0 && ` · ${bs(l.price_usd * rate)}`}</span>
                  </div>
                  <div className={d.foot}>
                    <Campo label={l.sale_mode === 'weight' ? 'Cantidad (kg)' : 'Cantidad'} type="text" inputMode={l.sale_mode === 'weight' ? 'decimal' : 'numeric'}
                      value={l.quantity} error={qtyOk(l) ? undefined : l.sale_mode === 'weight' ? 'Cantidad mayor a 0' : 'Cantidad entera mayor a 0'}
                      onChange={(e) => { const v = e.target.value; setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, quantity: v } : x))) }}
                      data-testid="adicional-cantidad" />
                    <span className={d.lineTotal}>
                      {usd(qtyOk(l) ? qtyOf(l) * l.price_usd : 0)}
                      {rate > 0 && <span className={d.lineBs}>{bs((qtyOk(l) ? qtyOf(l) * l.price_usd : 0) * rate)}</span>}
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} aria-label={`Quitar ${l.product_name}`}>
                      <Trash2 size={13} aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <Campo as="select" label="Método de pago" value={method ?? ''} onChange={(e) => setMethod(Number(e.target.value) || null)}
          hint={methods.length === 0 ? 'Configura métodos de pago en Configuración primero.' : undefined} data-testid="adicional-metodo">
          {methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </Campo>
        <Campo label="Referencia (opcional)" type="text" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />

        <div className={styles.totalRow}>
          <span className={styles.totalLabel}>Total adicional</span>
          <span className={styles.totalValue}>
            {usd(total)}
            {rate > 0 && <span className={styles.totalBs}>{bs(total * rate)}</span>}
          </span>
        </div>
        {error && <p className={styles.error} role="alert" data-testid="adicional-error">{error}</p>}
      </div>
    </Modal>
  )
}
