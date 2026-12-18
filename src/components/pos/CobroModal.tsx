'use client'

import { useEffect, useState } from 'react'
import { checkCedula } from '@/lib/cedula'
import { CreditCard, Pencil } from 'lucide-react'
import { Modal, Button, useToast } from '@/components/ui'
import { CreditoModal } from './CreditoModal'
import { SuccessTicketPanel } from './SuccessTicketPanel'
import type { SaleItemForPanel } from './SuccessTicketPanel'
import type { CreditTerms } from './CreditoModal'
import type { TicketTotals, PaymentInput } from '@/lib/pos'
import type { PaymentMethod } from '@/hooks/usePOS'
import type { SaleResult } from '@/lib/pos'
import { calcDescuentoDivisa, esMetodoDivisa, DESCUENTO_DIVISA_MAX_PCT } from '@/lib/descuento-divisa'
import { esMetodoUsd, simboloMoneda } from '@/lib/payment-currency'
import { KredixCobroPanel, type KredixDocumento, type KredixItemCobro, type KredixPanelEstado } from '@/components/kredix/KredixCobroPanel'
import type { KredixClienteLocal, KredixCobroInput } from '@/types/kredix'
import styles from './CobroModal.module.css'

/** Descuento por pago en divisa (Configuración › Cobro y precios). null/ausente = la opción no aparece. */
export interface DescuentoDivisaOferta {
  /** % sugerido: pre-autorizado para el cajero. */
  pct:             number
  /** Métodos Divisa del negocio (settings.catalog_divisa_methods); vacío = los métodos en USD (PaymentMethod.currency). */
  divisaMethodIds: number[]
  /** Por encima del sugerido el cajero necesita PIN (admin no). */
  esCajero:        boolean
}

/** Lo que el modal pide al cobrar: el % aplicado (el servidor recalcula el monto) y el PIN si superó el sugerido. */
export interface DescuentoDivisaPedido { pct: number; auth_pin?: string }

interface CobroModalProps {
  open: boolean
  onClose: () => void
  totals: TicketTotals
  paymentMethods: PaymentMethod[]
  onConfirm: (payments: PaymentInput[], clientCedula?: string | null, descuentoDivisa?: DescuentoDivisaPedido, kredix?: KredixCobroInput) => Promise<SaleResult>
  /** Cédula del cliente elegido (precarga); lo corregido aquí es solo snapshot de esta venta. */
  clientCedula?: string | null
  rate: number
  clientId?: number | null
  items: SaleItemForPanel[]
  businessName: string
  descuentoDivisa?: DescuentoDivisaOferta | null
  /** Puente Kredix: líneas del ticket (para seriales) y qué hacer al vincular el cliente de Kredix. Sin esto el panel no existe. */
  kredix?: {
    /** Líneas del ticket (POS). */
    items?: KredixItemCobro[]
    /** Venta ya creada que se cobra (mesa): sus líneas salen del servidor. */
    documento?: KredixDocumento
    onCliente: (c: KredixClienteLocal) => void
    /** false = solo garantía/seriales de contado, sin «Crédito Kredix» (cobro de mesa). */
    credito?: boolean
  } | null
}

interface MixedEntry {
  method: PaymentMethod
  /** Monto en la moneda DEL MÉTODO ($ si es USD, Bs si es VES). Se convierte con la tasa de la venta. */
  amount: string
  reference: string
}

const REFERENCE_TYPES = new Set(['pago_movil', 'zelle', 'transfer', 'binance'])
const round2 = (n: number): number => Math.round(n * 100) / 100

export function CobroModal({
  open, onClose, totals, paymentMethods, onConfirm, rate, clientId, clientCedula,
  items, businessName, descuentoDivisa, kredix,
}: CobroModalProps) {
  const { toast } = useToast()

  /* ── payment mode ── */
  const [isMixed, setIsMixed]               = useState(false)
  const [loading, setLoading]               = useState(false)
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod | null>(null)
  const [reference, setReference]           = useState('')
  const [receivedBs, setReceivedBs]         = useState('')
  const [changeMode, setChangeMode]         = useState<'bs' | 'usd'>('bs')
  const [mixedEntries, setMixedEntries]     = useState<MixedEntry[]>([])
  const [saleResult, setSaleResult]         = useState<SaleResult | null>(null)
  const [cedula, setCedula]                 = useState('')
  const [showCedula, setShowCedula]         = useState(false)

  useEffect(() => {
    if (open) { setCedula(clientCedula ?? ''); setShowCedula(false) }
  }, [open, clientCedula])

  /* ── BUG-01b: per-method rate ── */
  const [methodRate, setMethodRate]   = useState(rate)
  const [editingRate, setEditingRate] = useState(false)
  const [rateStr, setRateStr]         = useState(String(Math.round(rate)))
  // La tasa del método acompaña a la tasa activa mientras el cajero no la haya editado a mano.
  useEffect(() => {
    if (editingRate) return
    setMethodRate(rate)
    setRateStr(String(Math.round(rate)))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rate])

  /* ── B2: credit modal ── */
  const [showCreditoModal, setShowCreditoModal] = useState(false)
  const [creditTerms, setCreditTerms]           = useState<CreditTerms | null>(null)

  /* ── Sale snapshot for SuccessTicketPanel ── */
  const [snapItems,         setSnapItems]         = useState<SaleItemForPanel[]>([])
  const [snapPaymentMethod, setSnapPaymentMethod] = useState('')
  const [snapDueDate,       setSnapDueDate]       = useState<string | null>(null)

  /* ── Descuento por pago en divisa: sutil y opcional, nunca impide cobrar ── */
  const [ddAplicado, setDdAplicado] = useState(false)
  const [ddPctStr, setDdPctStr]     = useState('')
  const [ddPin, setDdPin]           = useState('')
  const [snapDdUsd, setSnapDdUsd]   = useState(0)
  // Se reinicia al abrir (no en cada render del padre: la oferta llega como objeto nuevo y borraría lo que el cajero aplicó).
  const ddSugerido = descuentoDivisa?.pct ?? null
  useEffect(() => {
    if (open) { setDdAplicado(false); setDdPctStr(ddSugerido !== null ? String(ddSugerido) : ''); setDdPin('') }
  }, [open, ddSugerido])
  const esDivisa = (m: PaymentMethod): boolean => !!descuentoDivisa && !m.is_financing && esMetodoDivisa(m, descuentoDivisa.divisaMethodIds)

  const { total_bs: totalBsBase, total_usd: totalUsdBase } = totals

  // Pago mixto: el % aplica SOLO a la parte pagada en divisa (total − lo pagado con métodos que no son divisa).
  const ddVisible = !!descuentoDivisa && (isMixed
    ? mixedEntries.some(e => esDivisa(e.method))
    : !!selectedMethod && esDivisa(selectedMethod))
  const ddPct = (() => { const n = parseFloat(ddPctStr.replace(',', '.')); return n > 0 && n <= DESCUENTO_DIVISA_MAX_PCT ? n : null })()
  const ddActivo = ddVisible && ddAplicado && ddPct !== null
  /* Pago mixto: cada campo está en la moneda de SU método; se lleva a Bs y a $ con la tasa de la venta. */
  const entryAmt = (e: MixedEntry): number => parseFloat(e.amount.replace(',', '.')) || 0
  const entryBs  = (e: MixedEntry): number => esMetodoUsd(e.method) ? entryAmt(e) * rate : entryAmt(e)
  const entryUsd = (e: MixedEntry): number => esMetodoUsd(e.method) ? entryAmt(e) : (rate > 0 ? entryAmt(e) / rate : 0)
  const ddNoDivisaUsd = isMixed && rate > 0
    ? mixedEntries.filter(e => !esDivisa(e.method)).reduce((a, e) => a + entryUsd(e), 0)
    : 0
  const ddCalc = ddActivo && ddPct !== null ? calcDescuentoDivisa(totalUsdBase, ddNoDivisaUsd, ddPct) : null
  const ddNecesitaPin = ddActivo && ddPct !== null && !!descuentoDivisa?.esCajero && ddPct > descuentoDivisa.pct
  const totalUsd = ddCalc ? ddCalc.totalUsd : totalUsdBase
  const totalBs  = ddCalc ? Math.round(ddCalc.totalUsd * rate * 100) / 100 : totalBsBase
  const fmt2 = (n: number): string => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  /* ── Derived: BUG-01 vuelto ── */
  const effectiveRate = selectedMethod && esMetodoUsd(selectedMethod) ? methodRate : rate
  const receivedNum   = changeMode === 'bs'
    ? parseFloat(receivedBs) || 0
    : (parseFloat(receivedBs) || 0) * effectiveRate
  const hasInput   = receivedBs !== '' && parseFloat(receivedBs) > 0
  const vueltoBs   = Math.max(0, receivedNum - totalBs)
  const vueltoUsd  = effectiveRate > 0 ? vueltoBs / effectiveRate : 0
  const faltaBs    = hasInput ? Math.max(0, totalBs - receivedNum) : 0
  const faltaUsd   = effectiveRate > 0 ? faltaBs / effectiveRate : 0
  const isCovered  = !hasInput || receivedNum >= totalBs - 0.01

  /* ── Mixed derived ── */
  const mixedTotal  = mixedEntries.reduce((s, e) => s + entryBs(e), 0)
  const mixedDiff   = totalBs - mixedTotal
  const mixedDiffUsd = rate > 0 ? Math.abs(mixedDiff) / rate : 0
  const mixedOk     = mixedTotal >= totalBs - 0.01
  const mixedRefOk  = !mixedEntries.some(
    e => REFERENCE_TYPES.has(e.method.type) && !e.reference.trim()
  )

  /* ── Cédula: obligatoria solo con financiadora (campo is_financing del método) ── */
  const financingMethod = isMixed
    ? mixedEntries.find(e => entryAmt(e) > 0 && e.method.is_financing)?.method
    : (selectedMethod?.is_financing ? selectedMethod : undefined)
  const cedulaCheck = checkCedula(cedula, financingMethod?.name ?? null)
  // Opcional con cédula mal escrita: no se envía (nunca frena el ticket).
  const cedulaToSend = cedulaCheck.ok ? cedulaCheck.value : null

  /* ── Puente Kredix: Crédito Kredix (método de sistema) y productos con serial ── */
  // Sin el panel, o con credito=false (cobro de mesa: varias partes), «Crédito Kredix» no se ofrece.
  const metodos = kredix && kredix.credito !== false ? paymentMethods : paymentMethods.filter(m => !m.is_kredix)
  const [kredixEstado, setKredixEstado] = useState<KredixPanelEstado>({ requerido: false, listo: true, input: null, motivo: '' })
  const [snapKredix, setSnapKredix] = useState('')
  const kredixEntry = isMixed ? mixedEntries.find(e => e.method.is_kredix && entryAmt(e) > 0) : undefined
  const usaKredix = isMixed ? kredixEntry !== undefined : !!selectedMethod?.is_kredix
  const montoKredixUsd = isMixed ? (kredixEntry ? round2(entryUsd(kredixEntry)) : 0) : (usaKredix ? totalUsd : 0)
  const kredixOk = !kredix || !kredixEstado.requerido || kredixEstado.listo

  const singleRefRequired = !isMixed && selectedMethod != null && REFERENCE_TYPES.has(selectedMethod.type)
  const singleRefOk       = !singleRefRequired || reference.trim() !== ''

  // La tasa llega en milisegundos al abrir el POS: hasta entonces no se puede armar el pago en Bs (se reintenta sola).
  const rateReady = rate > 0
  const canConfirm = rateReady && (!ddNecesitaPin || ddPin.trim() !== '') && (isMixed
    ? mixedOk && mixedRefOk
    : !!selectedMethod && singleRefOk) && (!financingMethod || cedulaCheck.ok) && kredixOk

  /* ── Handlers ── */

  const handleReset = () => {
    setIsMixed(false); setSelectedMethod(null); setReference('')
    setReceivedBs(''); setMixedEntries([])
    setMethodRate(rate); setEditingRate(false); setRateStr(String(Math.round(rate)))
    setShowCreditoModal(false); setCreditTerms(null)
    setSaleResult(null)
    setSnapItems([]); setSnapPaymentMethod(''); setSnapDueDate(null)
    setDdAplicado(false); setDdPin(''); setSnapDdUsd(0); setSnapKredix('')
    onClose()
  }

  const handleSelectMethod = (m: PaymentMethod) => {
    setSelectedMethod(m)
    setCreditTerms(null)
    if (esMetodoUsd(m)) {
      setChangeMode('usd')
      setMethodRate(rate)
      setRateStr(String(Math.round(rate)))
    } else if (m.type !== 'credit') {
      setChangeMode('bs')
    }
    setReceivedBs('')
  }

  const handleRateBlur = () => {
    const parsed = parseFloat(rateStr)
    if (parsed > 0) setMethodRate(parsed)
    else setRateStr(String(Math.round(rate)))
    setEditingRate(false)
  }

  const buildSingle = (): PaymentInput[] => {
    if (!selectedMethod) return []
    if (esMetodoUsd(selectedMethod)) {
      const usdAmt = parseFloat(receivedBs) || totalUsd
      return [{
        payment_method_id: selectedMethod.id,
        amount_usd: usdAmt,
        amount_bs:  Math.round(usdAmt * methodRate * 100) / 100,
        reference:  reference || undefined,
      }]
    }
    const amtBs = parseFloat(receivedBs) || totalBs
    return [{
      payment_method_id: selectedMethod.id,
      amount_bs:  amtBs,
      amount_usd: Math.round(amtBs / rate * 100) / 100,
      reference:  reference || undefined,
    }]
  }

  // Método en Bs: amount_bs es lo escrito y amount_usd se deriva (como siempre). Método en $: amount_usd es lo escrito y
  // amount_bs se deriva con la tasa de la venta (mismo par que antes daba escribir su equivalente en Bs).
  const buildMixed = (): PaymentInput[] =>
    mixedEntries
      .filter((e) => entryAmt(e) > 0)
      .map((e) => esMetodoUsd(e.method)
        ? {
            payment_method_id: e.method.id,
            amount_bs:  round2(entryAmt(e) * rate),
            amount_usd: round2(entryAmt(e)),
            reference:  e.reference || undefined,
          }
        : {
            payment_method_id: e.method.id,
            amount_bs:  entryAmt(e),
            amount_usd: round2(entryAmt(e) / rate),
            reference:  e.reference || undefined,
          })

  const doConfirm = async (payments: PaymentInput[]) => {
    /* Snapshot sale data before onConfirm clears the ticket */
    const pmName = isMixed
      ? mixedEntries.filter(e => entryAmt(e) > 0).map(e => e.method.name).join(' + ')
      : selectedMethod?.name ?? ''
    setSnapItems([...items])
    setSnapPaymentMethod(pmName)
    setSnapDueDate(
      creditTerms?.due_date
        ? creditTerms.due_date.toISOString().slice(0, 10)
        : null
    )

    const dd: DescuentoDivisaPedido | undefined = ddCalc && ddPct !== null && ddCalc.descuentoUsd > 0
      ? { pct: ddPct, ...(ddNecesitaPin ? { auth_pin: ddPin.trim() } : {}) }
      : undefined
    setSnapDdUsd(dd && ddCalc ? ddCalc.descuentoUsd : 0)

    setLoading(true)
    try {
      const result = await onConfirm(payments, cedulaToSend, dd, kredix && kredixEstado.requerido && kredixEstado.input ? kredixEstado.input : undefined)
      setSnapKredix(result.kredix?.mensaje ?? '')
      setSaleResult(result)
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Error al procesar el pago', 'error')
    } finally {
      setLoading(false)
    }
  }

  const handleConfirm = async () => {
    if (selectedMethod?.type === 'credit' && !isMixed) {
      if (!clientId) { toast('Selecciona un cliente antes de vender a crédito', 'warning'); return }
      setShowCreditoModal(true)
      return
    }
    if (isMixed) {
      const missingRef = mixedEntries.find(
        (e) => entryAmt(e) > 0 && REFERENCE_TYPES.has(e.method.type) && !e.reference.trim()
      )
      if (missingRef) {
        toast(`Ingresa la referencia para ${missingRef.method.name}`, 'warning')
        return
      }
    }
    const payments = isMixed ? buildMixed() : buildSingle()
    if (!payments.length) { toast('Selecciona un método de pago', 'warning'); return }
    await doConfirm(payments)
  }

  const handleCreditoConfirm = async (terms: CreditTerms) => {
    setCreditTerms(terms)
    setShowCreditoModal(false)
    await doConfirm(buildSingle())
  }

  const toggleMixed = (m: PaymentMethod) =>
    setMixedEntries((prev) => {
      const exists = prev.find((e) => e.method.id === m.id)
      return exists
        ? prev.filter((e) => e.method.id !== m.id)
        : [...prev, { method: m, amount: '', reference: '' }]
    })

  const updateEntry = (id: number, field: keyof MixedEntry, val: string) =>
    setMixedEntries((prev) =>
      prev.map((e) => (e.method.id === id ? { ...e, [field]: val } : e))
    )

  const isUsdMethod = selectedMethod ? esMetodoUsd(selectedMethod) : false

  return (
    <>
      {/* ── Success panel — rendered outside Modal, full-screen overlay ── */}
      {saleResult && (
        <SuccessTicketPanel
          sale={{
            id:             saleResult.id,
            ticket_number:  saleResult.ticket_number,
            status:         saleResult.status,
            total_usd:      saleResult.total_usd,
            total_bs:       saleResult.total_bs,
            due_date:       snapDueDate,
            payment_method: snapPaymentMethod,
            rate:           rate,
            items:          snapItems,
            price_mode:     saleResult.price_mode,
            descuento_divisa_usd: snapDdUsd > 0 ? snapDdUsd : undefined,
            kredix_mensaje: snapKredix || undefined,
          }}
          businessName={businessName}
          onClose={handleReset}
        />
      )}

      <Modal
        open={open && !saleResult}
        onClose={handleReset}
        title="Procesar Pago"
        size="md"
        footer={
          <div className={styles.footer}>
            <Button variant="ghost" onClick={handleReset}>Cancelar</Button>
            <Button variant="primary" onClick={handleConfirm} loading={loading} disabled={!canConfirm}>
              {selectedMethod?.type === 'credit' && !creditTerms
                ? 'Configurar crédito →'
                : 'Confirmar Venta'}
            </Button>
          </div>
        }
      >
        <div className={styles.body}>
          {/* Total */}
          <div className={styles.totalDisplay}>
            {/* Sin tasa todavía: nunca un Bs calculado con un número inventado. */}
            <span className={styles.totalBs} data-testid="cobro-total-bs">
              {rateReady ? <>Bs.&nbsp;{totalBs.toLocaleString('es-VE', { minimumFractionDigits: 2 })}</> : 'Cargando tasa…'}
            </span>
            <span className={styles.totalUsd}>${totalUsd.toFixed(2)} USD</span>
            {/* IVA desconectado -- ver auditoría 2026-07-16, no borrar (riesgo
                fiscal: se mostraba "incluido" sin persistirse realmente). */}
            {false && totals.iva_usd > 0 && (
              <span className={styles.ivaLine}>IVA incl. ${totals.iva_usd.toFixed(2)}</span>
            )}
          </div>

          {/* Descuento por pago en divisa: línea discreta, solo con un método divisa elegido. Quitarlo es un toque. */}
          {ddVisible && descuentoDivisa && (
            <div className={`${styles.ddLinea} ${ddActivo ? styles.ddLineaActiva : ''}`} data-testid="dd-linea">
              <span className={styles.ddTexto}>Pago en divisa · descuento</span>
              <input
                type="text"
                inputMode="decimal"
                className={styles.ddPct}
                value={ddPctStr}
                onChange={(e) => setDdPctStr(e.target.value)}
                aria-label="Porcentaje de descuento por pago en divisa"
                data-testid="dd-pct"
                maxLength={5}
              />
              <span className={styles.ddTexto}>%</span>
              <Button
                variant={ddActivo ? 'ghost' : 'secondary'}
                size="sm"
                onClick={() => { setDdAplicado(!ddAplicado); setReceivedBs('') }}
                disabled={!ddAplicado && ddPct === null}
                data-testid="dd-aplicar"
              >
                {ddActivo ? 'Quitar' : 'Aplicar'}
              </Button>
              {ddCalc && (
                <span className={styles.ddAntesAhora} data-testid="dd-antes-ahora">
                  Antes ${fmt2(totalUsdBase)} → Ahora ${fmt2(ddCalc.totalUsd)}
                </span>
              )}
              {ddNecesitaPin && (
                <input
                  type="password"
                  inputMode="numeric"
                  className={styles.ddPin}
                  placeholder={`PIN (más de ${descuentoDivisa.pct} %)`}
                  value={ddPin}
                  onChange={(e) => setDdPin(e.target.value)}
                  aria-label="PIN de autorización del descuento"
                  data-testid="dd-pin"
                  maxLength={20}
                />
              )}
              {isMixed && <span className={styles.ddAyuda}>En pago mixto el descuento aplica solo a la parte pagada en divisa.</span>}
            </div>
          )}

          {/* Mode toggle */}
          <div className={styles.modeToggle}>
            <button
              className={`${styles.modeBtn} ${!isMixed ? styles.modeBtnActive : ''}`}
              onClick={() => setIsMixed(false)}
              type="button"
            >
              Un método
            </button>
            <button
              className={`${styles.modeBtn} ${isMixed ? styles.modeBtnActive : ''}`}
              onClick={() => setIsMixed(true)}
              type="button"
            >
              Pago mixto
            </button>
          </div>

          {!isMixed ? (
            <>
              {/* Methods grid */}
              <div className={styles.methodsGrid}>
                {metodos.map((m) => (
                  <button
                    key={m.id}
                    className={`${styles.methodCard} ${selectedMethod?.id === m.id ? styles.methodActive : ''}`}
                    onClick={() => handleSelectMethod(m)}
                    type="button"
                  >
                    <CreditCard size={18} aria-hidden="true" />
                    <span>{m.name}</span>
                  </button>
                ))}
              </div>

              {/* Credit summary (after CreditoModal confirmed) */}
              {creditTerms && selectedMethod?.type === 'credit' && (
                <div className={styles.creditSummary}>
                  <span className={styles.creditSummaryLabel}>Crédito a {creditTerms.credit_days} días</span>
                  <span className={styles.creditSummaryDue}>
                    Vence:{' '}
                    {creditTerms.due_date.toLocaleDateString('es-VE', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                </div>
              )}

              {/* Change / vuelto — only for non-credit methods */}
              {selectedMethod?.type !== 'credit' && (
                <div className={styles.changeSection}>
                  {/* Bs / USD toggle — hide for USD methods (already in USD mode) */}
                  {!isUsdMethod && (
                    <div className={styles.changeCurrencyToggle}>
                      <button
                        className={`${styles.currencyBtn} ${changeMode === 'bs' ? styles.currencyActive : ''}`}
                        onClick={() => setChangeMode('bs')}
                        type="button"
                      >Bs.</button>
                      <button
                        className={`${styles.currencyBtn} ${changeMode === 'usd' ? styles.currencyActive : ''}`}
                        onClick={() => setChangeMode('usd')}
                        type="button"
                      >USD</button>
                    </div>
                  )}

                  <input
                    type="text"
                    inputMode="decimal"
                    className={styles.receivedInput}
                    placeholder={isUsdMethod ? totalUsd.toFixed(2) : changeMode === 'bs' ? totalBs.toFixed(2) : totalUsd.toFixed(2)}
                    value={receivedBs}
                    onChange={(e) => setReceivedBs(e.target.value)}
                    aria-label={isUsdMethod ? 'Monto recibido (USD)' : 'Monto recibido'}
                    data-testid="cobro-recibido"
                  />

                  {/* BUG-01b: inline rate for USD methods */}
                  {isUsdMethod && (
                    <div className={styles.rateRow}>
                      <span className={styles.rateLabel}>Tasa</span>
                      {editingRate ? (
                        <input
                          type="text"
                          inputMode="decimal"
                          className={styles.rateInput}
                          value={rateStr}
                          onChange={(e) => {
                            setRateStr(e.target.value)
                            const p = parseFloat(e.target.value)
                            if (p > 0) setMethodRate(p)
                          }}
                          onBlur={handleRateBlur}
                          autoFocus
                          step="0.01"
                          min="1"
                          aria-label="Tasa de cambio"
                        />
                      ) : (
                        <button
                          type="button"
                          className={styles.rateValue}
                          onClick={() => setEditingRate(true)}
                          aria-label="Editar tasa de cambio"
                        >
                          {methodRate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          <Pencil size={11} aria-hidden="true" />
                        </button>
                      )}
                      {hasInput && (
                        <span className={styles.rateBsEquiv}>
                          = Bs.&nbsp;{(parseFloat(receivedBs) * methodRate).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      )}
                    </div>
                  )}

                  {/* BUG-01: vuelto / falta */}
                  {hasInput && isCovered && vueltoBs > 0.01 && (
                    <div className={styles.vueltoBox} data-testid="cobro-vuelto">
                      <span className={styles.vueltoLabel}>Vuelto</span>
                      <div className={styles.vueltoAmts}>
                        <span className={styles.vueltoMonto}>${vueltoUsd.toFixed(2)}</span>
                        <span className={styles.vueltoBs}>Bs. {vueltoBs.toFixed(2)}</span>
                      </div>
                    </div>
                  )}
                  {hasInput && !isCovered && faltaBs > 0.01 && (
                    <div className={styles.faltaBox} data-testid="cobro-falta">
                      <span>Falta por cubrir</span>
                      <div className={styles.vueltoAmts}>
                        <span className={styles.faltaMonto}>${faltaUsd.toFixed(2)}</span>
                        <span className={styles.vueltoBs}>Bs. {faltaBs.toFixed(2)}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Reference field — obligatoria para REFERENCE_TYPES */}
              {selectedMethod && REFERENCE_TYPES.has(selectedMethod.type) && (
                <div className={styles.referenceField}>
                  <label className={styles.fieldLabel}>
                    Referencia <span className={styles.requiredMark} aria-hidden="true">*</span>
                  </label>
                  <input
                    type="text"
                    className={`${styles.textInput} ${!reference.trim() ? styles.inputRequired : ''}`}
                    placeholder="Número de confirmación o referencia"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    maxLength={60}
                    required
                    aria-required="true"
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <div className={styles.mixedList}>
                {metodos.map((m) => {
                  const entry = mixedEntries.find((e) => e.method.id === m.id)
                  return (
                    <div key={m.id} className={`${styles.mixedRow} ${entry ? styles.mixedRowActive : ''}`}>
                      <button
                        className={styles.mixedToggleBtn}
                        onClick={() => toggleMixed(m)}
                        aria-pressed={!!entry}
                        type="button"
                      >
                        <CreditCard size={15} aria-hidden="true" />
                        <span>{m.name}</span>
                      </button>
                      {entry && (
                        <div className={styles.mixedInputs}>
                          {/* El campo va en la moneda de SU método: $ para métodos USD, Bs. para los demás. */}
                          <span className={styles.mixedSymbol} aria-hidden="true">{simboloMoneda(m)}</span>
                          <input
                            type="text"
                            inputMode="decimal"
                            className={styles.mixedAmountInput}
                            placeholder={esMetodoUsd(m) ? '0.00 $' : '0,00 Bs.'}
                            value={entry.amount}
                            onChange={(e) => updateEntry(m.id, 'amount', e.target.value)}
                            aria-label={`Monto en ${esMetodoUsd(m) ? 'USD' : 'Bs.'} para ${m.name}`}
                            data-testid={`mixto-monto-${m.id}`}
                          />
                          {REFERENCE_TYPES.has(m.type) && (
                            <input
                              type="text"
                              className={styles.mixedRefInput}
                              placeholder="Referencia"
                              value={entry.reference}
                              onChange={(e) => updateEntry(m.id, 'reference', e.target.value)}
                              maxLength={30}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              <div className={`${styles.mixedStatus} ${mixedOk ? styles.mixedStatusOk : styles.mixedStatusPending}`} data-testid="mixto-estado">
                {!mixedOk
                  ? `Faltan $${mixedDiffUsd.toFixed(2)} · Bs. ${mixedDiff.toFixed(2)}`
                  : `Cubierto${mixedDiff < -0.01 ? ` · Vuelto $${mixedDiffUsd.toFixed(2)} · Bs. ${Math.abs(mixedDiff).toFixed(2)}` : ''}`}
              </div>
            </>
          )}

          {/* Puente Kredix: cliente de Kredix, frecuencia y plazo del crédito, y seriales (solo si aplica a este cobro). */}
          {kredix && (
            <KredixCobroPanel
              open={open}
              usaCredito={usaKredix}
              montoCreditoUsd={montoKredixUsd}
              totalUsd={totalUsd}
              rate={rate}
              items={kredix.items}
              documento={kredix.documento}
              clientId={clientId ?? null}
              onCliente={kredix.onCliente}
              onChange={setKredixEstado}
            />
          )}
          {kredix && kredixEstado.requerido && !kredixEstado.listo && kredixEstado.motivo && (
            <p className={styles.cedulaHint} data-testid="kredix-falta">{kredixEstado.motivo}</p>
          )}

          {/* Cédula: obligatoria con financiadora; si no, opción discreta que nunca bloquea */}
          {financingMethod || showCedula || cedula.trim() ? (
            <div className={styles.referenceField}>
              <label className={styles.fieldLabel} htmlFor="cobro-cedula">
                Cédula{financingMethod
                  ? <span className={styles.requiredMark} aria-hidden="true"> *</span>
                  : ' (opcional)'}
              </label>
              <input
                id="cobro-cedula"
                type="text"
                autoComplete="off"
                className={`${styles.textInput} ${financingMethod && !cedulaCheck.ok ? styles.inputRequired : ''}`}
                placeholder="V-12345678"
                value={cedula}
                onChange={(e) => setCedula(e.target.value)}
                maxLength={20}
                aria-required={!!financingMethod}
              />
              {!cedulaCheck.ok && (financingMethod || cedula.trim()) && (
                <span className={styles.cedulaHint}>
                  {financingMethod ? cedulaCheck.message : `${cedulaCheck.message} Si no se corrige, no se guardará.`}
                </span>
              )}
            </div>
          ) : (
            <button type="button" className={styles.cedulaToggle} onClick={() => setShowCedula(true)}>
              Agregar cédula (opcional)
            </button>
          )}
        </div>
      </Modal>

      {/* B2: CreditoModal — z-modal-top so it renders above CobroModal */}
      <CreditoModal
        open={showCreditoModal}
        onClose={() => setShowCreditoModal(false)}
        onConfirm={handleCreditoConfirm}
        totalUsd={totalUsd}
      />
    </>
  )
}
