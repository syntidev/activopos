'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Info, Search, ShoppingBag } from 'lucide-react'
import { NAV } from '@/lib/catalog/nav'
import { fmtBs, fmtKg, fmtUsd } from '@/lib/catalog/v2'
import { useEnlaceV2 } from './enlaces'
import type { NegocioV2 } from '@/types/catalogo-v2'
import styles from './catalogoV2.module.css'

interface Props {
  negocio:  NegocioV2
  onBuscar: () => void
  onInfo:   () => void
  /** Barra de búsqueda de escritorio (≥ 1024 px); en teléfono la lupa abre la búsqueda a pantalla completa. */
  barra:    ReactNode
  /** Acceso fijo al pedido en TODOS los anchos: lo que lleva (unidades · kg) y el total en $ y Bs. Abre o lleva al pedido. */
  pedido:   PedidoEncabezado
}

export interface PedidoEncabezado {
  unidades: number
  kg:       number
  /** Productos por peso distintos: cuentan como un artículo cada uno en el contador. */
  lineasKg: number
  totalUsd: number
  tasa:     number
  onAbrir:  () => void
}

const INICIO = NAV.find(l => l.id === 'inicio')!.ruta

const iniciales = (n: string): string => n.split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('')

/**
 * Encabezado de una fila: logo (o iniciales sobre el color de marca), nombre (una línea, con elipsis), estado REAL, búsqueda,
 * información y la bolsa del pedido con su contador. Los montos van en la bolsa solo desde 1024 px.
 */
export function Encabezado({ negocio, onBuscar, onInfo, barra, pedido }: Props) {
  const href = useEnlaceV2()
  const lleva = [pedido.unidades > 0 ? String(pedido.unidades) : null, pedido.kg > 0 ? fmtKg(pedido.kg) : null].filter(Boolean).join(' · ')
  const hay = lleva.length > 0
  const usd = fmtUsd(pedido.totalUsd)
  const bs = fmtBs(pedido.totalUsd, pedido.tasa)
  return (
    <header className={styles.encabezado}>
      <Link href={href(INICIO)} className={styles.marca} aria-label={`Inicio de ${negocio.nombre}`}>
        {negocio.logo ? (
          <img src={negocio.logo} alt="" className={styles.logo} width={36} height={36} />
        ) : (
          <span className={styles.iniciales} aria-hidden="true">{iniciales(negocio.nombre)}</span>
        )}
        <span className={styles.marcaTexto}>
          <span className={styles.nombreNegocio}>{negocio.nombre}</span>
          {negocio.estado && (
            <span className={`${styles.estado} ${negocio.estado.abierto ? styles.estadoAbierto : styles.estadoCerrado}`} data-testid="estado-negocio">
              <span className={styles.estadoPunto} aria-hidden="true" />
              {negocio.estado.texto}
            </span>
          )}
        </span>
      </Link>
      {barra}
      <button type="button" className={`${styles.icono} ${styles.soloTelefono}`} onClick={onBuscar} aria-label="Buscar productos">
        <Search size={22} aria-hidden="true" />
      </button>
      <button type="button" className={styles.icono} onClick={onInfo} aria-label="Información del negocio">
        <Info size={22} aria-hidden="true" />
      </button>
      <button type="button" className={`${styles.pedidoBtn} ${hay ? styles.pedidoLleno : ''}`} onClick={pedido.onAbrir}
        aria-label={hay ? `Ver pedido: ${lleva} · ${usd} · ${bs}` : 'Ver pedido (vacío)'} data-testid="encabezado-pedido">
        <ShoppingBag size={22} aria-hidden="true" className={styles.pedidoIcono} data-testid="encabezado-pedido-icono" />
        {/* Contador en línea junto a la bolsa (nunca encima): no tapa el ícono y no se sale del botón. */}
        {hay && <span className={styles.pedidoCant} aria-hidden="true" data-testid="encabezado-pedido-cant">{pedido.unidades + pedido.lineasKg}</span>}
        {hay && <span className="sr-only">{lleva}</span>}
        {/* Montos solo en computador: en teléfono el acceso con montos es la barra inferior (uno solo). */}
        {hay && (
          <span className={styles.pedidoMontos} data-testid="encabezado-pedido-montos">
            <b>{usd}</b>
            <span>{bs}</span>
          </span>
        )}
      </button>
    </header>
  )
}
