'use client'

import { useEffect, useState } from 'react'
import { FilaSwitch } from '@/components/ui'

/**
 * «Lleva serial (garantía)» del formulario de producto (nuevo y editar). Es parte del formulario: viaja en el mismo
 * POST/PATCH de /api/products (campo `lleva_serial`). Sin el puente Kredix el valor es null y no se pinta.
 * Es el DEFAULT de la casilla por línea del cobro: el cajero puede destildarla (Garmin usado) o tildarla en otro producto.
 */
export function KredixSerialCard({ valor, onChange, className }: { valor: boolean | null; onChange: (v: boolean) => void; className?: string }) {
  if (valor === null) return null
  return (
    <div className={className} data-testid="kredix-serial-card">
      <FilaSwitch
        etiqueta="Lleva serial (garantía)"
        ayuda="Kredix: en el cobro la casilla nace tildada (se puede destildar, p. ej. un usado) y pide el cliente y un serial por unidad."
        activo={valor}
        onChange={onChange}
      />
    </div>
  )
}

/**
 * Estado del interruptor para el formulario. `productId` (editar): lee el valor guardado; sin él (nuevo): false.
 * null = el negocio no tiene el puente (404): el formulario no manda el campo.
 */
export function useLlevaSerial(productId?: number): [boolean | null, (v: boolean) => void] {
  const [valor, setValor] = useState<boolean | null>(null)
  useEffect(() => {
    let vivo = true
    const url = productId ? `/api/integraciones/kredix/productos/${productId}` : '/api/integraciones/kredix/estado'
    fetch(url).then(r => r.ok ? r.json() as Promise<{ lleva_serial?: boolean }> : null)
      .then(j => { if (vivo) setValor(j ? j.lleva_serial === true : null) }).catch(() => { if (vivo) setValor(null) })
    return () => { vivo = false }
  }, [productId])
  return [valor, setValor]
}
