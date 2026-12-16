'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Info, Search, ShoppingBag } from 'lucide-react'
import { NAV } from '@/lib/catalog/nav'
import { fmtKg } from '@/lib/catalog/v2'
import { useEnlaceV2 } from './enlaces'
import type { NegocioV2 } from '@/types/catalogo-v2'
import styles from './catalogoV2.module.css'

interface Props {
  negocio:  NegocioV2
  onBuscar: () => void
  onInfo:   () => void
  /** Barra de búsqueda de escritorio (≥ 1024 px); en teléfono la lupa abre la búsqueda a pantalla completa. */
  barra:    ReactNode
  /** Ficha en teléfono: su barra inferior es la del producto, así que el pedido se abre desde aquí (con lo que lleva). */
  pedido?:  { unidades: number; kg: number; onAbrir: () => void } | null
}

const INICIO = NAV.find(l => l.id === 'inicio')!.ruta

const iniciales = (n: string): string => n.split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('')

/** Encabezado de una fila: logo (o iniciales sobre el color de marca), nombre, estado REAL y búsqueda. */
export function Encabezado({ negocio, onBuscar, onInfo, barra, pedido = null }: Props) {
  const href = useEnlaceV2()
  const lleva = pedido ? [pedido.unidades > 0 ? String(pedido.unidades) : null, pedido.kg > 0 ? fmtKg(pedido.kg) : null].filter(Boolean).join(' · ') : ''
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
      {pedido && (
        <button type="button" className={`${styles.pedidoBtn} ${styles.soloTelefono}`} onClick={pedido.onAbrir}
          aria-label={`Ver pedido (${lleva})`} data-testid="encabezado-pedido">
          <ShoppingBag size={18} aria-hidden="true" />
          <span className={styles.pedidoCant}>{lleva}</span>
        </button>
      )}
      <button type="button" className={styles.icono} onClick={onInfo} aria-label="Información del negocio">
        <Info size={22} aria-hidden="true" />
      </button>
    </header>
  )
}
