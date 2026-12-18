import type { EdadCuenta } from '@/lib/pos-modo-cuentas'

/** Fila de "Abiertas": un borrador del POS con etiqueta o con platos. */
export interface CuentaFila {
  id:        string
  etiqueta:  string
  platos:    number
  total_usd: number
  total_bs:  number
  usuario:   string
  minutos:   number
  edad:      EdadCuenta
  /** Modo mesero: la abrió un mesero desde la tableta (ícono discreto en la fila). */
  tableta?:   boolean
  /** Modo mesero: el mesero pidió la cuenta (badge y sube arriba de la lista). */
  pideCuenta?: boolean
  /** Modo mesero: pidió la cuenta en N partes iguales. */
  pidePartes?: number | null
}

/** Qué muestra el panel derecho: la cuenta activa (un borrador) o un pedido web por cobrar. */
export type Seleccion = { tipo: 'cuenta'; id: string } | { tipo: 'pedido'; id: number }
