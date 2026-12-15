'use client'

import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { X, MessageCircle, ShoppingBag, Plus, Minus, CheckCircle, Loader2, MapPin } from 'lucide-react'
import { useCart, optionsKeyOf } from './CartContext'
import { normalizePhone } from '@/lib/utils'
import { track, getPulsoOrderContext } from '@/lib/pulso-client'
import { fmtUsd, fmtBs, isValidVePhone, currencyVisibility } from './catalogUtils'
import type { PaymentMethod } from './CatalogoGrid'
import { checkCedula, normalizeCedula } from '@/lib/cedula'
import { CheckoutPaymentKind } from '@/components/catalog/CheckoutPaymentKind'
import { useCheckoutFinancing } from '@/components/catalog/CheckoutFinancing'
import { useCobroFlags } from '@/components/catalog/CobroFlags'
import { BS_GENERICO, type CartPayMethod } from '@/lib/cart-pay'
import type { PaymentKind } from '@/types/financing'
import { clearCheckoutMemory, loadCheckoutMemory, saveCheckoutMemory } from '@/lib/checkout-memory'
import type { PublicShippingMethod, SavedAddressResponse } from '@/types/shipping'
import styles from './catalogo.module.css'

interface OrderErrorBody {
  error?: string
  field?: string
}

const RATE_LIMIT_FALLBACK = 'Demasiados intentos. Espera unos minutos e intenta de nuevo.'

interface DeliveryZone {
  nombre: string
  precio: number
}

interface DeliveryInfo {
  enabled:      boolean
  fee_default?: number
  zones?:       DeliveryZone[]
}

interface Props {
  slug:           string
  rate:           number
  currency:       string
  paymentMethods: PaymentMethod[]
}

// EXCEPCIÓN DOCUMENTADA — Sprint 35.1 (movida desde CatalogoGrid)
// Colores de confeti para animación de celebración post-pedido.
// Uso puramente decorativo/animación — no UI funcional ni semántico.
const CONFETTI_COLORS = ['#3B82F6', '#FF6B35', '#FFD700', '#10B981', '#F472B6', '#8B5CF6', '#EF4444', '#06B6D4']

const confettiParticles = Array.from({ length: 60 }, (_, i) => ({
  id: i,
  style: {
    left:              `${(i * 1.7 % 10) * 10}%`,
    animationDelay:    `${(i * 0.13) % 2.5}s`,
    animationDuration: `${2 + (i * 0.19) % 2}s`,
    background:        CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    width:             `${8 + (i % 6)}px`,
    height:            `${8 + (i % 4)}px`,
    borderRadius:      i % 3 === 0 ? '50%' : '3px',
  },
}))

// Drawer del carrito + checkout multipaso — compartido por las 3 rutas del
// catálogo (home, /productos, /p/[id]) vía CartContext.
export function CartDrawer({ slug, rate, currency, paymentMethods }: Props) {
  const { showUsd, showBs } = currencyVisibility(currency)
  const {
    cart, totalItems, subtotalUsd,
    cartOpen, setCartOpen,
    checkoutOpen, setCheckoutOpen,
    updateCartQty, removeFromCart, clearCart,
  } = useCart()

  const [cName,          setCName]          = useState('')
  const [cPhone,         setCPhone]         = useState('')
  const [phoneError,     setPhoneError]     = useState(false)
  const [cRef,           setCRef]           = useState('')
  // Formas de pago ya filtradas por "Cobro y precios" (layout del catálogo): Divisa y Bs no se mezclan, "solo $" no ofrece Bs,
  // y sin método Bs real queda la opción genérica "Bs · tasa BCV" (método 'Bs', igual que la Carta). Cashea se elige como forma de pago.
  const { pay, bsSoloTotal } = useCobroFlags()
  const bsOption     = pay.bs.length > 0 || pay.bsGenerico
  const divisaOption = pay.divisa.length > 0
  const methodsOf = (k: PaymentKind): CartPayMethod[] =>
    k === 'divisa' ? pay.divisa : k === 'bs' ? (pay.bs.length > 0 ? pay.bs : pay.bsGenerico ? [BS_GENERICO] : []) : []
  const firstKind: PaymentKind = bsOption ? 'bs' : 'divisa'
  const [cPayment,       setCPayment]       = useState(methodsOf(firstKind)[0]?.name ?? '')
  const [cKind,          setCKind]          = useState<PaymentKind>(firstKind)
  const { financing, excludedIds } = useCheckoutFinancing()
  const [cCedula,        setCCedula]        = useState('')
  const [cedulaError,    setCedulaError]    = useState<string | null>(null)
  // Financiadora = campo is_financing del método elegido (nunca el nombre).
  const casheaName = paymentMethods.find(pm => pm.is_financing)?.name ?? financing?.name ?? 'Cashea'
  const isCashea = cKind === 'cashea' && financing !== null
  // La lista depende del tipo elegido: Divisa → métodos Divisa; Bs → métodos Bs; Cashea → ninguna.
  const regularMethods = isCashea ? [] : methodsOf(cKind)
  const financingMethod = isCashea ? { name: casheaName } : null
  const effectivePayment = isCashea ? casheaName : cPayment
  // Productos del carrito que no aplican a Cashea (se avisa antes del 409).
  const blockedNames = Array.from(new Set(cart.filter(i => excludedIds.includes(i.product_id)).map(i => i.name)))
  const [checkoutStep,    setCheckoutStep]    = useState<1 | 2 | 3>(1)
  const [deliveryType,    setDeliveryType]    = useState<'pickup' | 'delivery'>('pickup')
  const [recipientName,   setRecipientName]   = useState('')
  const [deliveryAddress, setDeliveryAddress] = useState('')
  const [delivery,       setDelivery]       = useState<DeliveryInfo | null>(null)
  const [zoneIdx,        setZoneIdx]        = useState(-1)
  const [gpsLoading,     setGpsLoading]     = useState(false)
  const [gpsError,       setGpsError]       = useState('')
  const [submitting,     setSubmitting]     = useState(false)
  const [submitted,      setSubmitted]      = useState(false)
  // Sin esto, un pedido que falla (stock, 422, red) no mostraba NADA -- el botón
  // "Enviar" parecía no hacer nada (fachada de éxito). Ver handleCheckout.
  const [checkoutError,  setCheckoutError]  = useState<string | null>(null)
  // Métodos de envío del negocio (vacío = envío como antes, sin shipping_method_id).
  const [methods,        setMethods]        = useState<PublicShippingMethod[]>([])
  const [methodId,       setMethodId]       = useState<number | null>(null)
  // Solo un booleano del servidor: la dirección guardada y los datos de la persona nunca llegan aquí.
  const [hasSaved,       setHasSaved]       = useState(false)
  const [useSaved,       setUseSaved]       = useState(false)
  // Oficina de destino (solo con requires_branch): viaja como branch_office, aparte de la dirección.
  const [branchOffice,   setBranchOffice]   = useState('')
  // Aviso "Usamos tus datos del último pedido" (memoria de ESTE dispositivo).
  const [memoryNotice,   setMemoryNotice]   = useState(false)

  const nameRef = useRef<HTMLInputElement>(null)
  // Productos que se sacaron del carrito guardado porque ahora son "Solo consulta" (o se ocultaron).
  const [dropped, setDropped] = useState<{ names: string; waUrl: string } | null>(null)

  /** false = se quitó algo (queda el aviso en el carrito). Si no se puede consultar, no toca nada: el pedido igual lo valida el servidor. */
  const revalidateCart = async (): Promise<boolean> => {
    if (cart.length === 0) return true
    try {
      const ids = Array.from(new Set(cart.map(i => i.product_id))).join(',')
      const res = await fetch(`/api/catalog/${slug}/cart-check?ids=${ids}`, { cache: 'no-store' })
      if (!res.ok) return true
      const { available, phone } = await res.json() as { available: number[]; phone: string }
      const gone = cart.filter(i => !available.includes(i.product_id))
      if (gone.length === 0) return true
      gone.forEach(i => removeFromCart(i.product_id, i.variant_id, i.note, optionsKeyOf(i.options)))
      const names  = Array.from(new Set(gone.map(i => i.name))).join(', ')
      const digits = normalizePhone(phone)
      setDropped({ names, waUrl: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(`Hola, quiero información sobre: ${names}.`)}` : '' })
      setCheckoutOpen(false)
      setCartOpen(true)
      return false
    } catch {
      return true
    }
  }

  // Pulso: un evento al entrar a cada paso del pedido (sin datos personales).
  useEffect(() => {
    if (!checkoutOpen) { failedFields.current.clear(); return }
    track({ type: checkoutStep === 1 ? 'checkout_contacto' : checkoutStep === 2 ? 'checkout_entrega' : 'checkout_pago' })
  }, [checkoutOpen, checkoutStep])
  // Pulso: validación fallida; viaja solo el nombre del campo, nunca lo escrito.
  const failedFields = useRef<Set<string>>(new Set())
  const checkoutFail = (field: string): void => {
    if (failedFields.current.has(field)) return // una vez por campo y por apertura: no infla el embudo
    failedFields.current.add(field)
    track({ type: 'checkout_error', query: field })
  }

  // Cada vez que se abre el carrito o el checkout.
  useEffect(() => {
    if (cartOpen || checkoutOpen) void revalidateCart()
    else setDropped(null) // el aviso se ve una vez: al cerrar el carrito ya está leído
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartOpen, checkoutOpen])
  const selectedMethod = methods.find(m => m.id === methodId) ?? null

  const subtotalBs = subtotalUsd * rate
  // Doble precio: solo si el negocio acepta divisas Y al menos una línea tiene precio divisa menor al Full.
  const unitDivisa = (i: { price_usd: number; divisa_usd?: number }): number => (divisaOption && i.divisa_usd !== undefined && i.divisa_usd < i.price_usd ? i.divisa_usd : i.price_usd)
  const subtotalDivisaUsd = cart.reduce((a, i) => a + i.qty * unitDivisa(i), 0)
  const dualPrice = showUsd && subtotalDivisaUsd < subtotalUsd
  // El total que se le muestra depende de cómo paga: divisas = precio divisa; Bs o Cashea = precio Full.
  const payingDivisa = dualPrice && !isCashea && cKind === 'divisa'
  const orderSubtotalUsd = payingDivisa ? subtotalDivisaUsd : subtotalUsd

  const hasZones    = !!delivery?.enabled && (delivery.zones?.length ?? 0) > 0
  const hasFreeZone = !!delivery?.enabled && (delivery.zones?.length ?? 0) === 0
  const deliveryCost = deliveryType !== 'delivery'
    ? 0
    : hasZones
      ? (zoneIdx >= 0 ? delivery!.zones![zoneIdx].precio : 0)
      : hasFreeZone
        ? (delivery!.fee_default ?? 0)
        : 0
  const checkoutTotalUsd = orderSubtotalUsd + deliveryCost

  // Scroll lock — cart drawer y checkout modal viven encima de cualquier página.
  useEffect(() => {
    const locked = cartOpen || checkoutOpen
    document.body.style.overflow = locked ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [cartOpen, checkoutOpen])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (checkoutOpen && !submitting) { setCheckoutOpen(false); return }
      if (cartOpen) setCartOpen(false)
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [cartOpen, checkoutOpen, submitting, setCartOpen, setCheckoutOpen])

  useEffect(() => {
    if (!checkoutOpen) return
    // No le roba el foco a un campo que el cliente (o el autocompletado) ya enfocó: antes el texto del teléfono caía en el nombre.
    const t = setTimeout(() => {
      const a = document.activeElement
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) return
      nameRef.current?.focus()
    }, 80)
    return () => clearTimeout(t)
  }, [checkoutOpen])

  // Mismo dispositivo: precarga los datos del último pedido (solo localStorage; "No soy yo" los borra).
  useEffect(() => {
    if (!checkoutOpen) return
    const m = loadCheckoutMemory(slug)
    if (!m) return
    setCName(prev => prev || m.name)
    setCPhone(prev => prev || m.phone)
    setCCedula(prev => prev || m.cedula)
    if (m.methodId !== null) setMethodId(prev => prev ?? m.methodId)
    setBranchOffice(prev => prev || m.branchOffice)
    setDeliveryAddress(prev => prev || m.address)
    setMemoryNotice(true)
  }, [checkoutOpen, slug])

  const handleNotMe = () => {
    clearCheckoutMemory(slug)
    setCName(''); setCPhone(''); setCCedula(''); setCedulaError(null); setPhoneError(false)
    setMethodId(null); setBranchOffice(''); setDeliveryAddress(''); setMemoryNotice(false)
  }

  // Zona de delivery — se consulta cada vez que se abre "Antes de enviar"
  useEffect(() => {
    if (!checkoutOpen) return
    fetch(`/api/public/delivery/${slug}`)
      .then(r => r.ok ? r.json() : null)
      .then((j: DeliveryInfo | null) => { if (j) setDelivery(j) })
      .catch(() => {})
  }, [checkoutOpen, slug])

  useEffect(() => {
    if (!checkoutOpen) return
    fetch(`/api/catalog/${slug}/shipping-methods`)
      .then(r => r.ok ? r.json() : null)
      .then((j: { methods?: PublicShippingMethod[] } | null) => { if (j?.methods) setMethods(j.methods.filter(m => m.kind !== 'pickup')) })
      .catch(() => {})
  }, [checkoutOpen, slug])

  // "Misma dirección guardada": se consulta cuando cédula Y teléfono son válidos.
  // Cualquier cambio de esos campos invalida la oferta; 429/errores = sin oferta.
  useEffect(() => {
    setHasSaved(false)
    setUseSaved(false)
    const cedNorm = normalizeCedula(cCedula)
    if (!checkoutOpen || !cedNorm || !isValidVePhone(cPhone)) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      fetch(`/api/catalog/${slug}/saved-address`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ customer_cedula: cedNorm, customer_phone: cPhone.trim() }),
        signal:  ctrl.signal,
      })
        .then(r => r.ok ? r.json() : null)
        .then((j: SavedAddressResponse | null) => {
          if (j?.has_saved_address === true) setHasSaved(true)
        })
        .catch(() => {})
    }, 400)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [checkoutOpen, slug, cCedula, cPhone])

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setGpsError('Tu navegador no soporta geolocalización.')
      return
    }
    setGpsError('')
    setGpsLoading(true)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json`,
          )
          if (!res.ok) throw new Error()
          const data = await res.json() as { display_name?: string }
          if (data.display_name) setDeliveryAddress(data.display_name)
          else setGpsError('No se pudo determinar la dirección.')
        } catch {
          setGpsError('No se pudo obtener la dirección. Intenta escribirla.')
        } finally {
          setGpsLoading(false)
        }
      },
      () => {
        setGpsError('No se pudo acceder a tu ubicación. Revisa los permisos.')
        setGpsLoading(false)
      },
    )
  }

  const handleCheckout = async () => {
    if (!cName.trim() || !cPhone.trim() || !effectivePayment.trim() || cart.length === 0) return
    if (isCashea && blockedNames.length > 0) return
    if (!isValidVePhone(cPhone)) { setPhoneError(true); checkoutFail('customer_phone'); return }
    const isDelivery = deliveryType === 'delivery'
    // Cédula opcional (solo Cashea la exige, V/E): se manda lo escrito; el servidor la normaliza y, si viene mal, marca el pedido para revisar.
    const cedulaCheck = financingMethod
      ? checkCedula(cCedula, financingMethod.name, false)
      : { ok: true as const, value: cCedula.trim() }
    if (!cedulaCheck.ok) { setCedulaError(cedulaCheck.message); checkoutFail('customer_cedula'); setCheckoutStep(1); return }
    // Envío sin bloqueo: método, oficina y dirección se piden, pero si faltan el pedido entra "por completar" y el negocio los confirma.
    const branchNeeded = isDelivery && !!selectedMethod?.requires_branch && branchOffice.trim().length >= 3
    const useSavedNow = isDelivery && useSaved
    setCedulaError(null)
    setSubmitting(true)
    setCheckoutError(null)
    try {
      if (!await revalidateCart()) return
      const baseRef = cRef.trim() || 'Sin especificar'
      const referenceWithZone = deliveryType !== 'delivery'
        ? baseRef
        : hasZones
          ? `${baseRef} · Zona: ${delivery!.zones![zoneIdx].nombre} · Costo delivery: ${fmtUsd(delivery!.zones![zoneIdx].precio)}`
          : hasFreeZone
            ? `${baseRef}${deliveryAddress.trim() ? ` · Dirección: ${deliveryAddress.trim()}` : ''} · Costo delivery: ${fmtUsd(delivery!.fee_default ?? 0)}`
            : baseRef

      const res = await fetch(`/api/catalog/${slug}/order`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          items:              cart.map(i => ({ product_id: i.product_id, qty: i.qty, variant_id: i.variant_id })),
          customer_name:      cName.trim(),
          customer_phone:     cPhone.trim(),
          customer_reference: referenceWithZone,
          payment_method:     effectivePayment,
          payment_kind:       isCashea ? 'cashea' : cKind,
          customer_cedula:    cedulaCheck.value || null,
          delivery_type:      deliveryType,
          recipient_name:     recipientName.trim() || null,
          delivery_address:   useSavedNow ? null : deliveryAddress.trim() || null,
          ...(useSavedNow ? { use_saved_address: true } : {}),
          ...(isDelivery && methods.length > 0 ? { shipping_method_id: selectedMethod?.id ?? null } : {}),
          ...(branchNeeded ? { branch_office: branchOffice.trim().slice(0, 120) } : {}),
          pulso:              getPulsoOrderContext() ?? undefined,
        }),
      })

      if (res.ok) {
        saveCheckoutMemory(slug, { name: cName.trim(), cedula: cedulaCheck.value ?? '', phone: cPhone.trim(), methodId: selectedMethod?.id ?? null, branchOffice: branchOffice.trim(), address: deliveryAddress.trim() })
        const data = await res.json() as { whatsapp_url: string | null }
        if (!data.whatsapp_url) {
          // Pedido creado pero el negocio no tiene WhatsApp configurado -> sin este aviso
          // el cliente creía que "no pasó nada". Se le da su número de pedido igual.
          setCheckoutError('Tu pedido se registró, pero este negocio aún no tiene WhatsApp configurado. Contáctalo directamente para coordinar.')
          clearCart()
          return
        }
        setSubmitted(true)
        window.open(data.whatsapp_url, '_blank', 'noopener,noreferrer')
        clearCart()
        setTimeout(() => {
          setSubmitted(false)
          setCheckoutOpen(false)
          setCartOpen(false)
          setCName(''); setCPhone(''); setCRef(''); setCCedula(''); setCedulaError(null)
          setCPayment(methodsOf(firstKind)[0]?.name ?? ''); setCKind(firstKind)
          setZoneIdx(-1)
          setCheckoutStep(1); setDeliveryType('pickup'); setRecipientName(''); setDeliveryAddress('')
          setMethodId(null); setHasSaved(false); setUseSaved(false); setBranchOffice(''); setMemoryNotice(false)
        }, 3000)
      } else {
        // 409 stock, 422 validación, 429 límite: mensajes del contrato (no revelan si la cédula existe).
        const data = await res.json().catch(() => null) as OrderErrorBody | null
        const fallback = res.status === 429 ? RATE_LIMIT_FALLBACK : 'No se pudo enviar el pedido. Revisa los datos e intenta de nuevo.'
        const message = data?.error ?? fallback
        if (res.status === 422 && data?.field && /^[a-z_]{2,30}$/.test(data.field)) checkoutFail(data.field)
        if (res.status === 422 && data?.field === 'customer_cedula') {
          setCedulaError(message); setCheckoutStep(1)
        } else if (res.status === 422 && data?.field === 'customer_phone') {
          setPhoneError(true); setCheckoutStep(1)
        } else if (res.status === 422 && data?.field === 'delivery_address' && useSavedNow) {
          // Mensaje único del contrato: se vuelve al campo de dirección normal.
          setUseSaved(false); setCheckoutError(message); setCheckoutStep(2)
        } else if (res.status === 422 && (data?.field === 'delivery' || data?.field === 'shipping_method_id' || data?.field === 'branch_office')) {
          setCheckoutError(message); setCheckoutStep(2)
        } else {
          setCheckoutError(message)
        }
      }
    } catch {
      setCheckoutError('Error de conexión. Revisa tu internet e intenta de nuevo.')
    }
    finally { setSubmitting(false) }
  }

  return (
    <>
      {/* ── Cart drawer backdrop ────────────────────────────────── */}
      {cartOpen && (
        <div
          className={styles.drawerBackdrop}
          aria-hidden="true"
          onClick={() => { if (!checkoutOpen) setCartOpen(false) }}
        />
      )}

      {/* ── Cart drawer ─────────────────────────────────────────── */}
      {cartOpen && (
        <div className={styles.drawer} role="dialog" aria-modal="true" aria-label="Mi Pedido">
          <div className={styles.drawerHeader}>
            <div className={styles.drawerTitleGroup}>
              <h2 className={styles.drawerTitle}>Mi Pedido</h2>
              <span className={styles.drawerSubtitle}>{totalItems === 1 ? '1 producto' : `${totalItems} productos`}</span>
            </div>
            <button
              type="button"
              className={styles.drawerClose}
              onClick={() => setCartOpen(false)}
              aria-label="Cerrar carrito"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className={styles.drawerItems}>
            {dropped && (
              <div className={styles.drawerNotice} role="alert">
                <p>Quitamos {dropped.names} del carrito: ahora se consulta por WhatsApp.</p>
                {dropped.waUrl && (
                  <a href={dropped.waUrl} target="_blank" rel="noopener noreferrer" className={styles.drawerNoticeBtn}>
                    <MessageCircle size={18} aria-hidden="true" />
                    Consultar por WhatsApp
                  </a>
                )}
              </div>
            )}
            {cart.length === 0 ? (
              <div className={styles.drawerEmpty}>
                <ShoppingBag size={40} strokeWidth={1.25} aria-hidden="true" />
                <p className={styles.drawerEmptyText}>
                  Tu carrito está vacío.<br />Agrega productos para ordenar.
                </p>
              </div>
            ) : (
              cart.map(item => (
                <div key={`${item.product_id}-${item.variant_id ?? 'base'}`} className={styles.drawerItem}>
                  <div className={styles.drawerItemThumb}>
                    {item.image_url ? (
                      <img src={item.image_url} alt={item.name} />
                    ) : (
                      <div className={`${styles.drawerItemThumbFallback} ${styles.gradDefault}`}>
                        {item.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className={styles.drawerItemInfo}>
                    <span className={styles.drawerItemName}>{item.name}</span>
                    {item.variant_label && (
                      <span className={styles.drawerItemVariant}>{item.variant_label}</span>
                    )}
                    {showUsd && unitDivisa(item) < item.price_usd ? (
                      <span className={styles.drawerItemPrice} data-testid="cart-line-prices">
                        {fmtUsd(unitDivisa(item))} en divisas · {fmtUsd(item.price_usd)} en Bs o Cashea
                      </span>
                    ) : showUsd && (
                      <span className={styles.drawerItemPrice}>{fmtUsd(item.price_usd)} c/u</span>
                    )}
                    {showBs && !bsSoloTotal && (
                      <span className={styles.drawerItemPriceBs}>{fmtBs(item.price_usd * rate)} c/u</span>
                    )}
                    <span className={styles.drawerItemSubtotal}>
                      {showUsd
                        ? fmtUsd(item.qty * (dualPrice ? unitDivisa(item) : item.price_usd))
                        : fmtBs(item.qty * item.price_usd * rate)}
                    </span>
                  </div>
                  <div className={styles.drawerQtyCtrl}>
                    <button
                      type="button"
                      className={styles.drawerQtyBtn}
                      onClick={() => updateCartQty(item.product_id, item.variant_id, -1)}
                      aria-label={`Reducir cantidad de ${item.name}`}
                    >
                      <Minus size={12} />
                    </button>
                    <span className={styles.drawerQtyNum}>{item.qty}</span>
                    <button
                      type="button"
                      className={styles.drawerQtyBtn}
                      onClick={() => updateCartQty(item.product_id, item.variant_id, 1)}
                      aria-label={`Aumentar cantidad de ${item.name}`}
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {cart.length > 0 && (
            <div className={styles.drawerFooter}>
              <div className={styles.drawerTotals}>
                {dualPrice ? (
                  <div className={styles.drawerTotalRow} data-testid="cart-total-divisa">
                    <span className={styles.drawerTotalLabel}>Subtotal en divisas</span>
                    <span className={styles.drawerTotalUsd}>{fmtUsd(subtotalDivisaUsd)}</span>
                  </div>
                ) : null}
                <div className={styles.drawerTotalRow}>
                  <span className={styles.drawerTotalLabel}>{dualPrice ? 'Subtotal en Bs o Cashea' : 'Subtotal'}</span>
                  <span className={showUsd ? styles.drawerTotalUsd : styles.drawerTotalBs} data-testid="cart-total-full">
                    {showUsd ? fmtUsd(subtotalUsd) : fmtBs(subtotalBs)}
                  </span>
                </div>
                {/* Fila entera bajo el condicional, no solo el monto: el label
                    "Equivalente Bs." es texto fijo y quedaría vivo solo. */}
                {showUsd && showBs && (
                  <div className={styles.drawerTotalRow}>
                    <span className={styles.drawerTotalLabel}>Equivalente Bs.</span>
                    <span className={styles.drawerTotalBs}>{fmtBs(subtotalBs)}</span>
                  </div>
                )}
              </div>
              <button
                type="button"
                className={styles.drawerWaBtn}
                onClick={() => setCheckoutOpen(true)}
              >
                <MessageCircle size={18} aria-hidden="true" />
                Continuar con el pedido
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Checkout modal — multipaso ──────────────────────────── */}
      {checkoutOpen && !submitted && (
        <div
          className={styles.checkoutOverlay}
          onClick={e => { if (e.target === e.currentTarget && !submitting) setCheckoutOpen(false) }}
        >
          <div className={styles.checkoutModal} role="dialog" aria-modal="true" aria-label="Completar pedido">

            {/* Stepper */}
            <div className={styles.checkoutStepper}>
              {([
                { n: 1, label: 'Contacto' },
                { n: 2, label: 'Entrega'  },
                { n: 3, label: 'Pago'     },
              ] as { n: 1|2|3; label: string }[]).map(({ n, label }, idx) => (
                <div key={n} className={styles.stepperItem}>
                  {idx > 0 && (
                    <div className={`${styles.stepperLine} ${checkoutStep > idx ? styles.done : ''}`} />
                  )}
                  <div className={styles.stepperDotWrapper}>
                    <div className={`${styles.stepperDot} ${
                      checkoutStep === n ? styles.stepperDotActive :
                      checkoutStep > n  ? styles.stepperDotDone   :
                                          styles.stepperDotPending
                    }`}>
                      {checkoutStep > n ? '✓' : n}
                    </div>
                    <span className={`${styles.stepperLabel} ${checkoutStep === n ? styles.stepperLabelActive : ''}`}>
                      {label}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* PASO 1 — Contacto */}
            {checkoutStep === 1 && (
              <>
                <p className={styles.checkoutStepLabel}>Paso 1</p>
                <h3 className={styles.checkoutStepTitle}>Contacto</h3>
                {memoryNotice && (
                  <p className={styles.checkoutMemory} role="status" data-testid="checkout-memory-notice">
                    Usamos tus datos del último pedido ·{' '}
                    <button type="button" className={styles.checkoutMemoryBtn} onClick={() => setMemoryNotice(false)}>Cambiar</button>{' '}·{' '}
                    <button type="button" className={styles.checkoutMemoryBtn} data-testid="checkout-not-me" onClick={handleNotMe}>No soy yo</button>
                  </p>
                )}
                <div className={styles.checkoutFields}>
                  <div className={styles.checkoutFieldGroup}>
                    <label className={styles.checkoutLabel} htmlFor="co-name">
                      Nombre <span className={styles.checkoutRequired}>*</span>
                    </label>
                    <input
                      ref={nameRef}
                      id="co-name"
                      type="text"
                      autoComplete="name"
                      className={styles.checkoutInput}
                      data-testid="checkout-name"
                      value={cName}
                      onChange={e => setCName(e.target.value)}
                      placeholder="Tu nombre completo"
                      disabled={submitting}
                    />
                  </div>
                  <div className={styles.checkoutFieldGroup}>
                    <label className={styles.checkoutLabel} htmlFor="co-phone">
                      WhatsApp <span className={styles.checkoutRequired}>*</span>
                    </label>
                    <input
                      id="co-phone"
                      data-testid="checkout-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      className={`${styles.checkoutInput} ${phoneError ? styles.checkoutInputError : ''}`}
                      value={cPhone}
                      onChange={e => { setCPhone(e.target.value); if (phoneError) setPhoneError(false) }}
                      onBlur={() => { if (cPhone.trim() && !isValidVePhone(cPhone)) { setPhoneError(true); checkoutFail('customer_phone') } }}
                      placeholder="0412XXXXXXX"
                      aria-invalid={phoneError}
                      disabled={submitting}
                    />
                    {phoneError && (
                      <span className={styles.checkoutFieldError}>
                        Escribe tu teléfono con 10 u 11 dígitos, por ejemplo 04241234567.
                      </span>
                    )}
                  </div>
                  <div className={styles.checkoutFieldGroup}>
                    <label className={styles.checkoutLabel} htmlFor="co-cedula">
                      Cédula <span className={styles.checkoutOptional}>(opcional)</span>
                    </label>
                    <input
                      id="co-cedula"
                      data-testid="checkout-cedula"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      className={`${styles.checkoutInput} ${cedulaError ? styles.checkoutInputError : ''}`}
                      value={cCedula}
                      onChange={e => { setCCedula(e.target.value); if (cedulaError) setCedulaError(null) }}
                      placeholder="12345678"
                      aria-invalid={cedulaError !== null}
                      disabled={submitting}
                    />
                    <span
                      className={cedulaError ? styles.checkoutFieldError : styles.checkoutOptional}
                      data-testid={cedulaError ? 'checkout-cedula-error' : undefined}
                    >
                      {cedulaError ?? (financingMethod
                        ? `${financingMethod.name} necesita tu cédula para crear el enlace de pago.`
                        : 'Opcional. Con los números alcanza (V por defecto).')}
                    </span>
                  </div>
                  <div className={styles.checkoutFieldGroup}>
                    <label className={styles.checkoutLabel} htmlFor="co-ref">
                      Referencia / Sector <span className={styles.checkoutOptional}>(opcional)</span>
                    </label>
                    <input
                      id="co-ref"
                      type="text"
                      className={styles.checkoutInput}
                      value={cRef}
                      onChange={e => setCRef(e.target.value)}
                      placeholder="Ej: El Paraíso, piso 2"
                      disabled={submitting}
                    />
                  </div>
                </div>
                <div className={styles.checkoutNavRow}>
                  <button
                    type="button"
                    className={styles.cancelBtn}
                    onClick={() => {
                      setCheckoutOpen(false)
                      setCheckoutStep(1); setDeliveryType('pickup'); setRecipientName(''); setDeliveryAddress('')
                    }}
                    disabled={submitting}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className={styles.btnNext}
                    data-testid="checkout-next-1"
                    disabled={!cName.trim() || !isValidVePhone(cPhone)}
                    onClick={() => {
                      if (financingMethod) {
                        const ced = checkCedula(cCedula, financingMethod.name, false)
                        if (!ced.ok) { setCedulaError(ced.message); checkoutFail('customer_cedula'); return }
                      }
                      setCheckoutStep(2)
                    }}
                  >
                    Continuar →
                  </button>
                </div>
              </>
            )}

            {/* PASO 2 — Entrega */}
            {checkoutStep === 2 && (
              <>
                <p className={styles.checkoutStepLabel}>Paso 2</p>
                <h3 className={styles.checkoutStepTitle}>¿Cómo recibes tu pedido?</h3>
                <div className={styles.deliveryOptions}>
                  <button
                    type="button"
                    className={`${styles.deliveryOption} ${deliveryType === 'pickup' ? styles.deliveryOptionActive : ''}`}
                    data-testid="checkout-delivery-pickup"
                    onClick={() => setDeliveryType('pickup')}
                  >
                    <p className={styles.deliveryOptionTitle}>Retirar en tienda</p>
                    <p className={styles.deliveryOptionDesc}>Pasas a buscar tu pedido directamente en el local.</p>
                  </button>
                  <button
                    type="button"
                    className={`${styles.deliveryOption} ${deliveryType === 'delivery' ? styles.deliveryOptionActive : ''}`}
                    data-testid="checkout-delivery-delivery"
                    onClick={() => setDeliveryType('delivery')}
                  >
                    <p className={styles.deliveryOptionTitle}>Envío a domicilio</p>
                    <p className={styles.deliveryOptionDesc}>Te llevamos el pedido a tu dirección.</p>
                  </button>
                </div>

                {deliveryType === 'delivery' && (
                  <div className={styles.deliveryFields}>
                    {methods.length > 0 && (
                      <div className={styles.checkoutFieldGroup} data-testid="checkout-methods">
                        <span className={styles.checkoutLabel}>
                          Método de envío <span className={styles.checkoutRequired}>*</span>
                        </span>
                        <div className={styles.deliveryOptions}>
                          {methods.map(m => (
                            <button
                              key={m.id}
                              type="button"
                              data-testid={`checkout-method-${m.code}`}
                              className={`${styles.deliveryOption} ${methodId === m.id ? styles.deliveryOptionActive : ''}`}
                              aria-pressed={methodId === m.id}
                              onClick={() => setMethodId(m.id)}
                              disabled={submitting}
                            >
                              <p className={styles.deliveryOptionTitle}>{m.label}</p>
                              {m.instructions && <p className={styles.deliveryOptionDesc}>{m.instructions}</p>}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {hasSaved && (
                      <label className={styles.savedAddrRow}>
                        <input
                          type="checkbox"
                          data-testid="checkout-use-saved"
                          checked={useSaved}
                          onChange={e => setUseSaved(e.target.checked)}
                          disabled={submitting}
                        />
                        Enviar a la misma dirección guardada
                      </label>
                    )}

                    <div className={styles.checkoutFieldGroup}>
                      <label className={styles.checkoutLabel} htmlFor="co-recipient">
                        Nombre de quien recibe
                      </label>
                      <input
                        id="co-recipient"
                        type="text"
                        className={styles.checkoutInput}
                        value={recipientName}
                        onChange={e => setRecipientName(e.target.value)}
                        placeholder="Nombre y apellido"
                        disabled={submitting}
                      />
                    </div>

                    {hasZones && (
                      <div className={styles.checkoutFieldGroup}>
                        <label className={styles.checkoutLabel} htmlFor="co-zone">
                          Zona de entrega <span className={styles.checkoutRequired}>*</span>
                        </label>
                        <select
                          id="co-zone"
                          className={styles.checkoutSelect}
                          value={zoneIdx}
                          onChange={e => setZoneIdx(Number(e.target.value))}
                          disabled={submitting}
                        >
                          <option value={-1} disabled>Selecciona tu zona…</option>
                          {delivery!.zones!.map((z, i) => (
                            <option key={z.nombre} value={i}>{z.nombre} — {fmtUsd(z.precio)}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    {selectedMethod?.requires_branch && (
                      <div className={styles.checkoutFieldGroup}>
                        <label className={styles.checkoutLabel} htmlFor="co-branch">
                          Oficina de destino <span className={styles.checkoutRequired}>*</span>
                        </label>
                        <input
                          id="co-branch"
                          data-testid="checkout-branch"
                          type="text"
                          className={styles.checkoutInput}
                          value={branchOffice}
                          onChange={e => setBranchOffice(e.target.value)}
                          placeholder="Ej. MRW Porlamar"
                          maxLength={120}
                          disabled={submitting}
                        />
                      </div>
                    )}

                    {!useSaved && (
                      <div className={styles.checkoutFieldGroup}>
                        <label className={styles.checkoutLabel} htmlFor="co-address">
                          Estado, ciudad y dirección completa <span className={styles.checkoutRequired}>*</span>
                        </label>
                        <input
                          id="co-address"
                          data-testid="checkout-address"
                          type="text"
                          className={styles.checkoutInput}
                          value={deliveryAddress}
                          onChange={e => setDeliveryAddress(e.target.value)}
                          placeholder="Estado, ciudad, calle, edificio"
                          disabled={submitting}
                        />
                        <button
                          type="button"
                          className={styles.gpsBtn}
                          onClick={handleUseMyLocation}
                          disabled={submitting || gpsLoading}
                        >
                          {gpsLoading
                            ? <Loader2 size={14} className={styles.gpsSpinner} aria-hidden="true" />
                            : <MapPin size={14} aria-hidden="true" />}
                          {gpsLoading ? 'Obteniendo ubicación…' : 'Usar mi ubicación'}
                        </button>
                        {gpsError && <span className={styles.gpsError}>{gpsError}</span>}
                      </div>
                    )}

                    {(hasZones || hasFreeZone) && (
                      <div className={styles.checkoutTotalRow}>
                        <span className={styles.checkoutTotalLabel}>Total con delivery</span>
                        <span className={styles.checkoutTotalValue}>{fmtUsd(checkoutTotalUsd)}</span>
                      </div>
                    )}
                  </div>
                )}

                {deliveryType === 'delivery' && (
                  <div className={styles.deliveryNotice}>
                    <span className={styles.deliveryNoticeIcon}>ℹ️</span>
                    <p className={styles.deliveryNoticeText}>
                      El costo de envío puede variar según tu zona.
                      Te contactamos por WhatsApp para coordinarlo antes de confirmar.
                    </p>
                  </div>
                )}

                {checkoutError && (
                  <p className={styles.checkoutError} role="alert" data-testid="checkout-error">{checkoutError}</p>
                )}

                <div className={styles.checkoutNavRow}>
                  <button type="button" className={styles.btnBack} onClick={() => setCheckoutStep(1)}>
                    ← Volver
                  </button>
                  <button
                    type="button"
                    className={styles.btnNext}
                    data-testid="checkout-next-2"
                    onClick={() => { setCheckoutError(null); setCheckoutStep(3) }}
                  >
                    Continuar →
                  </button>
                </div>
              </>
            )}

            {/* PASO 3 — Pago y confirmación */}
            {checkoutStep === 3 && (
              <>
                <p className={styles.checkoutStepLabel}>Paso 3</p>
                <h3 className={styles.checkoutStepTitle}>Método de pago</h3>

                <CheckoutPaymentKind
                  kind={isCashea ? 'cashea' : cKind}
                  onChange={(k) => {
                    const prev: PaymentKind = isCashea ? 'cashea' : cKind
                    if (k === 'cashea' && prev !== 'cashea') track({ type: 'cashea_selected' })
                    else if (k !== 'cashea' && k !== prev) track({ type: 'currency_switch', query: k })
                    setCKind(k); setCPayment(methodsOf(k)[0]?.name ?? ''); setCedulaError(null)
                  }}
                  financing={financing}
                  blockedNames={blockedNames}
                  disabled={submitting}
                  showBs={bsOption}
                  showDivisa={divisaOption}
                />

                {!isCashea && regularMethods.length > 0 && (
                  <div className={styles.paymentCards}>
                    {regularMethods.map(pm => (
                      <button
                        key={pm.id}
                        type="button"
                        className={`${styles.paymentCard} ${cPayment === pm.name ? styles.paymentCardActive : ''}`}
                        onClick={() => { setCPayment(pm.name); setCedulaError(null) }}
                        disabled={submitting}
                      >
                        <p className={styles.paymentCardName}>{pm.label ?? pm.name}</p>
                      </button>
                    ))}
                  </div>
                )}

                {/* Resumen antes de confirmar */}
                <div className={styles.checkoutSummaryBox}>
                  <div className={styles.checkoutSummaryRow}>
                    <span className={styles.checkoutSummaryLabel}>Entrega</span>
                    <span className={styles.checkoutSummaryValue}>
                      {deliveryType === 'pickup' ? 'Retirar en tienda' : 'Envío a domicilio'}
                    </span>
                  </div>
                  <div className={styles.checkoutSummaryRow}>
                    <span className={styles.checkoutSummaryLabel}>Contacto</span>
                    <span className={styles.checkoutSummaryValue}>{cName} · {cPhone}</span>
                  </div>
                  {deliveryType === 'delivery' && selectedMethod && (
                    <div className={styles.checkoutSummaryRow}>
                      <span className={styles.checkoutSummaryLabel}>Método</span>
                      <span className={styles.checkoutSummaryValue}>{selectedMethod.label}</span>
                    </div>
                  )}
                  {deliveryType === 'delivery' && (useSaved || deliveryAddress) && (
                    <div className={styles.checkoutSummaryRow}>
                      <span className={styles.checkoutSummaryLabel}>Dirección</span>
                      <span className={styles.checkoutSummaryValue}>{useSaved ? 'La misma dirección guardada' : deliveryAddress}</span>
                    </div>
                  )}
                  {deliveryType === 'delivery' && hasZones && zoneIdx >= 0 && (
                    <div className={styles.checkoutSummaryRow}>
                      <span className={styles.checkoutSummaryLabel}>Zona</span>
                      <span className={styles.checkoutSummaryValue}>{delivery!.zones![zoneIdx].nombre}</span>
                    </div>
                  )}
                  {/* checkoutTotalUsd (línea de abajo) YA incluía el delivery -- esto
                      no cambia el total, solo lo desglosa: antes el cliente veía un
                      Total combinado sin saber cuánto de eso era envío. */}
                  {deliveryType === 'delivery' && deliveryCost > 0 && (
                    <div className={styles.checkoutSummaryRow}>
                      <span className={styles.checkoutSummaryLabel}>Envío</span>
                      <span className={styles.checkoutSummaryValue}>{fmtUsd(deliveryCost)}</span>
                    </div>
                  )}
                  <div className={styles.checkoutSummaryRow}>
                    <span className={styles.checkoutSummaryLabel} data-testid="checkout-total-label">
                      {dualPrice ? (payingDivisa ? 'Total en divisas' : isCashea ? 'Total Cashea' : 'Total en Bs') : 'Total'}
                    </span>
                    <span className={styles.checkoutSummaryValue}>
                      {[
                        showUsd || isCashea ? fmtUsd(checkoutTotalUsd) : null,
                        showBs  || isCashea ? fmtBs(checkoutTotalUsd * rate) : null,
                      ].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                </div>

                {checkoutError && (
                  <p className={styles.checkoutError} role="alert" data-testid="checkout-error">{checkoutError}</p>
                )}

                <p className={styles.checkoutConfirmNote} data-testid="checkout-confirm-note">
                  {payingDivisa
                    ? 'Al confirmar registramos tu pedido y abrimos WhatsApp con el resumen. El negocio te confirma el precio en divisas y coordina el pago contigo.'
                    : 'Al confirmar registramos tu pedido y abrimos WhatsApp con el resumen para coordinar el pago con el negocio.'}
                </p>

                <div className={styles.checkoutNavRow}>
                  <button type="button" className={styles.btnBack} onClick={() => setCheckoutStep(2)} disabled={submitting}>
                    ← Volver
                  </button>
                  <button
                    type="button"
                    data-testid="checkout-submit"
                    className={styles.sendBtn}
                    onClick={handleCheckout}
                    disabled={submitting || !effectivePayment || cart.length === 0 || (isCashea && blockedNames.length > 0)}
                  >
                    <MessageCircle size={16} aria-hidden="true" />
                    {submitting ? 'Enviando…' : 'Confirmar pedido'}
                  </button>
                </div>
              </>
            )}

          </div>
        </div>
      )}

      {/* ── Celebration overlay ─────────────────────────────────── */}
      {submitted && (
        <div className={styles.celebrationOverlay}>
          <div className={styles.confettiWrap} aria-hidden="true">
            {confettiParticles.map(p => (
              <div key={p.id} className={styles.confettiPiece} style={p.style} />
            ))}
          </div>
          <motion.div
            className={styles.celebrationCard}
            initial={{ opacity: 0, scale: 0.85, y: 24 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 280, damping: 24 }}
          >
            <div className={styles.celebrationIconWrap}>
              <CheckCircle size={48} aria-hidden="true" />
            </div>
            <h2 className={styles.celebrationTitle}>¡Gracias por tu compra!</h2>
            <p className={styles.celebrationSubtitle}>
              Tu pedido fue enviado por WhatsApp.<br />El negocio lo recibirá en breve.
            </p>
            <button
              type="button"
              className={styles.celebrationBtn}
              onClick={() => { setSubmitted(false); setCheckoutOpen(false) }}
            >
              Seguir comprando
            </button>
          </motion.div>
        </div>
      )}
    </>
  )
}
