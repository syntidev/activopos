'use client'

import { useEffect, useState } from 'react'
import { useCart } from '../CartContext'
import { isValidVePhone } from '../catalogUtils'
import { checkCedula, normalizeCedula } from '@/lib/cedula'
import { useCheckoutFinancing } from '@/components/catalog/CheckoutFinancing'
import { useCobroFlags } from '@/components/catalog/CobroFlags'
import { BS_GENERICO, type CartPayMethod } from '@/lib/cart-pay'
import { clearCheckoutMemory, loadCheckoutMemory, saveCheckoutMemory } from '@/lib/checkout-memory'
import { fmtUsd } from '@/lib/catalog/v2'
import type { PaymentKind } from '@/types/financing'
import type { PublicShippingMethod, SavedAddressResponse } from '@/types/shipping'
import type { PedidoRecibidoV2 } from '@/types/catalogo-v2'

/**
 * Lógica del "Pedido en 1 pantalla" (catálogo 360). Es el MISMO contrato que el checkout actual (CartDrawer.tsx) contra
 * POST /api/catalog/[slug]/order — campos, mensajes de error por `field`, memoria del dispositivo, Cashea, métodos de envío,
 * dirección guardada y zonas — pero en una sola pantalla. El checkout actual queda intacto para negocios con catalogo_v2 apagado.
 */

interface ZonaEntrega { nombre: string; precio: number }
interface InfoEntrega { enabled: boolean; fee_default?: number; zones?: ZonaEntrega[] }
interface ErrorPedido { error?: string; field?: string }

const LIMITE_FALLBACK = 'Demasiados intentos. Espera unos minutos e intenta de nuevo.'

export type CampoConError = 'nombre' | 'telefono' | 'cedula' | 'entrega' | null

export function usePedido(slug: string, financiadora: string | null, activo: boolean, onEnviado: (p: PedidoRecibidoV2) => void, tasa: number) {
  const { cart, subtotalUsd, clearCart } = useCart()
  const { pay } = useCobroFlags()
  const { financing, excludedIds } = useCheckoutFinancing()

  const bsOption     = pay.bs.length > 0 || pay.bsGenerico
  const divisaOption = pay.divisa.length > 0
  const metodosDe = (k: PaymentKind): CartPayMethod[] =>
    k === 'divisa' ? pay.divisa : k === 'bs' ? (pay.bs.length > 0 ? pay.bs : pay.bsGenerico ? [BS_GENERICO] : []) : []
  const primerTipo: PaymentKind = bsOption ? 'bs' : 'divisa'

  const [nombre, setNombre]       = useState('')
  const [telefono, setTelefono]   = useState('')
  const [cedula, setCedula]       = useState('')
  const [referencia, setReferencia] = useState('')
  const [tipoPago, setTipoPago]   = useState<PaymentKind>(primerTipo)
  const [metodo, setMetodo]       = useState(metodosDe(primerTipo)[0]?.name ?? '')
  const [entrega, setEntrega]     = useState<'pickup' | 'delivery'>('pickup')
  const [recibe, setRecibe]       = useState('')
  const [direccion, setDireccion] = useState('')
  const [oficina, setOficina]     = useState('')
  const [zona, setZona]           = useState(-1)
  const [infoEntrega, setInfoEntrega] = useState<InfoEntrega | null>(null)
  const [envios, setEnvios]       = useState<PublicShippingMethod[]>([])
  const [envioId, setEnvioId]     = useState<number | null>(null)
  const [hayGuardada, setHayGuardada] = useState(false)
  const [usarGuardada, setUsarGuardada] = useState(false)
  const [memoria, setMemoria]     = useState(false)
  const [enviando, setEnviando]   = useState(false)
  const [error, setError]         = useState<string | null>(null)
  const [campoError, setCampoError] = useState<CampoConError>(null)
  const [errCedula, setErrCedula] = useState<string | null>(null)
  const [gps, setGps]             = useState<{ cargando: boolean; error: string }>({ cargando: false, error: '' })

  const esCashea = tipoPago === 'cashea' && financing !== null
  const nombreCashea = financiadora ?? financing?.name ?? 'Cashea'
  const pagoEfectivo = esCashea ? nombreCashea : metodo
  const metodosVisibles = esCashea ? [] : metodosDe(tipoPago)
  const bloqueadosCashea = Array.from(new Set(cart.filter(i => excludedIds.includes(i.product_id)).map(i => i.name)))
  const envioElegido = envios.find(m => m.id === envioId) ?? null

  const conZonas = !!infoEntrega?.enabled && (infoEntrega.zones?.length ?? 0) > 0
  const tarifaFija = !!infoEntrega?.enabled && (infoEntrega.zones?.length ?? 0) === 0
  const costoEnvio = entrega !== 'delivery' ? 0
    : conZonas ? (zona >= 0 ? infoEntrega!.zones![zona].precio : 0)
    : tarifaFija ? (infoEntrega!.fee_default ?? 0) : 0
  const totalUsd = subtotalUsd + costoEnvio

  // Datos de entrega y memoria del dispositivo: se piden una vez, cuando hay algo en el pedido.
  const conArticulos = cart.length > 0
  useEffect(() => {
    if (!activo || !conArticulos) return
    fetch(`/api/public/delivery/${slug}`).then(r => (r.ok ? r.json() : null)).then((j: InfoEntrega | null) => { if (j) setInfoEntrega(j) }).catch(() => {})
    fetch(`/api/catalog/${slug}/shipping-methods`).then(r => (r.ok ? r.json() : null))
      .then((j: { methods?: PublicShippingMethod[] } | null) => { if (j?.methods) setEnvios(j.methods.filter(m => m.kind !== 'pickup')) })
      .catch(() => {})
    const m = loadCheckoutMemory(slug)
    if (m) {
      setNombre(p => p || m.name); setTelefono(p => p || m.phone); setCedula(p => p || m.cedula)
      if (m.methodId !== null) setEnvioId(p => p ?? m.methodId)
      setOficina(p => p || m.branchOffice); setDireccion(p => p || m.address)
      setMemoria(true)
    }
  }, [activo, conArticulos, slug])

  // "Misma dirección guardada": solo con cédula Y teléfono válidos (el servidor nunca devuelve la dirección).
  useEffect(() => {
    setHayGuardada(false); setUsarGuardada(false)
    const ced = normalizeCedula(cedula)
    if (!activo || !ced || !isValidVePhone(telefono)) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      fetch(`/api/catalog/${slug}/saved-address`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customer_cedula: ced, customer_phone: telefono.trim() }), signal: ctrl.signal,
      }).then(r => (r.ok ? r.json() : null)).then((j: SavedAddressResponse | null) => { if (j?.has_saved_address === true) setHayGuardada(true) }).catch(() => {})
    }, 400)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [activo, slug, cedula, telefono])

  const noSoyYo = (): void => {
    clearCheckoutMemory(slug)
    setNombre(''); setTelefono(''); setCedula(''); setErrCedula(null); setCampoError(null)
    setEnvioId(null); setOficina(''); setDireccion(''); setMemoria(false)
  }

  const cambiarTipoPago = (k: PaymentKind): void => { setTipoPago(k); setMetodo(metodosDe(k)[0]?.name ?? ''); setErrCedula(null) }

  const usarUbicacion = (): void => {
    if (!navigator.geolocation) { setGps({ cargando: false, error: 'Tu navegador no permite usar la ubicación.' }); return }
    setGps({ cargando: true, error: '' })
    navigator.geolocation.getCurrentPosition(async pos => {
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&format=json`)
        if (!r.ok) throw new Error()
        const d = await r.json() as { display_name?: string }
        if (d.display_name) { setDireccion(d.display_name); setGps({ cargando: false, error: '' }) }
        else setGps({ cargando: false, error: 'No se pudo determinar la dirección.' })
      } catch {
        setGps({ cargando: false, error: 'No se pudo obtener la dirección. Escríbela.' })
      }
    }, () => setGps({ cargando: false, error: 'No se pudo acceder a tu ubicación. Revisa los permisos.' }))
  }

  /** Lo que falta para poder enviar (se muestra junto al botón, no como sorpresa del servidor). */
  const faltan: string[] = [
    !nombre.trim() ? 'tu nombre' : null,
    !telefono.trim() ? 'tu WhatsApp' : null,
    !pagoEfectivo.trim() ? 'la forma de pago' : null,
  ].filter((x): x is string => x !== null)

  const enviar = async (): Promise<void> => {
    setError(null); setCampoError(null); setErrCedula(null)
    if (cart.length === 0) return
    if (!nombre.trim()) { setCampoError('nombre'); return }
    if (!isValidVePhone(telefono)) { setCampoError('telefono'); return }
    if (!pagoEfectivo.trim() || (esCashea && bloqueadosCashea.length > 0)) return
    const ced = esCashea ? checkCedula(cedula, nombreCashea, false) : { ok: true as const, value: cedula.trim() }
    if (!ced.ok) { setErrCedula(ced.message); setCampoError('cedula'); return }
    const esDelivery = entrega === 'delivery'
    const conOficina = esDelivery && !!envioElegido?.requires_branch && oficina.trim().length >= 3
    const guardadaAhora = esDelivery && usarGuardada
    const base = referencia.trim() || 'Sin especificar'
    const refConZona = !esDelivery ? base
      : conZonas && zona >= 0 ? `${base} · Zona: ${infoEntrega!.zones![zona].nombre} · Costo delivery: ${fmtUsd(infoEntrega!.zones![zona].precio)}`
      : tarifaFija ? `${base}${direccion.trim() ? ` · Dirección: ${direccion.trim()}` : ''} · Costo delivery: ${fmtUsd(infoEntrega!.fee_default ?? 0)}`
      : base
    setEnviando(true)
    try {
      const res = await fetch(`/api/catalog/${slug}/order`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items:              cart.map(i => ({ product_id: i.product_id, qty: i.qty, variant_id: i.variant_id })),
          customer_name:      nombre.trim(),
          customer_phone:     telefono.trim(),
          customer_reference: refConZona,
          payment_method:     pagoEfectivo,
          payment_kind:       esCashea ? 'cashea' : tipoPago,
          customer_cedula:    ced.value || null,
          delivery_type:      entrega,
          recipient_name:     recibe.trim() || null,
          delivery_address:   guardadaAhora ? null : direccion.trim() || null,
          ...(guardadaAhora ? { use_saved_address: true } : {}),
          ...(esDelivery && envios.length > 0 ? { shipping_method_id: envioElegido?.id ?? null } : {}),
          ...(conOficina ? { branch_office: oficina.trim().slice(0, 120) } : {}),
        }),
      })
      if (res.ok) {
        saveCheckoutMemory(slug, { name: nombre.trim(), cedula: ced.value ?? '', phone: telefono.trim(), methodId: envioElegido?.id ?? null, branchOffice: oficina.trim(), address: direccion.trim() })
        const data = await res.json() as { ticket_number: string; whatsapp_url: string | null }
                onEnviado({ numero: data.ticket_number, totalUsd, tasa, articulos: cart.length, whatsapp: data.whatsapp_url, creado: new Date().toISOString() })
        if (data.whatsapp_url) window.open(data.whatsapp_url, '_blank', 'noopener,noreferrer')
        clearCart()
        setReferencia(''); setZona(-1); setEntrega('pickup'); setRecibe(''); setUsarGuardada(false)
        return
      }
      const body = await res.json().catch(() => null) as ErrorPedido | null
      const msg = body?.error ?? (res.status === 429 ? LIMITE_FALLBACK : 'No se pudo enviar el pedido. Revisa los datos e intenta de nuevo.')
      if (res.status === 422 && body?.field === 'customer_cedula') { setErrCedula(msg); setCampoError('cedula') }
      else if (res.status === 422 && body?.field === 'customer_phone') setCampoError('telefono')
      else if (res.status === 422 && body?.field === 'delivery_address' && guardadaAhora) { setUsarGuardada(false); setError(msg); setCampoError('entrega') }
      else if (res.status === 422 && (body?.field === 'delivery' || body?.field === 'shipping_method_id' || body?.field === 'branch_office')) { setError(msg); setCampoError('entrega') }
      else setError(msg)
    } catch {
      setError('Error de conexión. Revisa tu internet e intenta de nuevo.')
    } finally {
      setEnviando(false)
    }
  }

  return {
    // datos
    nombre, setNombre, telefono, setTelefono, cedula, setCedula, referencia, setReferencia,
    entrega, setEntrega, recibe, setRecibe, direccion, setDireccion, oficina, setOficina, zona, setZona,
    tipoPago, cambiarTipoPago, metodo, setMetodo, envios, envioId, setEnvioId, envioElegido,
    hayGuardada, usarGuardada, setUsarGuardada, memoria, setMemoria, noSoyYo, usarUbicacion, gps,
    // derivados
    infoEntrega, conZonas, tarifaFija, costoEnvio, totalUsd, subtotalUsd, esCashea, nombreCashea, metodosVisibles,
    bloqueadosCashea, financing, bsOption, divisaOption, faltan,
    // estado del envío
    enviando, error, campoError, setCampoError, errCedula, setErrCedula, enviar,
  }
}
