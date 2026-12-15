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
}

/** Qué muestra el panel derecho: la cuenta activa (un borrador) o un pedido web por cobrar. */
export type Seleccion = { tipo: 'cuenta'; id: string } | { tipo: 'pedido'; id: number }
