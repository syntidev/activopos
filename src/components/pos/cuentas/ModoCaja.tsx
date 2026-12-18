'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { Award, LayoutList, ShoppingBasket, Receipt } from 'lucide-react'
import { useToast } from '@/components/ui'
import { calcularTotales, ticketVacio } from '@/lib/pos'
import type { PaymentInput, ProductForPOS, TicketState, TicketTotals } from '@/lib/pos'
import type { PaymentMethod } from '@/hooks/usePOS'
import type { PriceMode } from '@/lib/pricing'
import type { ProductVariant } from '@/components/products/VariantSelector'
import type { ApiDraft, DraftTab, RefrescoCuentas } from '@/hooks/useDraftTabs'
import { cuentaVisible, edadFila, minutosDesde } from '@/lib/pos-modo-cuentas'
import { formatUsd } from '@/lib/restaurante'
import type { CuentasCajaResponse } from '@/types/pos-cuentas'
import { BarraModos } from './BarraModos'
import { CuentasLista } from './CuentasLista'
import { ProductosCaja } from './ProductosCaja'
import { CuentaPanel } from './CuentaPanel'
import { PedidoWebPanel } from './PedidoWebPanel'
import { useComanda } from './useComanda'
import { SepararCaja } from './SepararCaja'
import { NuevaCuenta } from './NuevaCuenta'
import type { CuentaFila, Seleccion } from './tipos'
import { HelpButton } from '@/components/help/HelpButton'
import { firmaCuenta } from '@/hooks/useDraftTabs'
import type { CuentaServicio } from '@/lib/servicio/motor'
import { AsistenteTarjeta } from '@/components/pos/servicio/AsistenteTarjeta'
import { AsistenteSeguro } from '@/components/pos/servicio/AsistenteSeguro'
import { ChecklistServicio } from '@/components/pos/servicio/ChecklistServicio'
import { useServicio } from '@/components/pos/servicio/useServicio'
import s from './ModoCaja.module.css'

/* ── Etiqueta de la cuenta en "Cobradas hoy" ──────────────────────────────────────────────────────────
   La venta cobrada es una venta nueva (POST /api/sales): la etiqueta del borrador no viaja con ella y no hay columna
   para guardarla sin schema. Se recuerda en ESTE navegador (comodidad por equipo, ver CLAUDE.md: localStorage solo para
   conveniencias livianas). Sin dato, la fila muestra el cliente o solo el número. */
const CLAVE_ETIQUETAS = 'pos.caja.etiquetas'
const MAX_ETIQUETAS = 200

export function leerEtiquetasCobradas(): Record<number, string> {
  try {
    const raw = window.localStorage.getItem(CLAVE_ETIQUETAS)
    const obj: unknown = raw ? JSON.parse(raw) : {}
    return obj && typeof obj === 'object' ? obj as Record<number, string> : {}
  } catch { return {} }
}

export function recordarEtiquetaCobrada(saleId: number, etiqueta: string): void {
  try {
    const actual = leerEtiquetasCobradas()
    actual[saleId] = etiqueta
    const ids = Object.keys(actual).map(Number).sort((a, b) => b - a).slice(0, MAX_ETIQUETAS)
    window.localStorage.setItem(CLAVE_ETIQUETAS, JSON.stringify(Object.fromEntries(ids.map(id => [id, actual[id]]))))
  } catch { /* sin almacenamiento: la fila sale sin etiqueta */ }
}

/* ── Props ── */

/** Lo que corre tras confirmar la anulación y antes de borrar el borrador (ANULADO a cocina y, si se marcó, merma). */
export type AntesDeBorrar = (opts: { merma: boolean }) => Promise<void>

type Vista = 'cuentas' | 'productos' | 'cuenta'
type Pendiente = { tipo: 'espera' } | { tipo: 'nueva' } | { tipo: 'cambiar'; id: string } | null

export interface ModoCajaDrafts {
  tabs:     DraftTab[]
  activeId: string
  loading:  boolean
  switchTo: (targetId: string, current: TicketState) => TicketState
  addTab:   (current: TicketState, label?: string) => Promise<TicketState | null>
  holdTab:  (id: string, label: string, current: TicketState) => void
  sincronizar:       (id: string, current: TicketState) => Promise<{ draft: ApiDraft | null; error: string | null }>
  aplicarSeparacion: (origen: ApiDraft, destino: ApiDraft, current: TicketState, activar: 'origen' | 'destino') => TicketState
  refrescar:         (current: TicketState) => Promise<RefrescoCuentas>
}

interface ModoCajaProps {
  ticket:         TicketState
  totals:         TicketTotals
  rate:           number
  mode:           PriceMode
  drafts:         ModoCajaDrafts
  setTicket:      (t: TicketState) => void
  negocio:        string
  usuario:        string
  maxTickets:     number
  cobroBloqueado: boolean
  /** Sube tras cada cobro: refresca "Cobradas hoy". */
  cobrosVersion:  number
  onProducto:     (p: ProductForPOS) => void
  onExtra:        (p: ProductForPOS, v: ProductVariant) => void
  onCantidad:     (productId: number, variantId: number | null | undefined, qty: number) => void
  onQuitar:       (productId: number, variantId: number | null | undefined) => void
  onCobrar:       () => void
  /** Anula la cuenta activa (confirmación y borrado del borrador: el mismo flujo de cerrar pestaña). `antesDeBorrar` corre
   *  solo si se confirmó, antes de borrar: con platos marchados imprime el ANULADO para cocina y, si se marcó, registra la merma. */
  onAnular:       (antesDeBorrar?: AntesDeBorrar) => Promise<void>
  /** Acciones del POS de siempre (cliente, descuento, cargo, crédito), en ⋯ de la cuenta. */
  acciones:       ReadonlyArray<{ texto: string; onClick: () => void; deshabilitada?: boolean }>
  /** Cuenta en PDF ("corte de consumo"): respaldo de Imprimir ▾ › Cuenta cuando este equipo no tiene impresora térmica. */
  onCuentaPdf:    () => void
  /** admin / super_admin: puede fijar productos en la pestaña Favoritos desde el POS. */
  puedeFijar:     boolean
  /** Separar cuenta › Partes iguales: métodos normales del cobro y el cobro de la cuenta en una venta con N pagos. */
  metodosPartes:  PaymentMethod[]
  onCobrarPartes: (pagos: PaymentInput[]) => Promise<boolean>
  children?:      ReactNode
}

const REFRESCO_MS = 30_000
const AVISO_MS = 1600
const RESALTE_MS = 1600

/** Tecla N: solo fuera de un campo de texto y sin un diálogo encima (cobro, separar cuenta…). */
function teclaLibre(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return false
  const t = e.target instanceof HTMLElement ? e.target : null
  if (t && (t.isContentEditable || t.closest('input, textarea, select'))) return false
  return document.querySelector('[aria-modal="true"]') === null
}

const pedirEtiqueta = 'Ponle una etiqueta: mesa, nombre o «Para llevar».'

export function ModoCaja(props: ModoCajaProps) {
  const { ticket, totals, rate, mode, drafts, setTicket, negocio, usuario, maxTickets, cobroBloqueado, cobrosVersion } = props
  const { toast } = useToast()
  const buscarRef = useRef<HTMLInputElement | null>(null)

  const [datos, setDatos] = useState<CuentasCajaResponse | null>(null)
  const [ahora, setAhora] = useState(() => new Date())
  const [pedidoSel, setPedidoSel] = useState<number | null>(null)
  const [editando, setEditando] = useState(false)
  const [errorEtiqueta, setErrorEtiqueta] = useState<string | null>(null)
  const [pendiente, setPendiente] = useState<Pendiente>(null)
  const [vista, setVista] = useState<Vista>('productos')
  const [drawer, setDrawer] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [irVacia, setIrVacia] = useState(true) // al entrar: la caja arranca en una cuenta vacía
  // Mientras se abre una cuenta vacía (POST del borrador) se bloquea el toque: un producto o una fila tocados en ese
  // instante caerían en la cuenta equivocada. Al entrar, además, no se pinta nada hasta tener la cuenta lista.
  const [ocupado, setOcupado] = useState(false)
  const [listo, setListo] = useState(false)
  const normalizando = useRef(false)
  const [etiquetasCobradas, setEtiquetasCobradas] = useState<Record<number, string>>({})
  // Separar cuenta: ids de línea del borrador recién guardado (clave producto-variante → SaleItem.id). null = cerrado.
  const [separar, setSeparar] = useState<Map<string, number> | null>(null)
  const [preparandoSeparar, setPreparandoSeparar] = useState(false)
  // Tras "Cobrar ahora": se abre el cobro cuando la cuenta separada ya es la activa.
  const [cobrarEn, setCobrarEn] = useState<string | null>(null)
  // "+ Nueva": campo «Mesa o nombre…» abierto en la columna de cuentas; tras crear, la cuenta activa se resalta un instante.
  const [creando, setCreando] = useState(false)
  const [resaltar, setResaltar] = useState(false)
  // Modo mesero: la cuenta abierta se cobró (o anuló) en otra pantalla; se pasa a una cuenta vacía.
  const [cerradaFuera, setCerradaFuera] = useState(false)
  const vistaAntes = useRef<Vista>('productos')

  // Modo mesero: en el MISMO ciclo de refresco se releen las cuentas abiertas (las que abre o marcha un mesero en la tableta
  // aparecen aquí, y las que se cobran en otra pantalla salen). Refs: el intervalo siempre ve el ticket y las cuentas de ahora.
  const vivo = useRef({ ticket, drafts, setTicket })
  vivo.current = { ticket, drafts, setTicket }
  const releerCuentas = useCallback(async (): Promise<void> => {
    const { ticket: actual, drafts: d } = vivo.current
    if (d.loading) return
    const r = await d.refrescar(actual)
    if (r.activeId !== vivo.current.drafts.activeId) return
    if (r.ticket) { vivo.current.setTicket(r.ticket); void recargarComanda.current() }
    if (r.activaCerrada) setCerradaFuera(true)
  }, [])
  const recargarComanda = useRef<() => Promise<void>>(async () => {})

  const cargar = useCallback(() => {
    fetch('/api/pos/cuentas')
      .then(r => (r.ok ? r.json() as Promise<CuentasCajaResponse> : null))
      .then(d => {
        if (!d) return
        setDatos(d)
        if (d.modo_mesero) void releerCuentas()
      })
      .catch(() => { /* sin red: se queda lo último */ })
    setEtiquetasCobradas(leerEtiquetasCobradas())
  }, [releerCuentas])

  useEffect(() => { cargar() }, [cargar, cobrosVersion])
  useEffect(() => {
    const t = setInterval(() => { setAhora(new Date()); cargar() }, REFRESCO_MS)
    // Al volver a la pestaña (la cajera estaba en otra ventana) se refresca enseguida, sin esperar el ciclo.
    const alVolver = (): void => { if (document.visibilityState === 'visible') cargar() }
    document.addEventListener('visibilitychange', alVolver)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', alVolver) }
  }, [cargar])

  useEffect(() => {
    if (!resaltar) return
    const t = setTimeout(() => setResaltar(false), RESALTE_MS)
    return () => clearTimeout(t)
  }, [resaltar])

  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), AVISO_MS)
    return () => clearTimeout(t)
  }, [aviso])

  const activa = drafts.tabs.find(t => t.id === drafts.activeId)
  const etiquetaActiva = activa?.named ? activa.label : null
  const conPlatos = !ticketVacio(ticket)
  const comanda = useComanda({ draftId: drafts.activeId, ticket, totals, rate, etiqueta: etiquetaActiva, usuario, onCuentaPdf: props.onCuentaPdf })
  recargarComanda.current = comanda.recargar
  // Modo mesero: al abrir una cuenta se relee enseguida (un mesero pudo sumarle platos desde el último ciclo).
  const modoMesero = datos?.modo_mesero === true
  useEffect(() => { if (modoMesero) void releerCuentas() }, [drafts.activeId, modoMesero, releerCuentas])

  /* ── Servicio (el asistente): solo las cuentas del salón (con etiqueta); la marcha se conoce de la cuenta activa ── */
  const [marchas, setMarchas] = useState<Record<string, number>>({})
  const activaViva = useRef(drafts.activeId)
  activaViva.current = drafts.activeId
  useEffect(() => {
    const id = activaViva.current
    const at = comanda.ultimaAt ? Date.parse(comanda.ultimaAt) : NaN
    if (Number.isFinite(at)) setMarchas(prev => (prev[id] === at ? prev : { ...prev, [id]: at }))
  }, [comanda.ultimaAt])
  // Las mesas que lleva un mesero en su tableta le avisan a él; la caja recibe las suyas y la que tiene abierta.
  const cuentasServicio: CuentaServicio[] = useMemo(() => drafts.tabs.filter(t => t.named && (t.abiertaPor?.rol !== 'mesero' || t.id === drafts.activeId)).map(t => {
    const snap = t.id === drafts.activeId ? ticket : t.snapshot
    return {
      id: t.id, etiqueta: t.label, creada: t.createdAt ?? null, productos: snap.items.map(i => i.product_id),
      firma: firmaCuenta(snap), pideCuenta: !!t.pideCuenta, marchadaAt: marchas[t.id] ?? null,
    }
  }), [drafts.tabs, drafts.activeId, ticket, marchas])
  const servicio = useServicio(cuentasServicio, drafts.activeId)
  // Una cuenta del salón que desaparece se cobró (o la cerró otra pantalla): el asistente puede recordar la despedida.
  // Las que anula ESTA caja no cuentan (no hubo cliente que despedir).
  const anuladas = useRef(new Set<string>())
  const salonAntes = useRef<Map<string, string> | null>(null)
  const registrarCobrada = servicio.cobrada
  useEffect(() => {
    if (drafts.loading) return
    const ahoraIds = new Map(drafts.tabs.filter(t => t.named && t.abiertaPor?.rol !== 'mesero').map(t => [t.id, t.label]))
    salonAntes.current?.forEach((etiqueta, id) => { if (!ahoraIds.has(id) && !anuladas.current.has(id)) registrarCobrada(id, etiqueta) })
    salonAntes.current = ahoraIds
  }, [drafts.tabs, drafts.loading, registrarCobrada])

  /** La comanda lleva la etiqueta grande (Mesa 4 / Llevar · Dani): sin etiqueta, primero se nombra la cuenta. */
  const marchar = (): void => {
    if (etiquetaActiva === null) { setEditando(true); setErrorEtiqueta('Ponle una etiqueta antes de marchar: mesa, nombre o «Para llevar».'); return }
    void comanda.marchar()
  }

  /** Separar cuenta: primero se guarda la cuenta (el servidor reparte sobre lo que tiene) y con eso se abre la pantalla. */
  const abrirSeparar = async (): Promise<void> => {
    if (etiquetaActiva === null) { setEditando(true); setErrorEtiqueta('Ponle una etiqueta antes de separar: mesa, nombre o «Para llevar».'); return }
    const unidades = ticket.items.reduce((a, i) => a + (i.sale_mode === 'weight' ? 1 : i.quantity), 0)
    // Con un solo plato no hay reparto por ítems, pero sí "Partes iguales" (una pizza entre tres).
    if (unidades < 1) { toast('Agrega un plato para separar la cuenta.', 'warning'); return }
    setPreparandoSeparar(true)
    const r = await drafts.sincronizar(drafts.activeId, ticket)
    setPreparandoSeparar(false)
    if (!r.draft) { toast(r.error ?? 'No se pudo guardar la cuenta', 'error'); return }
    setSeparar(new Map(r.draft.items.flatMap((i): Array<[string, number]> => (typeof i.id === 'number' ? [[`${i.product_id}-${i.variant_id ?? 'x'}`, i.id]] : []))))
  }

  const separada = (r: { origen: ApiDraft; destino: ApiDraft }, accion: 'cobrar' | 'nueva' | 'otra', etiquetaDestino: string): void => {
    setSeparar(null)
    const activar = accion === 'cobrar' ? 'destino' : 'origen'
    setTicket(drafts.aplicarSeparacion(r.origen, r.destino, ticket, activar))
    void comanda.recargar()
    if (accion === 'cobrar') { setVista('cuenta'); setCobrarEn(String(r.destino.id)) }
    else toast(`Pasado a ${etiquetaDestino}`, 'success')
  }

  useEffect(() => {
    if (cobrarEn === null || drafts.activeId !== cobrarEn) return
    setCobrarEn(null)
    props.onCobrar()
  }, [cobrarEn, drafts.activeId, props])

  /* ── Navegación entre cuentas ── */

  const irACuentaVacia = useCallback(async () => {
    const vacia = drafts.tabs.find(t => t.id !== drafts.activeId && !t.named && ticketVacio(t.snapshot))
    if (vacia) { setTicket(drafts.switchTo(vacia.id, ticket)); return }
    setOcupado(true)
    try {
      const nuevo = await drafts.addTab(ticket)
      if (!nuevo) { toast(`Máximo ${maxTickets} cuentas abiertas por cajero`, 'warning'); return }
      setTicket(nuevo)
    } finally {
      setOcupado(false)
    }
  }, [drafts, ticket, setTicket, toast, maxTickets])

  useEffect(() => {
    if (!cerradaFuera) return
    setCerradaFuera(false)
    toast(`${etiquetaActiva ?? 'La cuenta'} ya se cerró en otra pantalla`, 'info')
    void irACuentaVacia()
  }, [cerradaFuera, etiquetaActiva, irACuentaVacia, toast])

  // Tras cargar o anular: si la activa es una cuenta EN ESPERA, se retoma la cuenta en curso (sin etiqueta) o se abre una vacía.
  useEffect(() => {
    // El ref evita la doble ejecución (React en modo estricto corre el efecto dos veces): dos POST abrirían dos cuentas y
    // la segunda, al llegar tarde, le quitaría al cajero la cuenta que ya tocó.
    if (!irVacia || drafts.loading || !activa || normalizando.current) return
    normalizando.current = true
    setIrVacia(false)
    const fin = (): void => { normalizando.current = false; setListo(true) }
    if (!activa.named) { fin(); return }
    const enCurso = drafts.tabs.find(t => !t.named && !ticketVacio(t.snapshot)) ?? drafts.tabs.find(t => !t.named)
    if (enCurso) { setTicket(drafts.switchTo(enCurso.id, ticket)); fin() }
    else void irACuentaVacia().finally(fin)
  }, [irVacia, drafts, activa, ticket, setTicket, irACuentaVacia])

  /** La cuenta activa sin etiqueta y con platos no se deja atrás: primero se nombra. */
  const exigirEtiqueta = (p: NonNullable<Pendiente>): boolean => {
    if (etiquetaActiva !== null || !conPlatos) return false
    setPendiente(p); setEditando(true); setErrorEtiqueta(pedirEtiqueta)
    setPedidoSel(null); setVista('cuenta'); setDrawer(false)
    return true
  }

  const abrirCuenta = (id: string): void => {
    setCreando(false); setResaltar(false)
    setDrawer(false); setPedidoSel(null); setVista('cuenta')
    if (id === drafts.activeId) return
    if (exigirEtiqueta({ tipo: 'cambiar', id })) return
    setEditando(false); setErrorEtiqueta(null)
    setTicket(drafts.switchTo(id, ticket))
  }

  const abrirPedido = (id: number): void => { setCreando(false); setDrawer(false); setPedidoSel(id); setVista('cuenta'); setEditando(false) }

  const cerrarNueva = (): void => { setCreando(false); setVista(vistaAntes.current) }

  /** "+ Nueva" (o tecla N): abre «Mesa o nombre…» en la columna de cuentas, donde el cajero ya está mirando. */
  const abrirNueva = (): void => {
    if (ocupado) return
    // Ya abierto: no se abre dos veces ni se cierra por un segundo toque (perdería el texto); se vuelve al campo.
    if (creando) { nuevaCampoRef.current?.focus(); return }
    setPedidoSel(null)
    if (exigirEtiqueta({ tipo: 'nueva' })) return
    setEditando(false); setErrorEtiqueta(null)
    if (!creando) vistaAntes.current = vista
    // Teléfono: la vista de cuentas; tableta: el panel deslizable. En escritorio la columna ya está a la vista.
    setCreando(true); setVista('cuentas'); setDrawer(true)
  }

  /** Crea la cuenta (con etiqueta, o sin ella = regla de siempre), la deja activa y lleva el foco al buscador de productos. */
  const crearNueva = async (etiqueta: string): Promise<void> => {
    setCreando(false)
    const reusar = activa && !activa.named && !conPlatos ? activa.id
      : drafts.tabs.find(t => t.id !== drafts.activeId && !t.named && ticketVacio(t.snapshot))?.id
    if (!etiqueta) {
      if (reusar !== activa?.id) await irACuentaVacia()
    } else if (reusar) {
      // La cuenta vacía que ya existe recibe la etiqueta (un PATCH): no se abre un borrador de más.
      const snap = reusar === drafts.activeId ? ticket : drafts.switchTo(reusar, ticket)
      if (reusar !== drafts.activeId) setTicket(snap)
      drafts.holdTab(reusar, etiqueta, snap)
    } else {
      setOcupado(true)
      try {
        const nuevo = await drafts.addTab(ticket, etiqueta)
        if (!nuevo) { toast(`Máximo ${maxTickets} cuentas abiertas por cajero`, 'warning'); return }
        setTicket(nuevo)
      } finally {
        setOcupado(false)
      }
    }
    if (etiqueta) setResaltar(true)
    setDrawer(false); setVista('productos')
    requestAnimationFrame(() => buscarRef.current?.focus())
  }

  const nuevaCampoRef = useRef<HTMLInputElement>(null)
  const abrirNuevaRef = useRef(abrirNueva)
  abrirNuevaRef.current = abrirNueva
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.key !== 'n' && e.key !== 'N') || !teclaLibre(e)) return
      e.preventDefault()
      abrirNuevaRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const enEspera = (): void => {
    if (!activa) return
    if (etiquetaActiva === null) { setPendiente({ tipo: 'espera' }); setEditando(true); setErrorEtiqueta(pedirEtiqueta); return }
    drafts.holdTab(activa.id, etiquetaActiva, ticket)
    toast(`${etiquetaActiva} en espera`, 'success')
    void irACuentaVacia()
    setVista('productos')
  }

  const guardarEtiqueta = (raw: string): void => {
    const etiqueta = raw.trim()
    if (!etiqueta) { setErrorEtiqueta(pedirEtiqueta); return }
    if (!activa) return
    drafts.holdTab(activa.id, etiqueta, ticket)
    setEditando(false); setErrorEtiqueta(null)
    const p = pendiente
    setPendiente(null)
    if (p?.tipo === 'espera') { toast(`${etiqueta} en espera`, 'success'); void irACuentaVacia(); setVista('productos') }
    else if (p?.tipo === 'nueva') { vistaAntes.current = 'productos'; setCreando(true); setVista('cuentas'); setDrawer(true) }
    else if (p?.tipo === 'cambiar') setTicket(drafts.switchTo(p.id, ticket))
  }

  const anular = async (): Promise<void> => {
    anuladas.current.add(drafts.activeId)
    await props.onAnular(comanda.hayMarchado ? comanda.anularMarchado : undefined)
    setIrVacia(true)
  }

  /* ── Productos ── */

  const agregado = (nombre: string): void => {
    setPedidoSel(null)
    setAviso(`Agregado: ${nombre}`)
  }
  const onProducto = (p: ProductForPOS): void => { props.onProducto(p); agregado(p.name) }
  const onExtra = (p: ProductForPOS, v: NonNullable<ProductForPOS['variants']>[number]): void => {
    props.onExtra(p, { id: v.id, name: v.valor, price_extra_usd: Number(v.precio_extra ?? 0), price_usd: v.price_usd ?? null, divisa_price_usd: v.divisa_price_usd ?? null, stock: v.stock })
    agregado(`${p.name} · ${v.valor}`)
  }

  /* ── Atajos: F2/F3/Esc los maneja BarraModos; F1 en la caja vuelve a Productos con el buscador ── */

  const kdsActivo = datos?.kds_activo ?? false
  const alF1 = useCallback((): void => { setVista('productos'); buscarRef.current?.focus() }, [])

  /* ── Filas de "Abiertas": borradores con etiqueta o con platos, sin la cuenta nueva que se está armando ── */

  const cuentas: CuentaFila[] = useMemo(() => drafts.tabs
    .map(t => ({ t, snap: t.id === drafts.activeId ? ticket : t.snapshot }))
    .filter(({ t, snap }) => t.named || (t.id !== drafts.activeId && !ticketVacio(snap)))
    .map(({ t, snap }) => {
      const tot = calcularTotales(snap)
      const minutos = minutosDesde(t.createdAt ?? ahora, ahora)
      const platos = snap.items.length
      return {
        id: t.id, etiqueta: t.label, platos, total_usd: tot.total_usd, total_bs: tot.total_bs,
        usuario: t.abiertaPor?.nombre ?? usuario, minutos, edad: edadFila(platos, minutos),
        tableta: t.abiertaPor?.rol === 'mesero', pideCuenta: !!t.pideCuenta, pidePartes: t.pidePartes ?? null,
      }
    })
    // Vacías de más de 24 h: fuera de la lista (y del contador), salvo la que el cajero tiene abierta ahora.
    .filter(c => c.id === drafts.activeId || cuentaVisible(c.platos, c.minutos))
    // "Pide la cuenta" arriba (Modo mesero); después, la más vieja primero.
    .sort((a, b) => Number(!!b.pideCuenta) - Number(!!a.pideCuenta) || b.minutos - a.minutos), [drafts.tabs, drafts.activeId, ticket, ahora, usuario])

  const viejas = cuentas.some(c => c.edad === 'rojo')
  const seleccion: Seleccion = pedidoSel !== null ? { tipo: 'pedido', id: pedidoSel } : { tipo: 'cuenta', id: drafts.activeId }
  const minutosActiva = activa?.createdAt && (activa.named || conPlatos) ? minutosDesde(activa.createdAt, ahora) : null
  const horaCaja = datos?.caja ? new Date(datos.caja.abierta_desde).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : null

  if (!listo) {
    return <div className={s.raiz} aria-busy="true"><div className={s.preparando}><span className={s.spinner} aria-label="Preparando la caja" /></div>{props.children}</div>
  }

  return (
    <div className={s.raiz} data-vista={vista} data-drawer={drawer ? '1' : '0'} data-testid="modo-caja" aria-busy={ocupado}>
      <BarraModos
        kdsActivo={kdsActivo}
        rate={rate}
        onCaja={alF1}
        inicio={<>
          {/* ui-ok: abre el panel de cuentas en tableta (contador y alerta) */}
          <button type="button" className={s.botonCuentas} onClick={() => setDrawer(d => !d)} aria-expanded={drawer} aria-controls="caja-cuentas" data-testid="boton-cuentas">
            <LayoutList size={18} aria-hidden="true" /> Cuentas
            <span className={`${s.contador}${viejas ? ` ${s.contadorRojo}` : ''}`} aria-label={viejas ? `${cuentas.length} abiertas, alguna sin cobrar hace más de 1 hora` : `${cuentas.length} abiertas`}>{cuentas.length}</span>
          </button>
          <p className={s.negocio}>{datos?.negocio ?? negocio}</p>
        </>}
        fin={<>
          {datos?.caja ? (
            <span className={`${s.barraDato} ${s.barraDatoCorto} ${s.ocultableTableta}`}>
              <span className={s.puntoCaja} aria-hidden="true" /><span>Caja abierta · {datos.caja.usuario} · {horaCaja}</span>
            </span>
          ) : null}
          <Link href="/mi-turno" className={s.barraTurno} data-testid="caja-mi-turno"><Award size={16} aria-hidden="true" /><span className={s.ocultableTableta}>Mi turno</span></Link>
          <HelpButton module="pos" variante="barra" />
        </>}
      />

      <div className={s.cuerpo}>
        <section id="caja-cuentas" className={`${s.columna} ${s.cuentas}`} aria-label="Cuentas de hoy">
          <CuentasLista
            cuentas={cuentas}
            porCobrar={datos?.por_cobrar ?? []}
            cobradas={datos?.cobradas ?? []}
            cobradoTotal={datos?.cobrado_total ?? { usd: 0, bs: 0 }}
            etiquetasCobradas={etiquetasCobradas}
            seleccion={seleccion}
            onCuenta={abrirCuenta}
            onPedido={abrirPedido}
            onNueva={abrirNueva}
            formNueva={creando ? (
              <NuevaCuenta
                abiertas={drafts.tabs.filter(t => t.named).map(t => ({ id: t.id, etiqueta: t.label }))}
                onCrear={e => { void crearNueva(e) }}
                onAbrir={abrirCuenta}
                onCerrar={cerrarNueva}
                campoRef={nuevaCampoRef}
              />
            ) : null}
            resaltada={resaltar ? drafts.activeId : null}
          />
        </section>

        <section className={`${s.columna} ${s.productos}`} aria-label="Productos">
          <ProductosCaja ref={buscarRef} rate={rate} mode={mode} puedeFijar={props.puedeFijar} onProducto={onProducto} onExtra={onExtra} />
        </section>

        <section className={`${s.columna} ${s.cuenta}`} aria-label="Cuenta seleccionada" data-testid="panel-cuenta">
          {pedidoSel !== null ? (
            <PedidoWebPanel key={pedidoSel} id={pedidoSel} onCobrado={() => { setPedidoSel(null); cargar() }} />
          ) : (
            <CuentaPanel
              ticket={ticket}
              totals={totals}
              rate={rate}
              etiqueta={etiquetaActiva}
              minutos={minutosActiva}
              usuario={activa?.abiertaPor?.nombre ?? usuario}
              editando={editando}
              errorEtiqueta={errorEtiqueta}
              cobroBloqueado={cobroBloqueado}
              onEditar={abierto => { setEditando(abierto); if (!abierto) { setErrorEtiqueta(null); setPendiente(null) } }}
              onGuardarEtiqueta={guardarEtiqueta}
              onEnEspera={enEspera}
              onCobrar={props.onCobrar}
              onCantidad={props.onCantidad}
              onQuitar={props.onQuitar}
              onAnular={() => { void anular() }}
              acciones={props.acciones}
              comanda={comanda}
              onMarchar={marchar}
              onDividir={() => { void abrirSeparar() }}
              servicio={etiquetaActiva !== null ? <ChecklistServicio items={servicio.checklist} onMarcar={i => servicio.marcar(i.ritual)} /> : null}
            />
          )}
        </section>
      </div>

      {/* ui-ok: cortina que cierra el panel deslizable (tableta) */}
      <button type="button" className={s.cortina} aria-label="Cerrar cuentas" tabIndex={-1} onClick={() => setDrawer(false)} />

      <nav className={s.barraInferior} aria-label="Vistas de la caja">
        {/* ui-ok: pestaña de la barra inferior (teléfono) */}
        <button type="button" className={s.tab} aria-current={vista === 'cuentas' ? 'page' : undefined} onClick={() => setVista('cuentas')} data-testid="tab-cuentas">
          <LayoutList size={20} aria-hidden="true" />Cuentas
          {cuentas.length > 0 && <span className={`${s.contador} ${s.tabBadge}${viejas ? ` ${s.contadorRojo}` : ''}`}>{cuentas.length}</span>}
        </button>
        {/* ui-ok: pestaña de la barra inferior (teléfono) */}
        <button type="button" className={s.tab} aria-current={vista === 'productos' ? 'page' : undefined} onClick={() => setVista('productos')}>
          <ShoppingBasket size={20} aria-hidden="true" />Productos
        </button>
        {/* ui-ok: pestaña de la barra inferior (teléfono) con el total */}
        <button type="button" className={`${s.tab} ${s.tabTotal}`} aria-current={vista === 'cuenta' ? 'page' : undefined} onClick={() => { setPedidoSel(null); setVista('cuenta') }} data-testid="tab-cuenta">
          <Receipt size={20} aria-hidden="true" />Cuenta {formatUsd(totals.total_usd)}
        </button>
      </nav>

      {separar && activa && (
        <SepararCaja
          draftId={drafts.activeId}
          ticket={ticket}
          itemIds={separar}
          etiqueta={etiquetaActiva ?? activa.label}
          rate={rate}
          destinos={cuentas.filter(c => c.id !== drafts.activeId).map(c => ({ id: c.id, etiqueta: c.etiqueta }))}
          onCerrar={() => setSeparar(null)}
          onSeparada={separada}
          totalUsd={totals.total_usd}
          totalBs={totals.total_bs}
          partes={{ tipo: 'cobrar', metodos: props.metodosPartes, bloqueado: cobroBloqueado, onCobrar: async pagos => { if (await props.onCobrarPartes(pagos)) setSeparar(null) } }}
          soloPartes={ticket.items.reduce((a, i) => a + (i.sale_mode === 'weight' ? 1 : i.quantity), 0) < 2}
          partesPedidas={activa.pidePartes ?? null}
        />
      )}
      <AsistenteSeguro>
        <AsistenteTarjeta
          tip={servicio.tip}
          asistente={servicio.asistente}
          rate={rate}
          mode={mode}
          donde="caja"
          onHecho={servicio.hecho}
          onAhoraNo={servicio.ahoraNo}
          onApagar={() => { void servicio.preferencia(false) }}
          onAgregar={(p, tip) => {
            if (tip.cuentaId !== drafts.activeId) { toast(`Abre ${tip.etiqueta} para agregar ${p.name}`, 'info'); return }
            onProducto(p)
            servicio.agregado(tip)
          }}
        />
      </AsistenteSeguro>
      {(ocupado || preparandoSeparar) && <div className={s.bloqueo} aria-hidden="true" />}
      {aviso && vista === 'productos' && <div className={s.avisoAgregado} role="status">{aviso} · {formatUsd(totals.total_usd)}</div>}
      {props.children}
    </div>
  )
}
