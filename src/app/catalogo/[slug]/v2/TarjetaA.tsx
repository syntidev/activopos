'use client'

import { FilaProducto, type FilaProductoProps } from './FilaProducto'

/**
 * Tarjeta A (Vitrina clara): foto en marco cuadrado (cover; contain solo si es un recorte transparente), nombre a 2 líneas, $ y Bs a dos líneas con el
 * mismo peso y "+" de 44 px. Es la misma pieza que la fila (mismo marcado y control): así teléfono y computador nunca divergen.
 */
export function TarjetaA(props: Omit<FilaProductoProps, 'forma'>) {
  return <FilaProducto {...props} forma="tarjeta" />
}
