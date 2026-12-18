'use client'

import { useState, useEffect, useRef, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { usePOS } from '@/hooks/usePOS'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useDraftTabs } from '@/hooks/useDraftTabs'
import { useTicketFinancing } from '@/hooks/useTicketFinancing'
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard'
import { calcularTotales, ticketVacio } from '@/lib/pos'
import { lineaPagandoEnDivisa } from '@/lib/descuento-divisa'
import { OpcionMerma } from '@/components/pos/cuentas/OpcionMerma'
import type { AntesDeBorrar } from '@/components/pos/cuentas/ModoCaja'
import { LeftPanel } from './LeftPanel'
import { TicketPanel } from './TicketPanel'
import { DraftTabs } from '@/components/pos/DraftTabs'
import { CajaAperturaScreen } from '@/components/pos/CajaAperturaScreen'
import { MobileCartBar } from '@/components/pos/MobileCartBar'
import type { KredixCobroInput } from '@/types/kredix'
import { CobroModal, type DescuentoDivisaPedido } from '@/components/pos/CobroModal'
import { SuccessTicketPanel, type SaleSummary } from '@/components/pos/SuccessTicketPanel'
import { printSaleThermal } from '@/lib/thermal-print'
import { ScannerModal } from '@/components/pos/ScannerModal'
import { ClienteModal } from '@/components/pos/ClienteModal'
import { CotizacionModal } from '@/components/pos/CotizacionModal'
import { PinDescuentoModal } from '@/components/pos/PinDescuentoModal'
import { CargoModal } from '@/components/pos/CargoModal'
import { CreditoModal } from '@/components/pos/CreditoModal'
import { QtyInput } from '@/components/pos/QtyInput'
import { VariantSelector } from '@/components/products/VariantSelector'
import { HelpButton } from '@/components/help/HelpButton'
import { AvisoModos } from '@/components/pos/AvisoModos'
import { generarCorteConsumoPDF } from '@/components/pos/CorteConsumoPDF'
import { useToast } from '@/components/ui'
import { useConfirm } from '@/context/ConfirmContext'
import { useHardwareScanner } from '@/hooks/useHardwareScanner'
import type { PaymentInput, ProductForPOS, SaleResult } from '@/lib/pos'
import { ModoCaja, recordarEtiquetaCobrada } from '@/components/pos/cuentas/ModoCaja'
import { AsistentePOS, type CobroPOS } from '@/components/pos/servicio/AsistentePOS'
import { AsistenteSeguro } from '@/components/pos/servicio/AsistenteSeguro'
import { MODO_CUENTAS_MAX_TICKETS } from '@/lib/pos-modo-cuentas'
import styles from './pos.module.css'

// useSearchParams exige un límite de Suspense para prerender (App Router).
export default function POSPage() {
  return (
    <Suspense fallback={<div className={styles.loadingScreen}><div className={styles.spinner} /></div>}>
      <POSView />
    </Suspense>
  )
}

function POSView() {
  const pos = usePOS()
  const { toast } = useToast()
  const confirm = useConfirm()
  const [weightProduct, setWeightProduct] = useState<ProductForPOS | null>(null)
  const [cartOpen, setCartOpen]           = useState(false)
  const isMobile                          = useMediaQuery('(max-width: 767px)')
  const [scannerOpen, setScannerOpen]     = useState(false)
  const [businessName, setBusinessName]   = useState('')
  const [maxOpenTickets, setMaxOpenTickets] = useState(5)
  const [divisaActive, setDivisaActive]   = useState(true)
  const [userRole, setUserRole]           = useState<'admin' | 'super_admin' | 'cashier'>('cashier')
  const [userName, setUserName]           = useState('')
  const [userId, setUserId]               = useState<number | null>(null)
  // Modo mesero guardado (settings.pos_modo_mesero): solo para el aviso de modos al admin.
  const [modoMesero, setModoMesero]       = useState(false)
  // Modo Caja restaurante (settings.pos_modo_cuentas): null mientras carga la configuración, para no pintar las pestañas y cambiar.
  const [modoCuentas, setModoCuentas]     = useState<boolean | null>(null)
  const [cobrosVersion, setCobrosVersion] = useState(0)
  // Descuento por pago en divisa (Configuración › Cobro y precios): null = apagado.
  const [ddConfig, setDdConfig] = useState<{ pct: number; divisaMethodIds: number[] } | null>(null)
  // Modo Caja › Partes iguales: la venta cobrada (UNA venta con N pagos) para el mismo panel de éxito del cobro normal.
  const [exitoPartes, setExitoPartes] = useState<SaleSummary | null>(null)
  // POS clásico: el último ticket cobrado (o vendido a crédito), para la despedida del asistente.
  const [cobroPOS, setCobroPOS] = useState<CobroPOS | null>(null)

  useEffect(() => {
    fetch('/api/config/business')
      .then(r => r.json())
      .then((j: { business?: { name?: string; max_open_tickets?: number; pos_modo_cuentas?: boolean; pos_modo_mesero?: boolean; cobro?: { divisaActive?: boolean }; descuento_divisa?: { activo?: boolean; pct?: number | null }; divisa_method_ids?: number[] } }) => {
        if (j.business?.cobro?.divisaActive === false) setDivisaActive(false)
        const dd = j.business?.descuento_divisa
        if (dd?.activo && typeof dd.pct === 'number') setDdConfig({ pct: dd.pct, divisaMethodIds: j.business?.divisa_method_ids ?? [] })
        if (j.business?.name) setBusinessName(j.business.name)
        if (j.business?.max_open_tickets) setMaxOpenTickets(j.business.max_open_tickets)
        // Con el modo activo el servidor ya admite 50 cuentas por cajero (lib/pos-modo-cuentas): el tope del cliente lo acompaña.
        if (j.business?.pos_modo_cuentas === true) setMaxOpenTickets(MODO_CUENTAS_MAX_TICKETS)
        setModoCuentas(j.business?.pos_modo_cuentas === true)
        setModoMesero(j.business?.pos_modo_mesero === true)
      })
      .catch(() => setModoCuentas(false))
  }, [])

  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => r.json())
      .then((j: { user?: { role?: string; name?: string; userId?: number } }) => {
        if (j.user?.name) setUserName(j.user.name)
        if (typeof j.user?.userId === 'number') setUserId(j.user.userId)
        const role = j.user?.role
        if (role === 'admin' || role === 'super_admin' || role === 'cashier') {
          setUserRole(role)
        }
      })
      .catch(() => {})
  }, [])
  const totals = calcularTotales(pos.ticket)
  const isEmpty = ticketVacio(pos.ticket)
  const itemCount = pos.ticket.items.length
  useUnsavedChangesGuard(!isEmpty, 'Si sales ahora, perderás la venta en curso en este ticket.')

  const drafts = useDraftTabs(pos.rate, 0, useSearchParams().get('draft'), maxOpenTickets)

  // El ticket vive en usePOS, las pestañas en useDraftTabs: sin esto el POS
  // arranca vacío aunque haya drafts restaurados (incluido el de una cotización
  // convertida). Corre una sola vez, cuando la restauración termina.
  const hydratedRef = useRef(false)
  useEffect(() => {
    if (drafts.loading || hydratedRef.current) return
    hydratedRef.current = true
    const active = drafts.tabs.find(t => t.id === drafts.activeId)
    if (active) pos.setTicketDirect(active.snapshot)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.loading, drafts.activeId])

  // Cashea del ticket activo: vive en su borrador (PATCH /api/sales/{id}/financing).
  const draftId = /^\d+$/.test(drafts.activeId) ? Number(drafts.activeId) : undefined
  const financing = useTicketFinancing({ ticket: pos.ticket, pendingSaleId: pos.pendingSaleId, draftId, setFinancing: pos.setFinancing })
  const hasFinancier = pos.paymentMethods.some(m => m.is_financing === true)
  // Contrato §2.4: aprobado => solo financiadoras (todo o nada); sin Cashea o rechazado => solo métodos normales.
  const casheaApproved = pos.ticket.financing?.status === 'approved'
  const cobroMethods = pos.paymentMethods.filter(m => (m.is_financing === true) === casheaApproved)
  const openCobro = () => {
    if (isEmpty) { toast('Agrega productos antes de cobrar', 'warning'); return }
    if (pos.ticket.financing?.status === 'requested') { toast('Cashea solicitado: falta la aprobación para cobrar', 'warning'); return }
    pos.setShowCobro(true)
  }

  useHardwareScanner({
    enabled: pos.cajaStatus === 'open',
    onScan:  async (code) => {
      try {
        const res = await fetch(`/api/products?search=${encodeURIComponent(code)}`)
        if (!res.ok) return
        const data = await res.json() as { products?: ProductForPOS[] }
        const product = data.products?.[0]
        if (!product) {
          toast(`Producto no encontrado: ${code}`, 'error')
          return
        }
        if (product.sale_mode === 'weight') {
          setWeightProduct(product)
        } else {
          pos.addProduct(product, 1)
        }
      } catch {
        // Never interrupt the cashier — scan errors are silent
      }
    },
  })

  if (pos.cajaStatus === 'loading' || modoCuentas === null) {
    return (
      <div className={styles.loadingScreen}>
        <div className={styles.spinner} />
      </div>
    )
  }

  if (pos.cajaStatus === 'closed') {
    return <CajaAperturaScreen onOpen={pos.openCaja} />
  }

  const handleProductClick = (product: ProductForPOS) => {
    if (product.sale_mode === 'weight') setWeightProduct(product)
    else pos.addProduct(product, 1)
  }

  const handleVenderCredito = () => {
    if (isEmpty) { toast('Agrega productos al ticket', 'warning'); return }
    pos.setShowCreditoModal(true)
  }

  const handleSwitchTab = (id: string) => {
    const newTicket = drafts.switchTo(id, pos.ticket)
    pos.setTicketDirect(newTicket)
  }

  const handleNewTab = async () => {
    const newTicket = await drafts.addTab(pos.ticket)
    if (!newTicket) { toast(`Máximo ${maxOpenTickets} tickets simultáneos`, 'warning'); return }
    pos.setTicketDirect(newTicket)
  }

  // Qué se perdería al cerrar/vaciar: "Ticket 2 · 3 productos · $45,00".
  const describeTicket = (label: string, ticket: typeof pos.ticket): string => {
    const n = ticket.items.length
    const usd = calcularTotales(ticket).total_usd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return `${label} · ${n} ${n === 1 ? 'producto' : 'productos'} · $${usd}`
  }

  // Con productos, cerrar la pestaña borra el borrador de la DB: se pide confirmar. Vacía: no se pierde nada.
  const handleCloseTab = async (id: string, antesDeBorrar?: AntesDeBorrar) => {
    const tab = drafts.tabs.find(t => t.id === id)
    if (!tab) return
    const ticket = id === drafts.activeId ? pos.ticket : tab.snapshot
    // Con platos marchados (antesDeBorrar), la confirmación ofrece registrar lo preparado como merma (por defecto sí).
    const merma = { activo: true }
    if (!ticketVacio(ticket)) {
      const ok = await confirm({
        title: '¿Cerrar este ticket?',
        message: <>Se borrará el ticket con todos sus productos y no se podrá recuperar.<br /><strong>{describeTicket(tab.label, ticket)}</strong>{antesDeBorrar && <OpcionMerma inicial onChange={v => { merma.activo = v }} />}</>,
        confirmLabel: 'Cerrar y borrar ticket',
      })
      if (!ok) return
    }
    if (antesDeBorrar) await antesDeBorrar({ merma: merma.activo })
    const result = drafts.closeTab(id, pos.ticket)
    if (!result) return
    if (result.switched) pos.setTicketDirect(result.newTicket)
  }

  // Modo Caja: "Anular cuenta" = cerrar la pestaña (borra el borrador, con confirmación si tiene platos). Si es la única, también
  // se borra y se abre un borrador NUEVO: reutilizar el mismo id arrastraba "Marchado N veces" y el número de comanda.
  // Con platos marchados, `antesDeBorrar` imprime el ANULADO para cocina (solo si se confirmó).
  const handleAnularCuenta = async (antesDeBorrar?: AntesDeBorrar): Promise<void> => {
    if (drafts.tabs.length > 1) await handleCloseTab(drafts.activeId, antesDeBorrar)
    else await handleClearTicket(antesDeBorrar, true)
  }

  const handleClearTicket = async (antesDeBorrar?: AntesDeBorrar, nuevoBorrador = false) => {
    if (isEmpty) return
    const label = drafts.tabs.find(t => t.id === drafts.activeId)?.label ?? 'Ticket'
    const merma = { activo: true }
    const ok = await confirm({
      title: '¿Vaciar el ticket?',
      message: <>Se quitarán todos los productos del ticket.<br /><strong>{describeTicket(label, pos.ticket)}</strong>{antesDeBorrar && <OpcionMerma inicial onChange={v => { merma.activo = v }} />}</>,
      confirmLabel: 'Vaciar ticket',
    })
    if (!ok) return
    if (antesDeBorrar) await antesDeBorrar({ merma: merma.activo })
    if (nuevoBorrador) pos.setTicketDirect(await drafts.descartarActiva())
    else pos.clearTicket()
  }

  /** Cobro de la cuenta activa (CobroModal y "Partes iguales" del Modo Caja): una venta, impresión y siguiente cuenta. */
  const confirmarCobro = async (payments: PaymentInput[], cedula?: string | null, dd?: DescuentoDivisaPedido, kredix?: KredixCobroInput): Promise<SaleResult> => {
    // Con Cashea vivo se guardan los ítems y se cobra la venta del borrador (PATCH /pay); si dejó de estar aprobado, lanza.
    const financingSaleId = await financing.prepareCobro()
    const activeTab = drafts.tabs.find(t => t.id === drafts.activeId)
    const result = await pos.procesarPago(payments, cedula, financingSaleId, dd, draftId, kredix)
    if (modoCuentas && activeTab?.named) recordarEtiquetaCobrada(result.id, activeTab.label)
    if (!modoCuentas && activeTab) setCobroPOS({ id: activeTab.id, etiqueta: activeTab.label, at: Date.now() })
    // Impresión térmica automática (QZ Tray, config por equipo). Sin await
    // y sin lanzar: una falla de impresión nunca debe demorar ni afectar
    // una venta ya cobrada, solo avisar. Apagada en este equipo = no hace nada.
    if (result.status === 'paid') {
      void printSaleThermal(result.id, { auto: true }).then(printed => {
        if (printed.state === 'error') {
          // Respaldo (ticket HTML ya existente) SOLO si nada llegó a la impresora: si QZ ya recibió
          // el trabajo, abrirlo imprimiría el ticket dos veces.
          if (printed.sent) {
            toast(`${printed.message} Revisa la impresora antes de reimprimir.`, 'warning')
          } else {
            toast(`${printed.message} Se abre el ticket para imprimirlo desde el navegador.`, 'warning')
            window.open(`/api/sales/${result.id}/ticket`, '_blank')
          }
        }
      })
    }
    await handlePaymentComplete()
    return result
  }

  /** Separar cuenta › Partes iguales: la misma venta del cobro de siempre, con un pago por parte. Termina en el MISMO panel de
   *  éxito que el cobro normal (un solo comprobante: es una sola venta), con la lista de partes en la línea del método. */
  const cobrarPartes = async (pagos: PaymentInput[]): Promise<boolean> => {
    if (isEmpty) { toast('Agrega productos antes de cobrar', 'warning'); return false }
    if (pos.ticket.financing?.status === 'requested') { toast('Cashea solicitado: falta la aprobación para cobrar', 'warning'); return false }
    // El cobro vacía la cuenta: las líneas y la tasa del panel se toman antes.
    const items = pos.ticket.items.map(i => ({ name: i.product_name, variant_label: i.variant_label, qty: i.quantity, price_usd: i.price_per_unit_usd }))
    const rate = pos.rate
    const nombre = (id: number): string => pos.paymentMethods.find(m => m.id === id)?.name ?? 'Pago'
    const metodos = `${pagos.length} partes: ${pagos.map(p => nombre(p.payment_method_id)).join(' · ')}`
    try {
      const r = await confirmarCobro(pagos, pos.ticket.client_cedula ?? null)
      setExitoPartes({
        id: r.id, ticket_number: r.ticket_number, status: r.status, total_usd: r.total_usd, total_bs: r.total_bs,
        due_date: null, payment_method: metodos, rate, items, price_mode: r.price_mode,
      })
      return true
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Error al procesar el pago', 'error')
      return false
    }
  }

  const handlePaymentComplete = async () => {
    // Modo Caja: tras cobrar se abre una cuenta vacía, nunca la de otra mesa.
    const nextTicket = await drafts.paymentComplete(modoCuentas ? { preferEmpty: true } : undefined)
    if (modoCuentas) setCobrosVersion(v => v + 1)
    pos.setTicketDirect(nextTicket)
    setCartOpen(false)
  }

  // "Imprimir cuenta" -- corte de consumo del ticket abierto, NO cobra ni
  // cierra (mismo mecanismo que Pedidos/OrderDetalleModal, ver CorteConsumoPDF).
  const handleImprimirCuenta = () => {
    if (isEmpty) return
    const activeLabel = drafts.tabs.find(t => t.id === drafts.activeId)?.label ?? 'Ticket'
    generarCorteConsumoPDF({
      docLabel:     activeLabel,
      clientName:   pos.ticket.client_name || null,
      items:        pos.ticket.items.map(i => ({
        product_name:  i.product_name,
        variant_label: i.variant_label,
        quantity:      i.quantity,
        subtotal_usd:  i.subtotal_usd - i.discount_usd,
      })),
      totalUsd:     totals.total_usd,
      totalBs:      totals.total_bs,
      businessName: businessName || 'ActivoPOS',
      divisaTexto:  lineaPagandoEnDivisa(totals.total_usd, ddConfig?.pct)?.texto ?? null,
    })
  }

  // En móvil las pestañas de tickets viven dentro de la hoja del ticket, no arriba de los productos.
  const draftTabs = (
    <DraftTabs
      tabs={drafts.tabs}
      activeId={drafts.activeId}
      loading={drafts.loading}
      onSwitch={handleSwitchTab}
      onNew={handleNewTab}
      onClose={(id) => { void handleCloseTab(id) }}
      onRename={drafts.renameTab}
    />
  )
  const cobroBlocked = pos.ticket.financing?.status === 'requested'
  // La pestaña activa se mide con el ticket vivo (pos.ticket); su snapshot puede ir atrasado.
  const openTickets = drafts.tabs.filter(t => (t.id === drafts.activeId ? !isEmpty : !ticketVacio(t.snapshot))).length
  const showBar = isMobile && openTickets > 0

  const modals = (
    <>
      {weightProduct && (
        <QtyInput
          product={weightProduct}
          rate={pos.rate}
          mode={pos.ticket.price_mode}
          onConfirm={(qty) => { pos.addProduct(weightProduct, qty); setWeightProduct(null) }}
          onClose={() => setWeightProduct(null)}
        />
      )}

      {exitoPartes && <SuccessTicketPanel sale={exitoPartes} businessName={businessName} onClose={() => setExitoPartes(null)} />}

      <CobroModal
        open={pos.showCobro}
        onClose={() => pos.setShowCobro(false)}
        totals={totals}
        paymentMethods={cobroMethods}
        // Descuento en divisa: solo al crear la venta en el cobro (no sobre una venta ya guardada por PIN ni con Cashea).
        descuentoDivisa={ddConfig && !pos.pendingSaleId && !pos.ticket.financing ? { ...ddConfig, esCajero: userRole === 'cashier' } : null}
        onConfirm={confirmarCobro}
        rate={pos.rate}
        clientId={pos.ticket.client_id}
        clientCedula={pos.ticket.client_cedula}
        items={pos.ticket.items.map(i => ({
          name:      i.product_name,
          variant_label: i.variant_label,
          qty:       i.quantity,
          price_usd: i.price_per_unit_usd,
        }))}
        businessName={businessName}
        // Puente Kredix: el panel se encarga solo (sin el módulo, su contexto da 404 y no aparece).
        kredix={{
          items: pos.ticket.items.map(i => ({ product_id: i.product_id, name: i.product_name, qty: i.quantity })),
          // Kredix es el maestro de la identidad: el ticket queda a nombre del cliente vinculado (nombre/cédula/teléfono de Kredix).
          onCliente: c => pos.setClient({ id: c.id, name: c.name, phone: c.phone, cedula: c.cedula }),
        }}
      />
      <ClienteModal
        open={pos.showCliente}
        onClose={() => pos.setShowCliente(false)}
        onSelect={(c) => { pos.setClient(c); pos.setShowCliente(false) }}
        selectedId={pos.ticket.client_id}
      />
      <CotizacionModal
        open={pos.showCotizacion}
        onClose={() => pos.setShowCotizacion(false)}
        ticket={pos.ticket}
        totals={totals}
        onConfirm={pos.generarCotizacion}
      />
      <PinDescuentoModal
        open={pos.showPinDescuento}
        onClose={() => pos.setShowPinDescuento(false)}
        currentPct={pos.ticket.discount_global_pct}
        totalUsd={totals.subtotal_usd}
        onApply={pos.applyDiscountWithPin}
      />
      <CargoModal
        open={pos.showCargo}
        onClose={() => pos.setShowCargo(false)}
        currentPct={pos.ticket.cargo_global_pct}
        totalUsd={totals.subtotal_usd}
        onApply={pos.applyCargo}
      />

      <CreditoModal
        open={pos.showCreditoModal}
        onClose={() => pos.setShowCreditoModal(false)}
        totalUsd={totals.total_usd}
        onConfirm={async (terms) => {
          pos.setShowCreditoModal(false)
          const activeTab = drafts.tabs.find(t => t.id === drafts.activeId)
          try {
            const result = await pos.venderACredito(terms)
            if (!modoCuentas && activeTab) setCobroPOS({ id: activeTab.id, etiqueta: activeTab.label, at: Date.now() })
            await handlePaymentComplete()
            toast(`Crédito #${result.ticket_number} registrado`, 'success')
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Error al registrar venta', 'error')
          }
        }}
      />

      <ScannerModal
        open={scannerOpen}
        ticket={pos.ticket}
        totals={totals}
        onAddProduct={(product) => pos.addProduct(product, 1)}
        onUpdateQty={pos.updateQty}
        onClose={() => setScannerOpen(false)}
        onProcesarPago={() => {
          setScannerOpen(false)
          openCobro()
        }}
      />

      <VariantSelector
        open={pos.showVariantSelector}
        onClose={pos.cancelVariantSelector}
        product={pos.pendingVariantProduct
          ? {
              id: pos.pendingVariantProduct.id,
              name: pos.pendingVariantProduct.name,
              sale_mode: pos.pendingVariantProduct.sale_mode,
              price_per_unit_usd: pos.pendingVariantProduct.price_per_unit_usd,
              price_per_kg_usd: pos.pendingVariantProduct.price_per_kg_usd,
              wholesale_price_usd: pos.pendingVariantProduct.wholesale_price_usd,
              wholesale_price_per_kg_usd: pos.pendingVariantProduct.wholesale_price_per_kg_usd,
            }
          : null}
        mode={pos.ticket.price_mode}
        rate={pos.ticket.rate}
        onSelect={(variant) => {
          if (pos.pendingVariantProduct) {
            pos.addProductWithVariant(pos.pendingVariantProduct, variant)
          }
        }}
      />
    </>
  )

  // Recordatorio de modos: SOLO al administrador (el cajero y el mesero nunca lo ven), y solo si falta encender alguno.
  const avisoModos = userId !== null && (userRole === 'admin' || userRole === 'super_admin')
    ? <AvisoModos userId={userId} modoCaja={modoCuentas === true} modoMesero={modoCuentas === true && modoMesero} />
    : null

  if (modoCuentas) {
    return (
      <ModoCaja
        ticket={pos.ticket}
        totals={totals}
        rate={pos.rate}
        mode={pos.ticket.price_mode}
        drafts={drafts}
        setTicket={pos.setTicketDirect}
        negocio={businessName}
        usuario={userName}
        maxTickets={maxOpenTickets}
        cobroBloqueado={cobroBlocked}
        cobrosVersion={cobrosVersion}
        onProducto={handleProductClick}
        onExtra={pos.addProductWithVariant}
        onCantidad={pos.updateQty}
        onQuitar={pos.removeItem}
        onCobrar={openCobro}
        onAnular={handleAnularCuenta}
        onCuentaPdf={handleImprimirCuenta}
        puedeFijar={userRole !== 'cashier'}
        metodosPartes={casheaApproved ? [] : cobroMethods.filter(m => !m.is_financing && m.type !== 'credit')}
        onCobrarPartes={cobrarPartes}
        acciones={[
          { texto: pos.ticket.client_name ? `Cliente: ${pos.ticket.client_name}` : 'Asignar cliente', onClick: () => pos.setShowCliente(true) },
          { texto: 'Descuento (PIN)', onClick: () => pos.setShowPinDescuento(true), deshabilitada: isEmpty },
          { texto: 'Cargo de servicio', onClick: () => pos.setShowCargo(true), deshabilitada: isEmpty },
          { texto: 'Vender a crédito', onClick: handleVenderCredito, deshabilitada: isEmpty },
        ]}
      >
        {modals}
        {avisoModos}
      </ModoCaja>
    )
  }

  return (
    <div className={styles.posContainer}>
      <div className={`${styles.leftArea}${showBar ? ` ${styles.leftAreaWithBar}` : ''}`}>
        {!isMobile && draftTabs}
        <LeftPanel
          mobile={isMobile}
          search={pos.search}
          onSearchChange={pos.setSearch}
          isSearching={pos.isSearching}
          results={pos.searchResults}
          rate={pos.rate}
          mode={pos.ticket.price_mode}
          onProductClick={handleProductClick}
          onScannerOpen={() => setScannerOpen(true)}
          puedeFijar={userRole !== 'cashier'}
        />
        {!drafts.loading && (
          <AsistenteSeguro>
            <AsistentePOS
              tabs={drafts.tabs}
              activeId={drafts.activeId}
              ticket={pos.ticket}
              rate={pos.rate}
              mode={pos.ticket.price_mode}
              cobro={cobroPOS}
              onAgregar={handleProductClick}
            />
          </AsistenteSeguro>
        )}
      </div>

      {/* Mobile: barra inferior con el resumen del ticket (oculta solo si TODAS las pestañas están vacías) */}
      {showBar && (
        <MobileCartBar
          itemCount={itemCount}
          totalUsd={totals.total_usd}
          totalBs={totals.total_bs}
          cobroBlocked={cobroBlocked}
          openTickets={openTickets}
          onOpen={() => setCartOpen(true)}
          onCobrar={openCobro}
        />
      )}

      {/* Cart slot — hoja a pantalla completa en móvil, panel de la grilla en escritorio */}
      <div className={`${styles.cartSlot}${cartOpen ? ` ${styles.cartSlotOpen}` : ''}`}>
        <TicketPanel
          ticket={pos.ticket}
          totals={totals}
          isEmpty={isEmpty}
          onUpdateQty={pos.updateQty}
          onRemove={pos.removeItem}
          onClear={() => { void handleClearTicket() }}
          onSelectClient={() => pos.setShowCliente(true)}
          onProcesarPago={openCobro}
          onVenderCredito={handleVenderCredito}
          onCotizar={() => {
            if (isEmpty) { toast('Agrega productos primero', 'warning'); return }
            pos.setShowCotizacion(true)
          }}
          onDescuento={() => pos.setShowPinDescuento(true)}
          onCargo={() => pos.setShowCargo(true)}
          onImprimirCuenta={handleImprimirCuenta}
          userRole={userRole}
          onPriceOverride={pos.overrideItemPrice}
          allowCashierPriceOverride={pos.allowCashierPriceOverride}
          pendingSaleActive={pos.pendingSaleId !== null}
          onPriceMode={(mode) => { void pos.setPriceMode(mode, /^\d+$/.test(drafts.activeId) ? Number(drafts.activeId) : undefined) }}
          divisaActive={divisaActive}
          priceModeBusy={pos.priceModeBusy}
          priceModeError={pos.priceModeError}
          cashea={{ canRequest: hasFinancier, onAction: financing.act, busy: financing.busy, error: financing.error, blocked: financing.blocked }}
          mobile={isMobile}
          onCloseSheet={() => setCartOpen(false)}
          tabsSlot={draftTabs}
        />
      </div>

      {modals}
      {avisoModos}
      {!isMobile && <HelpButton module="pos" />}
    </div>
  )
}
