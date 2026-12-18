'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { RefreshCw, Lock, Percent, KeyRound, Eye, EyeOff, Store, Star, ArrowUp, ArrowDown } from 'lucide-react'
import { Button }   from '@/components/ui/Button'
import { Input }    from '@/components/ui/Input'
import { FilaSwitch } from '@/components/ui/Seccion'
import { useToast } from '@/components/ui/Toast'
import { VerAyuda } from '@/components/help/VerAyuda'
import { MODO_CAJA_INFO, MODO_MESERO_INFO } from '@/lib/roles-info'
import { useRate }  from '@/context/RateContext'
import { fmtTasa } from '@/lib/rate-badge'
import type { BusinessConfig, IvaConfig } from '@/types'
import type { FavoritosModo } from '@/types/pos-favoritos'
import { FAVORITOS_MODO_DEFAULT, ordenarFijados } from '@/lib/pos-favoritos'
import { avisarFavoritosCambiados } from '@/hooks/usePosFavoritos'
import { useGuardadoSeccion } from '../guardado'
import styles from '../configuracion.module.css'

/** Piezas de este archivo; cada sección de Configuración muestra las suyas (secciones.ts). */
export type ParteGeneral = 'pos' | 'tasa' | 'permisos' | 'pin' | 'contrasena'
const TODAS: ReadonlyArray<ParteGeneral> = ['pos', 'tasa', 'permisos', 'pin', 'contrasena']

interface Props { businessId: number; partes?: ReadonlyArray<ParteGeneral> }

/** Lo último guardado: con esto cada pieza sabe si tiene cambios pendientes (barra de guardado de la sección). */
interface Base { maxOpenTickets: string; maxDiscountPct: string; rateSource: 'bcv' | 'manual'; manualRate: string }

/** Primera pestaña del POS (settings.pos_favoritos_modo). */
const FAVORITOS_OPCIONES: ReadonlyArray<{ key: FavoritosModo; title: string; hint: string }> = [
  { key: 'mixto',      title: 'Mixto (recomendado)', hint: 'Primero los que fijas con la estrella y luego se completa con lo que más vendes, hasta 12.' },
  { key: 'automatico', title: 'Automático',          hint: 'Lo que más vendes, según la hora: en el desayuno lo del desayuno, en el almuerzo lo del almuerzo.' },
  { key: 'manual',     title: 'Manual',              hint: 'Solo los que fijas con la estrella, en el orden que elijas aquí.' },
]

interface FijadoConfig { id: number; name: string }

function pwStrength(pw: string): { level: 1 | 2 | 3; label: string } | null {
  if (!pw) return null
  if (pw.length < 8) return { level: 1, label: 'Débil' }
  const hasUpper   = /[A-Z]/.test(pw)
  const hasDigit   = /[0-9]/.test(pw)
  const hasSpecial = /[^A-Za-z0-9]/.test(pw)
  const score = [hasUpper, hasDigit, hasSpecial].filter(Boolean).length
  if (score >= 2) return { level: 3, label: 'Fuerte' }
  if (score >= 1) return { level: 2, label: 'Media' }
  return { level: 1, label: 'Débil' }
}

function PwField({
  id, label, value, onChange, show, onToggle, autoComplete,
}: {
  id: string; label: string; value: string
  onChange: (v: string) => void; show: boolean
  onToggle: () => void; autoComplete?: string
}) {
  return (
    <div className={styles.pwField}>
      <label className={styles.pwLabel} htmlFor={id}>{label}</label>
      <div className={styles.pwInputWrap}>
        <input
          id={id}
          type={show ? 'text' : 'password'}
          className={styles.pwInput}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="••••••••"
          autoComplete={autoComplete}
        />
        <button
          type="button"
          className={styles.pwToggleBtn}
          onClick={onToggle}
          aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
        >
          {show
            ? <EyeOff size={16} aria-hidden="true" />
            : <Eye size={16} aria-hidden="true" />}
        </button>
      </div>
    </div>
  )
}

export function TabGeneral({ businessId: _businessId, partes = TODAS }: Props) {
  const ve = (p: ParteGeneral): boolean => partes.includes(p)
  const { toast } = useToast()

  const { rate: liveRate, refreshRate, manualActive, manualSince, bcvRate } = useRate()
  const [volviendoBcv, setVolviendoBcv] = useState(false)
  const [config, setConfig]         = useState<BusinessConfig | null>(null)
  const [loading, setLoading]       = useState(true)
  const [rateSource, setRateSource] = useState<'bcv' | 'manual'>('bcv')
  const [manualRate, setManualRate] = useState('')
  const [savingRate, setSavingRate] = useState(false)
  const [parallelRate, setParallelRate] = useState<number | null>(null)

  const [iva, setIva]           = useState<IvaConfig>({ iva_enabled: false, iva_pct: 16 })
  const [savingIva, setSavingIva] = useState(false)

  const [pins, setPins]           = useState(['', '', '', ''])
  const [savingPin, setSavingPin] = useState(false)
  const pinRefs = useRef<Array<HTMLInputElement | null>>([null, null, null, null])

  const [pwCurrent, setPwCurrent] = useState('')
  const [pwNew, setPwNew]         = useState('')
  const [pwConfirm, setPwConfirm] = useState('')
  const [savingPw, setSavingPw]   = useState(false)
  const [pwError, setPwError]     = useState('')

  const [allowOverride, setAllowOverride]     = useState(false)
  const [savingOverride, setSavingOverride]   = useState(false)
  const [maxOpenTickets, setMaxOpenTickets]   = useState('5')
  const [maxDiscountPct, setMaxDiscountPct]   = useState('0')
  const [savingMaxDiscount, setSavingMaxDiscount] = useState(false)
  const [modoCuentas, setModoCuentas]         = useState(false)
  const [savingModoCuentas, setSavingModoCuentas] = useState(false)
  // Modo mesero en tableta (settings.pos_modo_mesero): vive sobre el Modo Caja; apagado por defecto.
  const [modoMesero, setModoMesero]           = useState(false)
  const [savingModoMesero, setSavingModoMesero] = useState(false)
  // «El mesero puede dividir y mover cuentas» (settings.pos_mesero_acciones_cuenta): encendido por defecto.
  const [meseroAcciones, setMeseroAcciones]   = useState(true)
  const [savingMeseroAcciones, setSavingMeseroAcciones] = useState(false)
  const [savingMaxTickets, setSavingMaxTickets] = useState(false)
  const [favModo, setFavModo]                 = useState<FavoritosModo>(FAVORITOS_MODO_DEFAULT)
  const [fijados, setFijados]                 = useState<FijadoConfig[]>([])
  const [savingFav, setSavingFav]             = useState(false)
  const [pwSuccess, setPwSuccess] = useState(false)
  const [base, setBase] = useState<Base>({ maxOpenTickets: '5', maxDiscountPct: '0', rateSource: 'bcv', manualRate: '' })

  const [showPwCurrent,  setShowPwCurrent]  = useState(false)
  const [showPwNew,      setShowPwNew]      = useState(false)
  const [showPwConfirm,  setShowPwConfirm]  = useState(false)

  const fetchConfig = useCallback(async () => {
    setLoading(true)
    try {
      const res  = await fetch('/api/config/business')
      if (!res.ok) throw new Error()
      const body = await res.json() as {
        ok:           boolean
        business:     Omit<BusinessConfig, 'current_rate'>
        current_rate: number
      }
      setConfig({ ...body.business, current_rate: body.current_rate })
      // 'parallel' ya no es seleccionable en este selector — normaliza a 'bcv'
      // si un negocio existente lo tenía guardado (self-heals al guardar de nuevo).
      setRateSource(body.business.rate_source === 'manual' ? 'manual' : 'bcv')
      setManualRate(String(body.current_rate))
      setAllowOverride(body.business.allow_cashier_price_override ?? false)
      setMaxOpenTickets(String(body.business.max_open_tickets ?? 5))
      setMaxDiscountPct(String(body.business.max_discount_pct ?? 0))
      setModoCuentas(body.business.pos_modo_cuentas === true)
      setModoMesero(body.business.pos_modo_mesero === true)
      setMeseroAcciones(body.business.pos_mesero_acciones_cuenta !== false)
      setFavModo(body.business.pos_favoritos_modo ?? FAVORITOS_MODO_DEFAULT)
      setBase({
        maxOpenTickets: String(body.business.max_open_tickets ?? 5),
        maxDiscountPct: String(body.business.max_discount_pct ?? 0),
        rateSource: body.business.rate_source === 'manual' ? 'manual' : 'bcv',
        manualRate: String(body.current_rate),
      })
      // Los fijados (Product.is_favorite) en el orden guardado; el orden se cambia aquí con subir / bajar.
      const prods = await fetch('/api/products').then(r => r.ok ? r.json() as Promise<{ products?: Array<FijadoConfig & { is_favorite?: boolean }> }> : { products: [] }).catch(() => ({ products: [] }))
      const favs = (prods.products ?? []).filter(p => p.is_favorite).map(p => ({ id: p.id, name: p.name }))
      const porId = new Map(favs.map(p => [p.id, p]))
      setFijados(ordenarFijados(favs, body.business.pos_favoritos_orden ?? []).map(id => porId.get(id)).filter((p): p is FijadoConfig => !!p))
    } catch {
      toast('Error al cargar la configuración.', 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  const fetchIva = useCallback(async () => {
    try {
      const res  = await fetch('/api/config/iva')
      if (!res.ok) return
      const body = await res.json() as { ok: boolean; iva: IvaConfig }
      setIva(body.iva)
    } catch { /* keep defaults */ }
  }, [])

  // Tasa paralela — solo para pre-cargar el campo Manual como sugerencia inicial.
  // Nunca se muestra al usuario (regla: sin mencionar "paralelo" en la UI).
  const fetchParallelRate = useCallback(async () => {
    try {
      const res  = await fetch('/api/rates/bcv')
      if (!res.ok) return
      const body = await res.json() as { ok?: boolean; paralelo?: number | null }
      if (body.ok && typeof body.paralelo === 'number') setParallelRate(body.paralelo)
    } catch { /* sin sugerencia — el usuario escribe la tasa manualmente */ }
  }, [])

  useEffect(() => {
    void fetchConfig()
    void fetchIva()
    void fetchParallelRate()
  }, [fetchConfig, fetchIva, fetchParallelRate])

  const handleSaveIva = async () => {
    setSavingIva(true)
    try {
      const res = await fetch('/api/config/iva', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ iva_enabled: iva.iva_enabled, iva_pct: iva.iva_pct }),
      })
      if (!res.ok) throw new Error()
      toast('Configuración de IVA guardada.', 'success')
    } catch {
      toast('Error al guardar el IVA.', 'error')
    } finally {
      setSavingIva(false)
    }
  }

  // La manual vale solo hoy: este botón la suelta ya (mismo PATCH que elegir "BCV" y guardar).
  const handleVolverBcv = async () => {
    setVolviendoBcv(true)
    try {
      const res = await fetch('/api/config/business', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rate_source: 'bcv' }),
      })
      if (!res.ok) throw new Error()
      setRateSource('bcv')
      toast('Listo: se usa la tasa BCV.', 'success')
      await fetchConfig()
      void refreshRate()
    } catch {
      toast('No se pudo volver a BCV.', 'error')
    } finally {
      setVolviendoBcv(false)
    }
  }

  const handleSaveRate = async (): Promise<boolean> => {
    setSavingRate(true)
    try {
      const body: Record<string, unknown> = { rate_source: rateSource }
      if (rateSource === 'manual') {
        const r = parseFloat(manualRate)
        if (!r || r <= 0) {
          toast('Ingresa una tasa válida mayor a cero.', 'error')
          return false
        }
        body.rate = r
      }
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(body),
      })
      if (!res.ok) throw new Error()
      toast('Tasa actualizada correctamente.', 'success')
      await fetchConfig()
      void refreshRate() // sincroniza Header/Sidebar al instante — misma fuente, sin CustomEvent
      return true
    } catch {
      toast('Error al guardar la tasa.', 'error')
      return false
    } finally {
      setSavingRate(false)
    }
  }

  const handlePinChange = (index: number, value: string) => {
    const digit = value.replace(/\D/g, '').slice(-1)
    const next  = [...pins]
    next[index] = digit
    setPins(next)
    if (digit && index < 3) pinRefs.current[index + 1]?.focus()
  }

  const handlePinKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !pins[index] && index > 0) {
      pinRefs.current[index - 1]?.focus()
    }
  }

  const handleSavePin = async (): Promise<boolean> => {
    const pin = pins.join('')
    if (pin.length !== 4) {
      toast('Ingresa los 4 dígitos del PIN.', 'error')
      return false
    }
    setSavingPin(true)
    try {
      const res = await fetch('/api/config/pin', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ pin }),
      })
      if (!res.ok) throw new Error()
      setPins(['', '', '', ''])
      toast('PIN actualizado correctamente.', 'success')
      return true
    } catch {
      toast('Error al guardar el PIN.', 'error')
      return false
    } finally {
      setSavingPin(false)
    }
  }

  const handleSavePw = async () => {
    if (!pwCurrent) { setPwError('Ingresa tu contraseña actual.'); return }
    if (pwNew.length < 8) { setPwError('La nueva contraseña debe tener al menos 8 caracteres.'); return }
    if (pwNew !== pwConfirm) { setPwError('Las contraseñas no coinciden.'); return }
    setSavingPw(true); setPwError('')
    try {
      const res = await fetch('/api/users/change-password', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ current_password: pwCurrent, new_password: pwNew }),
      })
      const body = await res.json() as { error?: string }
      if (!res.ok) { setPwError(body.error ?? 'Error al actualizar la contraseña.'); return }
      setPwCurrent(''); setPwNew(''); setPwConfirm('')
      setPwSuccess(true)
      toast('¡Contraseña actualizada!', 'success')
      setTimeout(() => setPwSuccess(false), 5000)
    } catch {
      setPwError('Error de conexión. Intenta de nuevo.')
    } finally {
      setSavingPw(false)
    }
  }

  const handleToggleOverride = async () => {
    const next = !allowOverride
    setAllowOverride(next)
    setSavingOverride(true)
    try {
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ allow_cashier_price_override: next }),
      })
      if (!res.ok) throw new Error()
      toast(
        next
          ? 'Cajeros pueden modificar precios sin PIN.'
          : 'Modificación de precios requiere PIN.',
        'success',
      )
    } catch {
      setAllowOverride(!next)
      toast('Error al guardar la configuración.', 'error')
    } finally {
      setSavingOverride(false)
    }
  }

  const handleSaveMaxDiscount = async (): Promise<boolean> => {
    const n = Number(maxDiscountPct)
    if (maxDiscountPct.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) { toast('Ingresa un porcentaje entre 0 y 100.', 'error'); return false }
    setSavingMaxDiscount(true)
    try {
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ max_discount_pct: n }),
      })
      if (!res.ok) throw new Error()
      toast(n === 0 ? 'Solo un administrador puede autorizar descuentos.' : `Un cajero puede autorizar hasta ${n}% de descuento.`, 'success')
      setBase(b => ({ ...b, maxDiscountPct }))
      return true
    } catch {
      toast('Error al guardar la configuración.', 'error')
      return false
    } finally {
      setSavingMaxDiscount(false)
    }
  }

  const handleSaveMaxTickets = async (): Promise<boolean> => {
    const n = parseInt(maxOpenTickets, 10)
    if (isNaN(n) || n < 1 || n > 50) { toast('Ingresa un número entre 1 y 50.', 'error'); return false }
    setSavingMaxTickets(true)
    try {
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ max_open_tickets: n }),
      })
      if (!res.ok) throw new Error()
      toast('Límite de tickets abiertos actualizado.', 'success')
      setBase(b => ({ ...b, maxOpenTickets }))
      return true
    } catch {
      toast('Error al guardar la configuración.', 'error')
      return false
    } finally {
      setSavingMaxTickets(false)
    }
  }

  const handleModoCuentas = async (activo: boolean) => {
    setSavingModoCuentas(true)
    try {
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ pos_modo_cuentas: activo }),
      })
      if (!res.ok) throw new Error()
      setModoCuentas(activo)
      // DashboardShell (otro árbol) pinta la franja de modos en /pedidos y /kds: se entera sin recargar.
      window.dispatchEvent(new CustomEvent<boolean>('activopos:modo-cuentas-updated', { detail: activo }))
      // El Modo mesero solo vale con el Modo Caja: el menú lo muestra u oculta según los dos.
      window.dispatchEvent(new CustomEvent<boolean>('activopos:modo-mesero-updated', { detail: activo && modoMesero }))
      toast(activo ? 'Modo Caja restaurante activado: el POS muestra las cuentas en lista.' : 'Modo Caja restaurante desactivado: el POS vuelve a las pestañas.', 'success')
    } catch {
      toast('Error al guardar la configuración.', 'error')
    } finally {
      setSavingModoCuentas(false)
    }
  }

  const handleModoMesero = async (activo: boolean) => {
    setSavingModoMesero(true)
    try {
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ pos_modo_mesero: activo }),
      })
      if (!res.ok) throw new Error()
      setModoMesero(activo)
      window.dispatchEvent(new CustomEvent<boolean>('activopos:modo-mesero-updated', { detail: activo && modoCuentas }))
      toast(activo ? 'Modo mesero activado: las tabletas toman pedidos en /mesero y la caja cobra.' : 'Modo mesero desactivado.', 'success')
    } catch {
      toast('Error al guardar la configuración.', 'error')
    } finally {
      setSavingModoMesero(false)
    }
  }

  const handleMeseroAcciones = async (activo: boolean) => {
    setSavingMeseroAcciones(true)
    try {
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ pos_mesero_acciones_cuenta: activo }),
      })
      if (!res.ok) throw new Error()
      setMeseroAcciones(activo)
      toast(activo ? 'Listo: el mesero puede dividir, mover y renombrar cuentas desde la tableta.' : 'Listo: dividir, mover y renombrar cuentas queda solo en la caja.', 'success')
    } catch {
      toast('Error al guardar la configuración.', 'error')
    } finally {
      setSavingMeseroAcciones(false)
    }
  }

  const guardarFavoritos = async (cambio: { pos_favoritos_modo?: FavoritosModo; pos_favoritos_orden?: number[] }): Promise<boolean> => {
    setSavingFav(true)
    try {
      const res = await fetch('/api/config/business', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(cambio),
      })
      if (!res.ok) throw new Error()
      // El POS abierto en esta pestaña del navegador se entera al instante; en otros equipos, al vencer su cache (60 s).
      avisarFavoritosCambiados()
      return true
    } catch {
      toast('Error al guardar la configuración.', 'error')
      return false
    } finally {
      setSavingFav(false)
    }
  }

  const handleFavModo = async (modo: FavoritosModo) => {
    const prev = favModo
    setFavModo(modo)
    if (await guardarFavoritos({ pos_favoritos_modo: modo })) toast('Primera pestaña del POS actualizada.', 'success')
    else setFavModo(prev)
  }

  const moverFijado = async (index: number, delta: -1 | 1) => {
    const destino = index + delta
    if (destino < 0 || destino >= fijados.length) return
    const prev = fijados
    const next = [...fijados]
    ;[next[index], next[destino]] = [next[destino], next[index]]
    setFijados(next)
    if (!(await guardarFavoritos({ pos_favoritos_orden: next.map(p => p.id) }))) setFijados(prev)
  }

  // Barra de guardado de la sección: una por sección, con todas las piezas con cambios (guardado.tsx).
  const ticketsDirty = ve('pos') && !modoCuentas && maxOpenTickets !== base.maxOpenTickets
  const ticketsN = Number(maxOpenTickets)
  const tasaDirty = ve('tasa') && (rateSource !== base.rateSource || (rateSource === 'manual' && manualRate !== base.manualRate))
  const descDirty = ve('permisos') && maxDiscountPct !== base.maxDiscountPct
  const descN = Number(maxDiscountPct)
  const pinDirty = ve('pin') && pins.join('').length > 0
  const enBarra = useGuardadoSeccion('general-tickets', ticketsDirty, handleSaveMaxTickets, Number.isInteger(ticketsN) && ticketsN >= 1 && ticketsN <= 50)
  useGuardadoSeccion('general-tasa', tasaDirty, handleSaveRate, rateSource === 'bcv' || Number(manualRate) > 0)
  useGuardadoSeccion('general-descuento', descDirty, handleSaveMaxDiscount, maxDiscountPct.trim() !== '' && descN >= 0 && descN <= 100)
  useGuardadoSeccion('general-pin', pinDirty, handleSavePin, pins.join('').length === 4)

  const ivaPreviewTotal = iva.iva_enabled ? (10 * (1 + iva.iva_pct / 100)).toFixed(2) : null
  const ivaPreviewTax   = iva.iva_enabled ? (10 * iva.iva_pct / 100).toFixed(2) : null

  if (loading) {
    return (
      <div className={styles.loadingState}>
        <RefreshCw size={24} className={styles.spinner} aria-hidden="true" />
        <span>Cargando...</span>
      </div>
    )
  }

  return (
    <div className={styles.configSection}>
      <div className={styles.sectionsGrid}>
      {/* ── Punto de venta: modo de la caja, Favoritos y tickets abiertos ── */}
      {ve('pos') && (<>
      <div className={styles.formCardCompact} data-testid="config-punto-venta" data-ajuste="modo-caja">
        <h3 className={styles.formCardTitle}>
          <Store size={16} aria-hidden="true" />
          Modo de la caja
        </h3>
        <p className={styles.formCardHint}>
          Cómo trabaja la caja y quién toma los pedidos. Con el Modo Caja, Caja, Pedidos y Cocina quedan a mano con F1, F2 y F3.
        </p>
        <FilaSwitch
          etiqueta="Modo Caja restaurante: cuentas en lista"
          ayuda={modoCuentas
            ? 'Activo: el POS muestra las cuentas del día en una lista con su tiempo abierto, y cada cajero puede tener hasta 50 cuentas abiertas.'
            : 'Apagado: el POS usa pestañas. Al activarlo, cada cajero puede tener hasta 50 cuentas abiertas.'}
          activo={modoCuentas}
          onChange={(v) => { void handleModoCuentas(v) }}
          disabled={savingModoCuentas}
        />
        <p className={styles.formCardHint} data-testid="explica-modo-caja">
          {MODO_CAJA_INFO.cambia} <VerAyuda module="pos" />
        </p>
        <FilaSwitch
          etiqueta="Modo mesero en tableta"
          ayuda={!modoCuentas
            ? 'Necesita el Modo Caja restaurante activo: el mesero trabaja sobre esas mismas cuentas.'
            : modoMesero
              ? 'Activo: en «Modo mesero» (tableta) se abren mesas, se agregan platos y se marcha a cocina, sin cobrar. Las cuentas aparecen solas en la caja. Crea meseros en Usuarios.'
              : 'Apagado. Al activarlo, admin, cajeros y el rol Mesero toman pedidos en la tableta; la caja sigue cobrando.'}
          activo={modoMesero}
          onChange={(v) => { void handleModoMesero(v) }}
          disabled={savingModoMesero || (!modoCuentas && !modoMesero)}
        />
        <span data-ajuste="modo-mesero" />
        <FilaSwitch
          etiqueta="El mesero puede dividir y mover cuentas"
          ayuda={!modoMesero
            ? 'Necesita el Modo mesero activo.'
            : meseroAcciones
              ? 'Activo: desde la tableta el mesero separa la cuenta, la pide en partes iguales, pasa platos a otra cuenta y la renombra. Nunca cobra, descuenta ni anula lo marchado.'
              : 'Apagado: separar, partes iguales, mover platos y renombrar quedan solo en la caja.'}
          activo={meseroAcciones}
          onChange={(v) => { void handleMeseroAcciones(v) }}
          disabled={savingMeseroAcciones || !modoMesero}
        />
        <span data-ajuste="mesero-acciones-cuenta" />
        <p className={styles.formCardHint} data-testid="explica-modo-mesero">
          {MODO_MESERO_INFO.cambia} <VerAyuda module="mesero" />
        </p>

      </div>

      <div className={styles.formCardCompact} data-ajuste="favoritos">
        <h3 className={styles.formCardTitle}>
          <Star size={16} aria-hidden="true" />
          Favoritos del POS
        </h3>
        <p className={styles.formCardHint}>
          Primera pestaña del POS: «Favoritos», abierta al entrar, con los productos
          que más se venden a un toque. Fija productos con la estrella en Productos, en el editor del producto o
          manteniendo presionado el producto en el POS.
        </p>
        <div className={styles.posModeOptions} role="radiogroup" aria-label="Primera pestaña del POS" data-testid="config-favoritos-modo">
          {FAVORITOS_OPCIONES.map(opt => (
            <label key={opt.key} className={`${styles.posModeOption} ${favModo === opt.key ? styles.posModeOptionActive : ''}`}>
              {/* ui-ok: radio nativo dentro de la opción-tarjeta (mismo patrón que Financiamiento) */}
              <input
                type="radio"
                name="pos-favoritos-modo"
                value={opt.key}
                className={styles.posModeRadio}
                checked={favModo === opt.key}
                disabled={savingFav}
                onChange={() => { void handleFavModo(opt.key) }}
              />
              <span>
                <strong>{opt.title}</strong>
                <small>{opt.hint}</small>
              </span>
            </label>
          ))}
        </div>
        {favModo !== 'automatico' && (
          fijados.length === 0 ? (
            <p className={styles.formCardHint}>Aún no fijas productos: toca la estrella en Productos.</p>
          ) : (
            <ol className={styles.favoritosOrden} aria-label="Orden de los fijados" data-testid="config-favoritos-orden">
              {fijados.map((p, i) => (
                <li key={p.id} className={styles.favoritosFila}>
                  <span className={styles.favoritosNombre}>{i + 1}. {p.name}</span>
                  <Button variant="ghost" size="sm" aria-label={`Subir ${p.name}`} disabled={i === 0 || savingFav}
                    onClick={() => { void moverFijado(i, -1) }} leftIcon={<ArrowUp size={16} aria-hidden="true" />} />
                  <Button variant="ghost" size="sm" aria-label={`Bajar ${p.name}`} disabled={i === fijados.length - 1 || savingFav}
                    onClick={() => { void moverFijado(i, 1) }} leftIcon={<ArrowDown size={16} aria-hidden="true" />} />
                </li>
              ))}
            </ol>
          )
        )}

      </div>

      <div className={styles.formCardCompact} data-ajuste="tickets-abiertos">
        <h3 className={styles.formCardTitle}>
          <Store size={16} aria-hidden="true" />
          Tickets abiertos
        </h3>
        <p className={styles.formCardHint}>
          Tickets abiertos: cuántas ventas puede tener un cajero pausadas al mismo tiempo en el POS de pestañas
          (multi-ticket). Súbelo si atiendes varias mesas o clientes en paralelo; cada ticket puede renombrarse
          (ej. &quot;Mesa 3&quot;) tocando su pestaña.
        </p>
        <Input
          label="Máximo de tickets abiertos simultáneos"
          type="number"
          min="1"
          max="50"
          step="1"
          value={maxOpenTickets}
          onChange={(e) => setMaxOpenTickets(e.target.value)}
          disabled={modoCuentas}
          hint={modoCuentas ? 'Con el Modo Caja activo el límite es 50 por cajero.' : 'Entre 1 y 50. Por defecto 5.'}
        />
        {!enBarra && (
          <div className={styles.saveRow}>
            <Button variant="primary" onClick={() => { void handleSaveMaxTickets() }} loading={savingMaxTickets} disabled={modoCuentas}>
              Guardar límite
            </Button>
          </div>
        )}
      </div>
      </>)}

      {/* ── Tasa del dólar ── */}
      {ve('tasa') && (
      <div className={styles.formCardCompact} data-ajuste="tasa">
        <h3 className={styles.formCardTitle}>
          <RefreshCw size={16} aria-hidden="true" />
          Tasa del Dólar
        </h3>

        <div className={styles.rateDisplay}>
          <span className={styles.rateValue}>
            {(liveRate ?? config?.current_rate ?? 0).toLocaleString('es-VE', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </span>
          <span className={styles.rateCurrency}>Bs / USD</span>
        </div>

        {manualActive && (
          <div className={styles.rateManualVigente} data-testid="rate-manual-vigente">
            <p className={styles.toggleHint}>
              Tasa manual vigente hoy
              {manualSince && ` · desde ${new Date(manualSince).toLocaleTimeString('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit', hour12: false })}`}
              {' · mañana vuelve a BCV'}
              {bcvRate != null && ` (${fmtTasa(bcvRate)} hoy)`}
            </p>
            <Button variant="secondary" size="sm" onClick={handleVolverBcv} loading={volviendoBcv}>
              Volver a BCV ahora
            </Button>
          </div>
        )}
        {!manualActive && rateSource === 'manual' && config?.rate_source === 'manual' && (
          <p className={styles.toggleHint} data-testid="rate-manual-vencida">
            La tasa manual de un día anterior ya venció: se está usando la BCV. Si hoy necesitas otra, guárdala de nuevo.
          </p>
        )}

        <div className={styles.formDivider} />

        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Fuente de la tasa</p>
            <p className={styles.toggleHint}>
              {rateSource === 'bcv' && 'Consulta ve.dolarapi.com (oficial BCV) cada hora automáticamente'}
              {rateSource === 'manual' && 'Vale solo hoy (hora de Caracas): mañana vuelve sola a la BCV'}
            </p>
          </div>
          <select
            className={styles.segmentSelect}
            value={rateSource}
            onChange={(e) => {
              const next = e.target.value as 'bcv' | 'manual'
              // Al pasar de BCV → Manual, sugiere la tasa de referencia de mercado
              // como punto de partida — el usuario puede aceptarla o cambiarla.
              if (next === 'manual' && rateSource !== 'manual' && parallelRate != null) {
                setManualRate(String(parallelRate))
              }
              setRateSource(next)
            }}
            aria-label="Fuente de la tasa de cambio"
          >
            <option value="bcv">BCV (oficial)</option>
            <option value="manual">Manual</option>
          </select>
        </div>

        {rateSource === 'manual' && (
          <Input
            label="Tasa manual (Bs / USD)"
            type="number"
            step="0.01"
            min="0"
            placeholder="Ej: 939.56"
            value={manualRate}
            onChange={(e) => setManualRate(e.target.value)}
            hint="Tasa de referencia de mercado. Puedes ajustarla."
          />
        )}

        {!enBarra && (
          <div className={styles.saveRow}>
            <Button variant="primary" onClick={() => { void handleSaveRate() }} loading={savingRate}>
              Guardar tasa
            </Button>
          </div>
        )}

        {/* IVA desconectado -- ver auditoría 2026-07-16, NO BORRAR. El toggle
            mostraba/calculaba IVA en pantalla y ticket pero nunca se cobraba
            ni persistía como impuesto fiscal real -- riesgo fiscal confirmado.
            Oculto hasta que exista el módulo fiscal real que lo respalde.
            Business.iva_enabled/iva_pct, /api/config/iva, calcularTotales
            (lib/pos.ts) y las líneas de IVA en Ticket/CobroModal/PDF quedan
            intactos en código, solo esta UI y las de display se desactivan. */}
        {false && (
          <>
            <div className={styles.formDividerCompact} />

            <h3 className={styles.formCardTitle}>
              <Percent size={16} aria-hidden="true" />
              Impuesto al Valor Agregado (IVA)
            </h3>

            <div className={styles.toggleRow}>
              <div>
                <p className={styles.toggleLabel}>Cobrar IVA</p>
                <p className={styles.toggleHint}>Se suma al total del ticket al momento de cobrar</p>
              </div>
              <button
                type="button"
                className={`${styles.toggleBtn} ${iva.iva_enabled ? styles.toggleBtnOn : ''}`}
                onClick={() => setIva(v => ({ ...v, iva_enabled: !v.iva_enabled }))}
                aria-pressed={iva.iva_enabled}
                aria-label={iva.iva_enabled ? 'Desactivar IVA' : 'Activar IVA'}
              >
                <span className={`${styles.toggleKnob} ${iva.iva_enabled ? styles.toggleKnobOn : ''}`} />
              </button>
            </div>

            {iva.iva_enabled && (
              <>
                <div className={styles.formDivider} />

                <Input
                  label="Porcentaje de IVA"
                  type="number"
                  step="0.01"
                  min="0"
                  max="30"
                  placeholder="16"
                  value={String(iva.iva_pct)}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value)
                    if (!isNaN(val) && val >= 0 && val <= 30) setIva(v => ({ ...v, iva_pct: val }))
                  }}
                  hint="Venezuela: 16 % (tasa general)"
                />

                <p className={styles.ivaPreview}>
                  Producto de{' '}
                  <span className={styles.ivaPreviewAmount}>$10.00</span>
                  {' '}→ total{' '}
                  <span className={styles.ivaPreviewAmount}>${ivaPreviewTotal}</span>
                  {' '}(+${ivaPreviewTax} IVA)
                </p>

                <p className={styles.ivaWarning}>
                  Activar IVA modifica el monto final del ticket. Verifica con tu asesor contable antes de activar.
                </p>
              </>
            )}

            <div className={styles.saveRow}>
              <Button variant="primary" onClick={handleSaveIva} loading={savingIva}>
                Guardar IVA
              </Button>
            </div>
          </>
        )}

      </div>
      )}

      {/* ── PIN de Seguridad ── */}
      {ve('pin') && (
      <div className={styles.formCardCompact} data-ajuste="pin">
        <h3 className={styles.formCardTitle}>
          <Lock size={16} aria-hidden="true" />
          PIN de Seguridad
        </h3>
        <p className={styles.formCardHint}>
          El PIN protege operaciones críticas: anulaciones, ajustes de inventario y cierre de caja.
          Ingresa un nuevo PIN de 4 dígitos para actualizarlo.
        </p>

        <div className={styles.pinInputs}>
          {pins.map((digit, i) => (
            <input
              key={i}
              ref={(el) => { pinRefs.current[i] = el }}
              type="password"
              inputMode="numeric"
              maxLength={1}
              className={styles.pinInput}
              value={digit}
              placeholder="•"
              onChange={(e) => handlePinChange(i, e.target.value)}
              onKeyDown={(e)  => handlePinKeyDown(i, e)}
              aria-label={`Dígito ${i + 1} del PIN`}
            />
          ))}
        </div>

        {!enBarra && (
          <div className={styles.saveRow}>
            <Button
              variant="primary"
              onClick={() => { void handleSavePin() }}
              loading={savingPin}
              disabled={pins.join('').length !== 4}
            >
              Guardar PIN
            </Button>
          </div>
        )}
      </div>
      )}

      {/* ── Permisos de caja: precios sin PIN y descuento máximo ── */}
      {ve('permisos') && (
      <div className={styles.formCardCompact} data-ajuste="precios-sin-pin">
        <h3 className={styles.formCardTitle}>
          <Lock size={16} aria-hidden="true" />
          Modificación de Precios
        </h3>

        <div className={styles.toggleRow}>
          <div>
            <p className={styles.toggleLabel}>Permitir a cajeros modificar precios sin PIN</p>
            <p className={styles.toggleHint}>Cuando está activo, los cajeros pueden cambiar el precio de cualquier ítem sin autorización de administrador</p>
          </div>
          <button
            type="button"
            className={`${styles.toggleBtn} ${allowOverride ? styles.toggleBtnOn : ''}`}
            onClick={() => void handleToggleOverride()}
            aria-pressed={allowOverride}
            aria-label={allowOverride ? 'Desactivar modificación libre de precios' : 'Activar modificación libre de precios'}
            disabled={savingOverride}
          >
            <span className={`${styles.toggleKnob} ${allowOverride ? styles.toggleKnobOn : ''}`} />
          </button>
        </div>

      </div>
      )}
      {ve('permisos') && (
      <div className={styles.formCardCompact} data-ajuste="descuento-maximo">
        <h3 className={styles.formCardTitle}>
          <Percent size={16} aria-hidden="true" />
          Descuento máximo
        </h3>
        <Input
          label="Descuento máximo que puede autorizar un cajero (%)"
          type="number"
          inputMode="decimal"
          min="0"
          max="100"
          step="1"
          value={maxDiscountPct}
          onChange={(e) => setMaxDiscountPct(e.target.value)}
          hint="Entre 0 y 100. Hasta este porcentaje basta el PIN de un cajero; por encima hace falta el PIN de un administrador. 0 = solo administradores."
          data-testid="max-discount-pct"
        />
        {!enBarra && (
          <div className={styles.saveRow}>
            <Button variant="primary" onClick={() => { void handleSaveMaxDiscount() }} loading={savingMaxDiscount}>
              Guardar descuento máximo
            </Button>
          </div>
        )}
      </div>
      )}

      {/* ── Mi contraseña (la del usuario que inició sesión): acción de credenciales, con su propio botón ── */}
      {ve('contrasena') && (
      <div className={styles.formCardCompact} data-ajuste="contrasena">
        <h3 className={styles.formCardTitle}>
          <KeyRound size={16} aria-hidden="true" />
          Mi contraseña
        </h3>
        <p className={styles.formCardHint}>
          Usa al menos 8 caracteres, incluyendo letras mayúsculas, números o caracteres especiales.
        </p>

        <div className={styles.formFields}>
          <PwField
            id="pw-current"
            label="Contraseña actual"
            value={pwCurrent}
            onChange={setPwCurrent}
            show={showPwCurrent}
            onToggle={() => setShowPwCurrent(v => !v)}
            autoComplete="current-password"
          />
          <div>
            <PwField
              id="pw-new"
              label="Nueva contraseña"
              value={pwNew}
              onChange={(v) => { setPwNew(v); setPwError('') }}
              show={showPwNew}
              onToggle={() => setShowPwNew(v => !v)}
              autoComplete="new-password"
            />
            {pwNew && (() => {
              const s = pwStrength(pwNew)
              if (!s) return null
              return (
                <div className={styles.pwStrengthWrap} aria-label={`Fortaleza: ${s.label}`}>
                  <div className={styles.pwStrengthBars}>
                    {([1, 2, 3] as const).map((lvl) => (
                      <div
                        key={lvl}
                        className={`${styles.pwStrengthBar} ${s.level >= lvl
                          ? lvl === 1
                            ? styles.pwStrengthBarWeak
                            : lvl === 2
                              ? styles.pwStrengthBarMed
                              : styles.pwStrengthBarStrong
                          : ''}`}
                      />
                    ))}
                  </div>
                  <span className={`${styles.pwStrengthLabel} ${
                    s.level === 1 ? styles.pwStrengthLabelWeak
                    : s.level === 2 ? styles.pwStrengthLabelMed
                    : styles.pwStrengthLabelStrong
                  }`}>{s.label}</span>
                </div>
              )
            })()}
          </div>
          <PwField
            id="pw-confirm"
            label="Confirmar nueva contraseña"
            value={pwConfirm}
            onChange={(v) => { setPwConfirm(v); setPwError('') }}
            show={showPwConfirm}
            onToggle={() => setShowPwConfirm(v => !v)}
            autoComplete="new-password"
          />
        </div>

        {pwError && (
          <p className={styles.errorMsg} role="alert">{pwError}</p>
        )}
        {pwSuccess && (
          <p className={styles.pwSuccessMsg} role="status">¡Contraseña actualizada correctamente!</p>
        )}

        <div className={styles.saveRow}>
          <Button
            variant="primary"
            onClick={handleSavePw}
            loading={savingPw}
            disabled={!pwCurrent || pwNew.length < 8 || pwNew !== pwConfirm}
          >
            Actualizar contraseña
          </Button>
        </div>
      </div>
      )}
      </div>
    </div>
  )
}
