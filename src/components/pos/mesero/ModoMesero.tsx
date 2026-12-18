'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Award, BellRing, LayoutList, LogOut, Plus, Receipt, ShoppingBasket, Tablet, TabletSmartphone, UtensilsCrossed, X } from 'lucide-react'
import { useToast } from '@/components/ui'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useSalidaShell } from '@/components/layout/SalidaShell'
import { agregarItem, agregarItemConVariante, calcularTotales, limpiarTicket, removeLine, updateLineQty } from '@/lib/pos'
import type { ProductForPOS, TicketState } from '@/lib/pos'
import { minutosDesde } from '@/lib/pos-modo-cuentas'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { firmaCuenta } from '@/hooks/useDraftTabs'
import type { CuentaServicio } from '@/lib/servicio/motor'
import { AsistenteTarjeta } from '@/components/pos/servicio/AsistenteTarjeta'
import { AsistenteSeguro } from '@/components/pos/servicio/AsistenteSeguro'
import { aQuien, nombreVisible } from '@/lib/servicio/asistente'
import { ChecklistServicio } from '@/components/pos/servicio/ChecklistServicio'
import { useServicio } from '@/components/pos/servicio/useServicio'
import { ProductosCaja } from '@/components/pos/cuentas/ProductosCaja'
import { NuevaCuenta } from '@/components/pos/cuentas/NuevaCuenta'
import { useComanda } from '@/components/pos/cuentas/useComanda'
import { QtyInput } from '@/components/pos/QtyInput'
import { VariantSelector } from '@/components/products/VariantSelector'
import type { ProductVariant } from '@/components/products/VariantSelector'
import { CuentaMesero } from './CuentaMesero'
import type { AccionCuenta } from './CuentaMesero'
import { SepararCaja } from '@/components/pos/cuentas/SepararCaja'
import type { ApiDraft } from '@/hooks/useDraftTabs'
import { ListaMesero } from './ListaMesero'
import type { FiltroMesero } from './ListaMesero'
import { useCuentasMesero } from './useCuentasMesero'
import { HelpButton } from '@/components/help/HelpButton'
import { MODO_MESERO_INFO } from '@/lib/roles-info'
import { PasaTableta, pedirTokenOpinion } from '@/components/opinion/PasaTableta'
import type { OpinionTokenRespuesta } from '@/types/opinion'
import s from '@/components/pos/cuentas/ModoCaja.module.css'
import m from './Mesero.module.css'

interface ModoMeseroProps {
  negocio:     string
  usuario:     { id: number; nombre: string }
  rateInicial: number
  /** Rol `mesero` (MeseroShell): la pantalla ocupa el shell mínimo. Admin y cajero la ven dentro del panel. */
  shellPropio: boolean
  /** Menú «Cuenta» (separar, partes iguales, mover platos, renombrar). Rol mesero: según el ajuste del dueño; admin/cajero: sí. */
  accionesCuenta: boolean
}

type Vista = 'cuentas' | 'productos' | 'cuenta'
type Variante = NonNullable<ProductForPOS['variants']>[number]

const AVISO_MS = 1600
/** Reloj de la lista (minutos abiertos): basta con uno por minuto. */
const RELOJ_MS = 60_000

/**
 * Modo mesero en tableta (/mesero). El mesero crea la mesa o la atención, elige productos, anota y marcha a cocina; NO cobra.
 * Usa exactamente las mismas cuentas del Modo Caja (borradores del POS, comanda y marcha): lo que abre aquí aparece en
 * "Cuentas de hoy" de la caja en su ciclo de refresco, y al revés. La cajera cobra; la cuenta cobrada sale de la tableta.
 *   Tableta horizontal (≥1024): Cuentas · Productos · Cuenta.
 *   Tableta vertical (768–1023): Productos · Cuenta (≈ 38 %); Cuentas desliza desde la izquierda.
 *   Teléfono (<768): una vista a la vez con barra inferior.
 * Rol `mesero`: una sola barra arriba (la navy); quien atiende y "Salir" vienen del shell (SalidaShellContext).
 * El asistente nunca flota sobre productos ni categorías en la tableta: va dentro de la columna de la cuenta, arriba del total
 * (sin cuenta abierta en vertical, al pie de la columna de productos). Solo en el teléfono flota, bajo la barra navy.
 */
export function ModoMesero({ negocio, usuario, rateInicial, shellPropio, accionesCuenta }: ModoMeseroProps) {
  const { toast } = useToast()
  const salida = useSalidaShell()
  const telefono = useMediaQuery('(max-width: 767px)')
  const vertical = useMediaQuery('(max-width: 1023px)')
  const rate = rateInicial
  const buscarRef = useRef<HTMLInputElement | null>(null)
  const nuevaCampoRef = useRef<HTMLInputElement>(null)
  const [filtro, setFiltro] = useState<FiltroMesero>(shellPropio ? 'mias' : 'todas')
  const [creando, setCreando] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [vista, setVista] = useState<Vista>('cuentas')
  const [ahora, setAhora] = useState(() => new Date())
  const [peso, setPeso] = useState<ProductForPOS | null>(null)
  const [conVariantes, setConVariantes] = useState<ProductForPOS | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  // Opinión del cliente: la cuenta que se acaba de cobrar ofrece "Pásale la tableta" (solo si el negocio la tiene activa).
  const [cobrada, setCobrada] = useState<{ etiqueta: string; datos: OpinionTokenRespuesta } | null>(null)
  const [tableta, setTableta] = useState(false)
  // Armar la cuenta (menú «Cuenta»): qué diálogo está abierto y los ids de línea del servidor con que se separa.
  const [armar, setArmar] = useState<{ accion: Exclude<AccionCuenta, 'renombrar'>; itemIds: Map<string, number> } | null>(null)
  const [renombrando, setRenombrando] = useState(false)
  const [errorEtiqueta, setErrorEtiqueta] = useState<string | null>(null)

  const cuentasApi = useCuentasMesero({
    rate,
    onCerrada: (etiqueta, id) => {
      toast(`${etiqueta} ya se cobró en caja`, 'info')
      // Anulada en vez de cobrada, o ajuste apagado: el servidor responde 404 y no aparece nada.
      void pedirTokenOpinion({ draft: Number(id) }).then(datos => { if (datos) setCobrada({ etiqueta, datos }) })
    },
    onError:   mensaje => toast(mensaje, 'error'),
  })
  const { cuentas, selId, mutar } = cuentasApi
  const actual = cuentas.find(c => c.id === selId) ?? null
  const ticket: TicketState = cuentasApi.ticket ?? limpiarTicket(rate)
  const totals = useMemo(() => calcularTotales(ticket), [ticket])

  const comanda = useComanda({
    draftId: selId ?? '', ticket, totals, rate, etiqueta: actual?.etiqueta ?? null, usuario: usuario.nombre,
    // La cuenta para el cliente la imprime la caja: la tableta nunca la pide.
    onCuentaPdf: () => {},
  })

  // Cada lectura del salón relee también la comanda de la cuenta abierta (la caja pudo marchar o anular lo marchado).
  const recargarComanda = comanda.recargar
  useEffect(() => { if (cuentasApi.version > 0) void recargarComanda() }, [cuentasApi.version, recargarComanda])

  /* ── Servicio (el asistente): el motor ve todas las cuentas del salón; la marcha se conoce de la cuenta abierta ── */
  // Última marcha conocida por cuenta. Solo cambia cuando cambia la hora de la comanda (no al cambiar de cuenta: en ese
  // instante la comanda todavía es la de la anterior).
  const [marchas, setMarchas] = useState<Record<string, number>>({})
  const selVivo = useRef(selId)
  selVivo.current = selId
  useEffect(() => {
    const id = selVivo.current
    const at = comanda.ultimaAt ? Date.parse(comanda.ultimaAt) : NaN
    if (id && Number.isFinite(at)) setMarchas(prev => (prev[id] === at ? prev : { ...prev, [id]: at }))
  }, [comanda.ultimaAt])
  // El asistente habla de TUS mesas (las que abriste) y de la que tienes abierta en pantalla: las de otro mesero no te avisan.
  const cuentasServicio: CuentaServicio[] = useMemo(() => cuentas.filter(c => c.abiertaPor?.id === usuario.id || c.id === selId).map(c => ({
    id: c.id, etiqueta: c.etiqueta, creada: c.creada, productos: c.ticket.items.map(i => i.product_id),
    firma: firmaCuenta(c.ticket), pideCuenta: !!c.pideCuenta, marchadaAt: marchas[c.id] ?? null,
  })), [cuentas, marchas, usuario.id, selId])
  const servicio = useServicio(cuentasServicio, selId)
  // Una cuenta que sale del salón es una cuenta cobrada en la caja: el asistente puede recordar la despedida.
  const antes = useRef<Map<string, string> | null>(null)
  const registrarCobrada = servicio.cobrada
  useEffect(() => {
    if (cuentasApi.cargando) return
    const ahoraIds = new Map(cuentas.filter(c => c.abiertaPor?.id === usuario.id).map(c => [c.id, c.etiqueta]))
    antes.current?.forEach((etiqueta, id) => { if (!ahoraIds.has(id)) registrarCobrada(id, etiqueta) })
    antes.current = ahoraIds
  }, [cuentas, cuentasApi.cargando, registrarCobrada, usuario.id])

  useEffect(() => {
    const t = setInterval(() => setAhora(new Date()), RELOJ_MS)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), AVISO_MS)
    return () => clearTimeout(t)
  }, [aviso])

  /* ── Cuentas ── */

  const abrirCuenta = (id: string): void => {
    setCreando(false); setDrawer(false); setVista('productos')
    void cuentasApi.seleccionar(id)
  }

  const abrirNueva = (): void => {
    if (creando) { nuevaCampoRef.current?.focus(); return }
    setCreando(true); setVista('cuentas'); setDrawer(true)
  }

  const crearNueva = async (etiqueta: string): Promise<void> => {
    if (!etiqueta) return
    setOcupado(true)
    const ok = await cuentasApi.crear(etiqueta)
    setOcupado(false)
    if (!ok) return
    setCreando(false); setDrawer(false); setVista('productos')
    requestAnimationFrame(() => buscarRef.current?.focus())
  }

  /* ── Productos (nada se agrega sin una cuenta abierta) ── */

  const conCuenta = (): boolean => {
    if (selId) return true
    toast('Abre o elige una cuenta primero', 'warning')
    setVista('cuentas'); setDrawer(true)
    return false
  }
  const agregado = (nombre: string): void => setAviso(`Agregado: ${nombre}`)

  const onProducto = (p: ProductForPOS): void => {
    if (!conCuenta()) return
    if (p.sale_mode === 'weight') { setPeso(p); return }
    if (p.has_variants) { setConVariantes(p); return }
    mutar(t => agregarItem(t, p, 1))
    agregado(p.name)
  }
  const onExtra = (p: ProductForPOS, v: Variante): void => {
    if (!conCuenta()) return
    mutar(t => agregarItemConVariante(t, p, { id: v.id, name: v.valor, price_extra_usd: Number(v.precio_extra ?? 0), price_usd: v.price_usd ?? null, divisa_price_usd: v.divisa_price_usd ?? null }))
    agregado(`${p.name} · ${v.valor}`)
  }
  const onVariante = (v: ProductVariant): void => {
    const p = conVariantes
    setConVariantes(null)
    if (!p || !selId) return
    mutar(t => agregarItemConVariante(t, p, v))
    agregado(`${p.name} · ${v.name}`)
  }

  /* ── Cuenta abierta ── */

  const onCantidad = useCallback((pid: number, vid: number | null | undefined, qty: number): void => mutar(t => updateLineQty(t, pid, vid, qty)), [mutar])
  const onQuitar = useCallback((pid: number, vid: number | null | undefined): void => mutar(t => removeLine(t, pid, vid)), [mutar])
  const onNota = useCallback((pid: number, vid: number | null | undefined, nota: string): void => mutar(t => ({
    ...t,
    items: t.items.map(i => (i.product_id === pid && (i.variant_id ?? null) === (vid ?? null) ? { ...i, nota: nota || undefined } : i)),
  })), [mutar])

  /** Marchar: primero se guarda la cuenta (la caja ve lo mismo que cocina), luego la MISMA marcha del Modo Caja. */
  const marchar = async (): Promise<void> => {
    setOcupado(true)
    const ok = await cuentasApi.guardarYa()
    setOcupado(false)
    if (!ok) return
    await comanda.marchar()
    void cuentasApi.recargar()
  }

  const pedirCuenta = async (pide: boolean): Promise<void> => {
    setOcupado(true)
    const ok = await cuentasApi.pedirCuenta(pide)
    setOcupado(false)
    if (ok) toast(pide ? `${actual?.etiqueta ?? 'La cuenta'}: la caja ya la ve para cobrar` : 'Listo: ya no pide la cuenta', 'success')
  }

  /* ── Armar la cuenta (menú «Cuenta»): los MISMOS endpoints del Modo Caja; nunca cobra ── */

  const abrirAccion = async (accion: Exclude<AccionCuenta, 'renombrar'>): Promise<void> => {
    setOcupado(true)
    // Se separa sobre lo que tiene el servidor: primero se guarda y se relee la cuenta (ids de línea al día).
    const itemIds = await cuentasApi.prepararSeparar()
    setOcupado(false)
    if (itemIds) setArmar({ accion, itemIds })
  }

  const separada = (r: { origen: ApiDraft; destino: ApiDraft }, _accion: 'cobrar' | 'nueva' | 'otra', etiquetaDestino: string): void => {
    setArmar(null)
    cuentasApi.aplicarSeparacion(r.origen, r.destino)
    void comanda.recargar()
    toast(`Pasado a ${etiquetaDestino}`, 'success')
  }

  const pedirEnPartes = async (n: number): Promise<void> => {
    const ok = await cuentasApi.pedirCuenta(true, n)
    if (!ok) return
    setArmar(null)
    toast(`${actual?.etiqueta ?? 'La cuenta'}: la caja la ve para cobrar en ${n} partes`, 'success')
  }

  const renombrar = async (raw: string): Promise<void> => {
    const etiqueta = raw.trim()
    if (!etiqueta) { setErrorEtiqueta('Ponle mesa o nombre a la cuenta'); return }
    if (etiqueta === actual?.etiqueta) { setRenombrando(false); setErrorEtiqueta(null); return }
    if (cuentas.some(c => c.id !== selId && c.etiqueta.toLocaleLowerCase('es') === etiqueta.toLocaleLowerCase('es'))) {
      setErrorEtiqueta(`Ya hay una cuenta «${etiqueta}» abierta`); return
    }
    setOcupado(true)
    const ok = await cuentasApi.renombrar(etiqueta)
    setOcupado(false)
    if (!ok) return
    setRenombrando(false); setErrorEtiqueta(null)
    toast(`Ahora se llama ${etiqueta}`, 'success')
  }

  /** Dónde va el asistente, siempre en el flujo (nunca flota encima de productos ni categorías): en la tableta, en la columna
   *  de la cuenta, arriba del total (o al pie de los productos en vertical sin cuenta abierta, porque esa columna no se
   *  muestra); en el teléfono, en la vista que esté a la vista. Un solo lugar a la vez: nunca dos tarjetas. */
  const lugarAsistente: 'lista' | 'cuenta' | 'productos' = telefono
    ? (vista === 'cuentas' ? 'lista' : vista)
    : actual || !vertical ? 'cuenta' : 'productos'
  const asistente = (
    <AsistenteSeguro>
      <AsistenteTarjeta
        tip={servicio.tip}
        asistente={servicio.asistente}
        rate={rate}
        mode={ticket.price_mode}
        donde="mesero-panel"
        onHecho={servicio.hecho}
        onAhoraNo={servicio.ahoraNo}
        onApagar={() => { void servicio.preferencia(false) }}
        onAgregar={(p, tip) => {
          // Solo en la cuenta de la tarjeta: si el mesero está en otra, primero se abre aquella.
          if (tip.cuentaId !== selId) { toast(`Abre ${tip.etiqueta} para agregar ${p.name}`, 'info'); return }
          onProducto(p)
          servicio.agregado(tip)
        }}
      />
    </AsistenteSeguro>
  )

  const minutosActual = actual?.creada ? minutosDesde(actual.creada, ahora) : null
  const quien = actual?.abiertaPor ? (actual.abiertaPor.id === usuario.id ? 'Tú' : actual.abiertaPor.nombre) : null

  return (
    <div
      className={m.raiz}
      data-shell={shellPropio ? 'mesero' : 'panel'}
      data-vista={vista}
      data-drawer={drawer ? '1' : '0'}
      data-cuenta={actual ? '1' : '0'}
      data-testid="modo-mesero"
      aria-busy={ocupado}
    >
      {/* Rol mesero: es la ÚNICA barra de la pantalla (el shell no pinta la suya), así que es el banner de la página. */}
      <header className={m.barra} role={salida ? 'banner' : undefined}>
        {/* ui-ok: abre el panel de cuentas en tableta vertical (contador) */}
        <button type="button" className={m.botonCuentas} onClick={() => setDrawer(d => !d)} aria-expanded={drawer} aria-controls="mesero-cuentas" data-testid="mesero-boton-cuentas">
          <LayoutList size={18} aria-hidden="true" /> Cuentas
          <span className={s.contador}>{cuentas.length}</span>
        </button>
        <span className={m.modo} data-testid="mesero-encabezado">
          <Tablet size={16} aria-hidden="true" />
          <span>{MODO_MESERO_INFO.encabezado}<span className={m.lema}>{` — ${MODO_MESERO_INFO.lema}`}</span></span>
        </span>
        <p className={m.negocio} title="Modo mesero"><Tablet size={16} aria-hidden="true" className={m.negocioIcono} /><span>{negocio}</span></p>
        <span className={m.barraDerecha}>
          {actual ? (
            // ui-ok: la cuenta abierta en la barra (mesa y total); en el teléfono lleva a la vista de la cuenta
            <button type="button" className={m.barraCuenta} onClick={() => setVista('cuenta')} data-testid="mesero-barra-cuenta" aria-label={`${actual.etiqueta}, total ${formatUsd(totals.total_usd)}`}>
              <span className={m.barraMesa}>{actual.etiqueta}</span>
              <span className={m.barraTotal}>
                <span className={m.barraUsd}>{formatUsd(totals.total_usd)}</span>
                <span className={m.barraBs}>{formatBs(totals.total_bs)}</span>
              </span>
            </button>
          ) : (
            // ui-ok: atajo "Nueva cuenta" en la barra cuando no hay ninguna abierta
            <button type="button" className={m.barraNueva} onClick={abrirNueva} data-testid="mesero-barra-nueva">
              <Plus size={18} aria-hidden="true" />Nueva cuenta
            </button>
          )}
          {servicio.apagadoPorMi && (
            // ui-ok: vuelve a encender al asistente para este usuario (pastilla de la barra)
            <button type="button" className={m.barraAsistente} onClick={() => { void servicio.preferencia(true) }} data-testid="antonio-encender" aria-label={`Encender ${aQuien(servicio.asistente)}`}>
              <BellRing size={16} aria-hidden="true" /><span className={m.ocultableVertical}>{nombreVisible(servicio.asistente)}</span>
            </button>
          )}
          <span className={m.ocultableVertical}>Tasa {rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          <Link href="/mi-turno?desde=mesero" className={s.barraTurno} data-testid="mesero-mi-turno" aria-label="Mi turno"><Award size={16} aria-hidden="true" /><span className={m.ocultableVertical}>Mi turno</span></Link>
          <HelpButton module="mesero" variante="barra" />
          {salida && (
            <>
              <span className={m.usuario} data-testid="mesero-usuario">{salida.usuario}</span>
              {/* ui-ok: Salir / Cambiar de usuario en la barra navy (el shell del mesero no tiene cinta propia) */}
              <button type="button" className={m.barraSalir} onClick={salida.salir} aria-label={salida.texto} title={salida.texto} data-testid="mesero-salir">
                <LogOut size={18} aria-hidden="true" /><span className={m.salirTexto}>{salida.texto}</span>
              </button>
            </>
          )}
        </span>
      </header>

      <div className={m.cuerpo}>
        <section id="mesero-cuentas" className={`${s.columna} ${m.lista}`} aria-label="Cuentas abiertas">
          <ListaMesero
            cuentas={cuentas}
            usuarioId={usuario.id}
            filtro={filtro}
            onFiltro={setFiltro}
            selId={selId}
            ahora={ahora}
            cargando={cuentasApi.cargando}
            onCuenta={abrirCuenta}
            onNueva={abrirNueva}
            formNueva={creando ? (
              <NuevaCuenta
                abiertas={cuentas.map(c => ({ id: c.id, etiqueta: c.etiqueta }))}
                onCrear={e => { void crearNueva(e) }}
                onAbrir={abrirCuenta}
                onCerrar={() => setCreando(false)}
                campoRef={nuevaCampoRef}
                permitirSinNombre={false}
              />
            ) : null}
          />
          {lugarAsistente === 'lista' && asistente}
        </section>

        <section className={`${s.columna} ${m.productos}`} aria-label="Productos">
          <ProductosCaja ref={buscarRef} rate={rate} mode={ticket.price_mode} puedeFijar={false} onProducto={onProducto} onExtra={onExtra} grillaClassName={m.grilla} />
          {lugarAsistente === 'productos' && asistente}
        </section>

        <section className={`${s.columna} ${m.cuentaCol}`} aria-label="Cuenta abierta" data-testid="mesero-panel-cuenta">
          {actual && cuentasApi.ticket ? (
            <CuentaMesero
              etiqueta={actual.etiqueta}
              ticket={ticket}
              totals={totals}
              rate={rate}
              minutos={minutosActual}
              abiertaPor={quien}
              pideCuenta={!!actual.pideCuenta}
              pidePartes={actual.pidePartes}
              guardando={cuentasApi.guardando}
              comanda={comanda}
              onCantidad={onCantidad}
              onQuitar={onQuitar}
              onNota={onNota}
              onMarchar={() => { void marchar() }}
              onPedirCuenta={pide => { void pedirCuenta(pide) }}
              ocupado={ocupado}
              servicio={<ChecklistServicio items={servicio.checklist} onMarcar={i => servicio.marcar(i.ritual)} />}
              asistente={lugarAsistente === 'cuenta' ? asistente : null}
              accionesCuenta={accionesCuenta}
              hayOtras={cuentas.some(c => c.id !== selId)}
              onAccion={a => { void abrirAccion(a) }}
              renombrando={renombrando}
              errorEtiqueta={errorEtiqueta}
              onRenombrando={v => { setRenombrando(v); setErrorEtiqueta(null) }}
              onRenombrar={e => { void renombrar(e) }}
            />
          ) : (
            <div className={m.sinCuenta}>
              <UtensilsCrossed size={32} aria-hidden="true" />
              <strong>Elige una cuenta o abre una nueva</strong>
              <span>Las cuentas que abras aquí aparecen solas en la caja. La cajera cobra.</span>
            </div>
          )}
          {!(actual && cuentasApi.ticket) && lugarAsistente === 'cuenta' && asistente}
        </section>
      </div>

      {/* ui-ok: cortina que cierra el panel deslizable (tableta vertical) */}
      <button type="button" className={m.cortina} aria-label="Cerrar cuentas" tabIndex={-1} onClick={() => { setDrawer(false); setCreando(false) }} />

      <nav className={m.barraInferior} aria-label="Vistas del modo mesero">
        {/* ui-ok: pestaña de la barra inferior (teléfono) */}
        <button type="button" className={s.tab} aria-current={vista === 'cuentas' ? 'page' : undefined} onClick={() => setVista('cuentas')}>
          <LayoutList size={20} aria-hidden="true" />Cuentas
        </button>
        {/* ui-ok: pestaña de la barra inferior (teléfono) */}
        <button type="button" className={s.tab} aria-current={vista === 'productos' ? 'page' : undefined} onClick={() => setVista('productos')}>
          <ShoppingBasket size={20} aria-hidden="true" />Productos
        </button>
        {/* ui-ok: pestaña de la barra inferior (teléfono) con el total informativo */}
        <button type="button" className={s.tab} aria-current={vista === 'cuenta' ? 'page' : undefined} onClick={() => setVista('cuenta')}>
          <Receipt size={20} aria-hidden="true" />{actual ? `${actual.etiqueta} · ${formatUsd(totals.total_usd)}` : 'Cuenta'}
        </button>
      </nav>

      {peso && (
        <QtyInput
          product={peso}
          rate={rate}
          mode={ticket.price_mode}
          onConfirm={qty => { const p = peso; setPeso(null); mutar(t => agregarItem(t, p, qty)); agregado(p.name) }}
          onClose={() => setPeso(null)}
        />
      )}
      <VariantSelector
        open={conVariantes !== null}
        onClose={() => setConVariantes(null)}
        product={conVariantes ? {
          id: conVariantes.id, name: conVariantes.name, sale_mode: conVariantes.sale_mode,
          price_per_unit_usd: conVariantes.price_per_unit_usd, price_per_kg_usd: conVariantes.price_per_kg_usd,
          wholesale_price_usd: conVariantes.wholesale_price_usd, wholesale_price_per_kg_usd: conVariantes.wholesale_price_per_kg_usd,
        } : null}
        mode={ticket.price_mode}
        rate={rate}
        onSelect={onVariante}
      />
      {aviso && <div className={m.aviso} role="status">{aviso} · {formatUsd(totals.total_usd)}</div>}
      {cobrada && !tableta && (
        <div className={m.opinion} role="status" data-testid="mesero-opinion">
          <span className={m.opinionTexto}>{cobrada.etiqueta} ya se cobró</span>
          {/* ui-ok: acción principal del aviso de cuenta cobrada (abre la opinión del cliente a pantalla completa) */}
          <button type="button" className={m.opinionBoton} onClick={() => setTableta(true)} data-testid="mesero-pasa-tableta">
            <TabletSmartphone size={18} aria-hidden="true" />Pásale la tableta
          </button>
          {/* ui-ok: cierra el aviso sin pedir opinión */}
          <button type="button" className={m.opinionCerrar} onClick={() => setCobrada(null)} aria-label="Cerrar aviso">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      )}
      {armar && actual && cuentasApi.ticket && (
        <SepararCaja
          draftId={actual.id}
          ticket={ticket}
          itemIds={armar.itemIds}
          etiqueta={actual.etiqueta}
          rate={rate}
          destinos={cuentas.filter(c => c.id !== actual.id).map(c => ({ id: c.id, etiqueta: c.etiqueta }))}
          onCerrar={() => setArmar(null)}
          onSeparada={separada}
          totalUsd={totals.total_usd}
          totalBs={totals.total_bs}
          partes={{ tipo: 'pedir', onPedir: pedirEnPartes }}
          soloPartes={armar.accion === 'partes'}
          soloItems={armar.accion !== 'partes'}
          acciones={armar.accion === 'mover' ? ['otra'] : ['nueva']}
          partesPedidas={actual.pidePartes}
          titulo={armar.accion === 'partes' ? `Partes iguales · ${actual.etiqueta}` : armar.accion === 'mover' ? `Mover platos · ${actual.etiqueta}` : undefined}
        />
      )}
      {tableta && cobrada && <PasaTableta datos={cobrada.datos} onCerrar={() => { setTableta(false); setCobrada(null) }} />}
    </div>
  )
}
