'use client'

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { descartarPedidoRecibido, guardarPedidoRecibido, leerPedidosRecibidos } from '@/lib/catalog/v2'
import type { NegocioV2, PedidoRecibidoV2, TasaV2 } from '@/types/catalogo-v2'
import { useCart } from '../CartContext'
import { Encabezado } from './Encabezado'
import { BarraPedido } from './BarraPedido'
import { PedidoUnaPantalla } from './PedidoUnaPantalla'
import { PedidoRecibido } from './PedidoRecibido'
import { InfoNegocio } from './InfoNegocio'
import { Pie, type EnlacePie } from './Pie'
import { desplazamiento, useEscritorio, useResumenPedido } from './hooks'
import styles from './catalogoV2.module.css'

interface Props {
  negocio:       NegocioV2
  tasa:          TasaV2
  pie:           EnlacePie[]
  razonSocial:   string | null
  /** Productos por peso conocidos en esta pantalla (líneas antiguas del carrito sin by_weight). */
  porPeso:       ReadonlySet<number>
  /** Búsqueda de escritorio dentro del encabezado. */
  barraBusqueda: ReactNode
  /** Lupa del teléfono (y "Búsqueda" del pie). */
  onBuscar:      () => void
  /** Entre el encabezado y el cuerpo: banda, franja, pestañas o chips. */
  cabecera?:     ReactNode
  /** La pantalla trae su propia barra fija (ficha: precio + cantidad + Agregar): sin barra del pedido (queda el del encabezado). */
  barraPropia?:  boolean
  /** Capas propias de la pantalla (búsqueda a pantalla completa). */
  capas?:        ReactNode
  children:      ReactNode
}

interface MarcoCtx { abrirPedido: () => void; escritorio: boolean }
const Ctx = createContext<MarcoCtx>({ abrirPedido: () => {}, escritorio: false })
/** Abre el "Pedido en 1 pantalla" desde cualquier pieza de la pantalla (p. ej. la barra de la ficha). */
export const useMarcoV2 = (): MarcoCtx => useContext(Ctx)

/**
 * Marco común del catálogo 360 — portada, listado y ficha: encabezado de una fila, tarjeta "Pedido N.º … recibido",
 * cuerpo + panel lateral del pedido (computador), barra inferior (teléfono), información del negocio y pie.
 * Un solo marco = las tres pantallas comparten carrito, pedido y aspecto (nada del CartDrawer anterior).
 */
export function MarcoV2({ negocio, tasa, pie, razonSocial, porPeso, barraBusqueda, onBuscar, cabecera, barraPropia = false, capas, children }: Props) {
  const { subtotalUsd } = useCart()
  const escritorio = useEscritorio()
  const { unidades, kg, lineasKg } = useResumenPedido(porPeso)

  const [info, setInfo]                   = useState(false)
  const [pedidoAbierto, setPedidoAbierto] = useState(false)
  const [recibido, setRecibido]           = useState<PedidoRecibidoV2 | null>(null)
  const [pendientes, setPendientes]       = useState(0)

  // El pedido recibido sobrevive a volver de WhatsApp, a recargar y a navegar entre pantallas (localStorage del negocio, 24 h).
  useEffect(() => {
    const lista = leerPedidosRecibidos(negocio.slug)
    setRecibido(lista[0] ?? null)
    setPendientes(lista.length)
  }, [negocio.slug])

  const onEnviado = useCallback((p: PedidoRecibidoV2): void => {
    guardarPedidoRecibido(negocio.slug, p)
    setRecibido(p)
    setPendientes(leerPedidosRecibidos(negocio.slug).length)
    setPedidoAbierto(false)
    window.scrollTo({ top: 0, behavior: desplazamiento() })
  }, [negocio.slug])
  const cerrarPedido = useCallback(() => setPedidoAbierto(false), [])
  const lateral = useRef<HTMLElement>(null)
  // Teléfono: el pedido se abre a pantalla completa. Computador: vive en el panel lateral; se lleva a la vista y recibe el foco.
  const abrirPedido = useCallback((): void => {
    if (!escritorio) { setPedidoAbierto(true); return }
    const panel = lateral.current
    if (!panel) return
    const r = panel.getBoundingClientRect()
    if (r.top < 0 || r.bottom > window.innerHeight) panel.scrollIntoView({ behavior: desplazamiento(), block: 'nearest' })
    panel.querySelector<HTMLElement>('[data-testid="pedido"]')?.focus({ preventScroll: true })
  }, [escritorio])
  const cerrarInfo = useCallback(() => setInfo(false), [])

  return (
    <Ctx.Provider value={{ abrirPedido, escritorio }}>
      <div className={styles.pagina}>
        <Encabezado
          negocio={negocio}
          onBuscar={onBuscar}
          onInfo={() => setInfo(true)}
          barra={barraBusqueda}
          pedido={{ unidades, kg, lineasKg, totalUsd: subtotalUsd, tasa: tasa.valor, onAbrir: abrirPedido }}
        />

        {cabecera}

        <div className={styles.cuerpo}>
          <main className={styles.principal}>
            {recibido && (
              <PedidoRecibido
                pedido={recibido}
                onCerrar={() => {
                  descartarPedidoRecibido(negocio.slug, recibido.numero)
                  setRecibido(null); setPendientes(leerPedidosRecibidos(negocio.slug).length)
                }}
              />
            )}
            {children}
          </main>

          <aside ref={lateral} className={styles.lateral} aria-label="Pedido">
            <PedidoUnaPantalla
              negocio={negocio}
              tasa={tasa}
              porPeso={porPeso}
              abierto={pedidoAbierto}
              escritorio={escritorio}
              onCerrar={cerrarPedido}
              onEnviado={onEnviado}
              pendientes={pendientes}
            />
          </aside>
        </div>

        <Pie slug={negocio.slug} nombre={negocio.nombre} razonSocial={razonSocial} enlaces={pie} telefono={negocio.telefono}
          onBuscar={() => (escritorio ? window.scrollTo({ top: 0, behavior: desplazamiento() }) : onBuscar())} onInfo={() => setInfo(true)} />

        {!escritorio && !pedidoAbierto && !barraPropia && (
          <BarraPedido unidades={unidades} kg={kg} totalUsd={subtotalUsd} tasa={tasa.valor} onVer={abrirPedido} />
        )}

        {capas}
        {info && <InfoNegocio negocio={negocio} onCerrar={cerrarInfo} />}
      </div>
    </Ctx.Provider>
  )
}
