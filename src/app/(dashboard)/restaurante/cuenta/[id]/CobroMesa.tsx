'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, useToast } from '@/components/ui'
import { CobroModal, type DescuentoDivisaOferta, type DescuentoDivisaPedido } from '@/components/pos/CobroModal'
import type { SaleItemForPanel } from '@/components/pos/SuccessTicketPanel'
import type { PaymentInput, SaleResult } from '@/lib/pos'
import { callApi } from '@/lib/restaurante-client'
import { formatBs, formatUsd, itemLabel } from '@/lib/restaurante'
import type { AccountDTO, AccountItemDTO } from '@/types/restaurante'
import type { KredixCobroInput, KredixResultadoCobro } from '@/types/kredix'
import { DividirCuenta, type SplitChoice } from './DividirCuenta'
import { PreCuenta, pendingUsd } from './PreCuenta'
import { Propina } from './Propina'
import styles from './cobro.module.css'

interface Method { id: number; name: string; type: string; currency?: string; is_financing?: boolean }
interface SaleRef { id: number; ticket_number: string; total_usd: number; total_bs: number; rate_used: number }
interface Charged { ref: SaleRef; items: SaleItemForPanel[] }
interface ChargeResponse { sales: SaleRef[]; parts: Array<{ usd: number }> | null; account: AccountDTO }

type Step = 'resumen' | 'dividir' | 'cobro' | 'propina'

interface Props { open: boolean; account: AccountDTO; isAdmin: boolean; onClose: () => void; onAccount: (a: AccountDTO) => void }

const left = (i: AccountItemDTO): number => Number((i.quantity - i.billed_quantity).toFixed(3))
const toPanel = (i: AccountItemDTO, qty: number): SaleItemForPanel => ({ name: itemLabel(i), qty, price_usd: i.price_per_unit_usd })

/** Ítems de cada venta creada, para el comprobante: lo elegido por subcuenta, o todo lo pendiente. */
function panelItems(account: AccountDTO, choice: SplitChoice | null, count: number): SaleItemForPanel[][] {
  const byId = new Map(account.items.map(i => [i.id, i]))
  if (choice?.kind === 'items') {
    return choice.groups.map(g => g.flatMap(s => { const i = byId.get(s.item_id); return i ? [toPanel(i, s.quantity)] : [] }))
  }
  const all = account.items.filter(i => i.kds_status !== 'void' && left(i) > 0).map(i => toPanel(i, left(i)))
  return Array.from({ length: count }, () => all)
}

/**
 * Cobro de la cuenta (cajero y admin): pre-cuenta → cobrar todo o dividir → cada venta se paga con el cobro del POS
 * (PATCH /api/sales/[id]/pay) → propina opcional → al terminar se sincroniza y la cuenta se cierra.
 * Descuento por pago en divisa: el mismo del POS (CobroModal + lib/descuento-divisa-cobro en /pay), con el mismo ajuste y permiso.
 */
export function CobroMesa({ open, account, isAdmin, onClose, onAccount }: Props) {
  const { toast } = useToast()
  const [step, setStep] = useState<Step>('resumen')
  const [busy, setBusy] = useState(false)
  const [methods, setMethods] = useState<Method[]>([])
  const [rate, setRate] = useState(account.rate_used)
  const [businessName, setBusinessName] = useState('')
  const [queue, setQueue] = useState<Charged[]>([])
  const [idx, setIdx] = useState(0)
  const [parts, setParts] = useState<Array<{ usd: number }> | null>(null)
  const [showCobro, setShowCobro] = useState(false)
  // Descuento por pago en divisa (Configuración › Cobro y precios): null = apagado.
  const [dd, setDd] = useState<Omit<DescuentoDivisaOferta, 'esCajero'> | null>(null)
  const paid = useRef(false)
  // Total realmente cobrado (con descuento en divisa baja): se aplica al cerrar el cobro, no con el modal abierto.
  const cobrado = useRef<{ usd: number; bs: number } | null>(null)

  useEffect(() => {
    if (!open) return
    setStep('resumen'); setQueue([]); setIdx(0); setParts(null)
    void Promise.all([
      callApi<{ methods: Method[] }>('/api/payment-methods', 'GET'),
      callApi<{ rate: number }>('/api/rates/bcv', 'GET'),
      callApi<{ business?: { name?: string; descuento_divisa?: { activo?: boolean; pct?: number | null }; divisa_method_ids?: number[] } }>('/api/config/business', 'GET'),
    ]).then(([m, r, b]) => {
      // Crédito (fiado) no aplica a la mesa: /pay no lo maneja.
      if (m.ok) setMethods(m.data.methods.filter(x => x.type !== 'credit'))
      if (r.ok && Number(r.data.rate) > 0) setRate(Number(r.data.rate))
      if (b.ok && b.data.business?.name) setBusinessName(b.data.business.name)
      const cfg = b.ok ? b.data.business?.descuento_divisa : undefined
      setDd(cfg?.activo && typeof cfg.pct === 'number' ? { pct: cfg.pct, divisaMethodIds: b.ok ? b.data.business?.divisa_method_ids ?? [] : [] } : null)
    })
  }, [open])

  const start = useCallback(async (choice: SplitChoice | null): Promise<void> => {
    setBusy(true)
    const res = await callApi<ChargeResponse>(`/api/restaurante/cuentas/${account.id}/${choice === null ? 'cobrar' : 'dividir'}`, 'POST', choice ?? undefined)
    setBusy(false)
    if (!res.ok) { toast(res.error, 'error'); return }
    const panels = panelItems(account, choice, res.data.sales.length)
    setQueue(res.data.sales.map((ref, i) => ({ ref, items: panels[i] ?? [] })))
    setParts(res.data.parts); setIdx(0); setStep('cobro'); onAccount(res.data.account)
  }, [account, onAccount, toast])

  const current = queue[idx]

  const pay = useCallback(async (payments: PaymentInput[], cedula?: string | null, descuento?: DescuentoDivisaPedido, kredix?: KredixCobroInput): Promise<SaleResult> => {
    if (!current) throw new Error('No hay venta por cobrar')
    const res = await callApi<{ sale: { id: number; ticket_number: string; total_usd: number | string; total_bs: number | string }; kredix?: KredixResultadoCobro }>(
      `/api/sales/${current.ref.id}/pay`, 'PATCH', { payments, ...(cedula ? { client_cedula: cedula } : {}), ...(descuento ? { descuento_divisa: descuento } : {}), ...(kredix ? { kredix } : {}) })
    if (!res.ok) throw new Error(res.error)
    paid.current = true
    const s = res.data.sale
    const totalUsd = Number(s.total_usd), totalBs = Number(s.total_bs)
    cobrado.current = { usd: totalUsd, bs: totalBs }
    return { id: s.id, ticket_number: s.ticket_number, status: 'paid', total_usd: totalUsd, total_bs: totalBs, ...(res.data.kredix ? { kredix: res.data.kredix } : {}) }
  }, [current])

  const finish = useCallback(async (): Promise<void> => {
    const res = await callApi<{ closed: boolean; account: AccountDTO }>(`/api/restaurante/cuentas/${account.id}/sincronizar`, 'POST')
    if (!res.ok) { toast(res.error, 'error'); return }
    onAccount(res.data.account)
    toast(res.data.closed ? 'Cuenta cerrada' : 'Cobro registrado', 'success')
    onClose()
  }, [account.id, onAccount, onClose, toast])

  const next = useCallback(() => {
    if (idx + 1 < queue.length) { setIdx(idx + 1); setStep('cobro') } else void finish()
  }, [idx, queue.length, finish])

  function closeCobro(): void {
    setShowCobro(false)
    if (paid.current) {
      paid.current = false
      // La propina y el resumen usan el total real de la venta (con descuento en divisa baja).
      const c = cobrado.current
      if (c) setQueue(q => q.map((x, i) => (i === idx ? { ...x, ref: { ...x.ref, total_usd: c.usd, total_bs: c.bs } } : x)))
      cobrado.current = null
      setStep('propina')
    }
  }

  const total = pendingUsd(account)
  const titles: Record<Step, string> = { resumen: 'Cobrar la cuenta', dividir: 'Dividir la cuenta', cobro: `Cobro ${idx + 1} de ${queue.length}`, propina: 'Propina' }

  return (
    <>
      <Modal open={open && !showCobro} onClose={onClose} title={titles[step]} size="md">
        <div className={styles.body} data-restaurante="">
          {step === 'resumen' && (
            <>
              <PreCuenta account={account} divisaPct={dd?.pct ?? null} />
              <div className={styles.row}>
                <button type="button" className={styles.ghost} onClick={() => setStep('dividir')}>Dividir</button>
                <button type="button" className={styles.primary} disabled={busy || total <= 0} onClick={() => { void start(null) }}>Cobrar todo</button>
              </div>
            </>
          )}
          {step === 'dividir' && (
            <>
              <DividirCuenta account={account} busy={busy} onConfirm={choice => { void start(choice) }} />
              <button type="button" className={styles.ghost} onClick={() => setStep('resumen')}>Volver</button>
            </>
          )}
          {step === 'cobro' && current && (
            <>
              <div className={styles.saleCard}>
                <span>Ticket {current.ref.ticket_number}</span>
                <strong>{formatUsd(current.ref.total_usd)}<small>{formatBs(current.ref.total_bs)}</small></strong>
              </div>
              {parts && (
                <p className={styles.hint}>Partes iguales: {parts.map((p, i) => `${i + 1}) ${formatUsd(p.usd)}`).join(' · ')}. Registra cada pago como pago mixto.</p>
              )}
              <button type="button" className={styles.primary} onClick={() => setShowCobro(true)}>Cobrar {formatUsd(current.ref.total_usd)}</button>
            </>
          )}
          {step === 'propina' && current && (
            <Propina saleId={current.ref.id} saleTotalUsd={current.ref.total_usd} rate={current.ref.rate_used} methods={methods} onDone={next} />
          )}
        </div>
      </Modal>

      {current && (
        <CobroModal
          open={showCobro} onClose={closeCobro} rate={current.ref.rate_used || rate} paymentMethods={methods} items={current.items} businessName={businessName || 'ActivoPOS'}
          totals={{ subtotal_usd: current.ref.total_usd, discount_usd: 0, cargo_usd: 0, iva_usd: 0, total_usd: current.ref.total_usd, total_bs: current.ref.total_bs }}
          onConfirm={pay}
          descuentoDivisa={dd ? { ...dd, esCajero: !isAdmin } : null}
          // Puente Kredix: casilla «Lleva serial» por línea de ESTA venta (líneas del servidor). Mesa = contado: sin Crédito Kredix.
          kredix={{ documento: { sale_id: current.ref.id }, onCliente: () => {}, credito: false }}
        />
      )}
    </>
  )
}
