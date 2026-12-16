'use client'

import { useState } from 'react'
import { FilaSwitch } from '@/components/ui'

export const ETIQUETA_MERMA = '¿Se preparó? Registrar como merma'

/**
 * Opción de la confirmación al anular lo que cocina ya recibió (Modo Caja y Mesas). Encendida: lo marchado/enviado sale
 * del inventario como merma (lib/merma). No es venta: no toca ingresos. Estado propio para poder vivir dentro de
 * `confirm({ message })`, que no re-renderiza con el estado del llamador.
 */
export function OpcionMerma({ inicial, onChange }: { inicial: boolean; onChange: (activo: boolean) => void }) {
  const [activo, setActivo] = useState(inicial)
  return (
    <FilaSwitch
      etiqueta={ETIQUETA_MERMA}
      ayuda="Lo que ya se preparó sale del inventario como merma. No es una venta."
      activo={activo}
      onChange={v => { setActivo(v); onChange(v) }}
    />
  )
}
