'use client'

import { ShoppingBag } from 'lucide-react'
import { fmtBs, fmtKg, fmtUsd } from '@/lib/catalog/v2'
import styles from './catalogoV2.module.css'

interface Props {
  unidades: number
  kg:       number
  totalUsd: number
  tasa:     number
  onVer:    () => void
}

/** "N artículos · X kg" + "$ · Bs" (siempre ambos: es un total) — fija abajo en teléfono; aparece con ≥ 1 artículo. */
export function resumenArticulos(unidades: number, kg: number): string {
  return [
    unidades > 0 ? `${unidades} ${unidades === 1 ? 'artículo' : 'artículos'}` : null,
    kg > 0 ? fmtKg(kg) : null,
  ].filter(Boolean).join(' · ')
}

export function BarraPedido({ unidades, kg, totalUsd, tasa, onVer }: Props) {
  if (unidades <= 0 && kg <= 0) return null
  return (
    <div className={styles.barra} data-testid="barra-pedido">
      <div className={styles.barraTexto}>
        <span className={styles.barraCant}>{resumenArticulos(unidades, kg)}</span>
        <span className={styles.barraTotal}>
          <b>{fmtUsd(totalUsd)}</b>
          <span className={styles.barraBs}>{fmtBs(totalUsd, tasa)}</span>
        </span>
      </div>
      <button type="button" className={styles.barraBtn} onClick={onVer}>
        <ShoppingBag size={18} aria-hidden="true" />
        Ver pedido
      </button>
    </div>
  )
}
