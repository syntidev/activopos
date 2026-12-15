'use client'

import { fmtBs, fmtUsd } from '@/lib/catalog/v2'
import type { NegocioV2, TasaV2 } from '@/types/catalogo-v2'
import styles from './catalogoV2.module.css'

/** Franja con la tasa BCV del día y, si está configurado, el delivery (solo datos reales del negocio). */
export function Franja({ negocio, tasa }: { negocio: NegocioV2; tasa: TasaV2 }) {
  return (
    <p className={styles.franja} data-testid="franja-tasa">
      <span>Tasa BCV <b>{tasa.valor.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> · {tasa.fecha}</span>
      {negocio.entrega && (
        <span>
          Delivery{negocio.entrega.tarifaUsd !== null ? ` ${fmtUsd(negocio.entrega.tarifaUsd)} · ${fmtBs(negocio.entrega.tarifaUsd, tasa.valor)}` : negocio.entrega.zonas > 0 ? ' por zona' : ''}
        </span>
      )}
    </p>
  )
}
