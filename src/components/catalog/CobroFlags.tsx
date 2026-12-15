'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { PAY_DEFAULT, type CartPayOptions } from '@/lib/cart-pay'

interface CobroFlags {
  /** Configuración › Cobro y precios: false = ningún logo, chip, línea ni opción Cashea. Por defecto, encendido. */
  casheaActive: boolean
  /** Formas de pago del carrito ya filtradas por lo que decidió el negocio (Divisa, Bs real o Bs genérico). */
  pay: CartPayOptions
  /** catalog_price_display = 'usd_total_bs': cada producto solo en $; el Bs va en el total (carrito, checkout, WhatsApp). Por defecto, apagado. */
  bsSoloTotal?: boolean
}

const CobroFlagsContext = createContext<CobroFlags>({ casheaActive: true, pay: PAY_DEFAULT, bsSoloTotal: false })

/** Lo monta el layout del catálogo (servidor) con lo que decidió el negocio. */
export function CobroFlagsProvider({ casheaActive, pay, bsSoloTotal = false, children }: CobroFlags & { children: ReactNode }) {
  return <CobroFlagsContext.Provider value={{ casheaActive, pay, bsSoloTotal }}>{children}</CobroFlagsContext.Provider>
}

export const useCobroFlags = (): CobroFlags & { bsSoloTotal: boolean } => ({ bsSoloTotal: false, ...useContext(CobroFlagsContext) })
