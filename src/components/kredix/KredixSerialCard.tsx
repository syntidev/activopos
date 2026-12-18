'use client'

import { useEffect, useState } from 'react'
import { FilaSwitch, useToast } from '@/components/ui'

/**
 * Editor de producto: «Se registra en Kredix con su serial». Guarda al instante (PATCH propio, fuera del formulario principal,
 * igual que Colecciones). Sin el puente Kredix (404) no se muestra.
 */
export function KredixSerialCard({ productId, className }: { productId: number; className?: string }) {
  const { toast } = useToast()
  const [valor, setValor] = useState<boolean | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    fetch(`/api/integraciones/kredix/productos/${productId}`).then(r => r.ok ? r.json() as Promise<{ lleva_serial: boolean }> : null)
      .then(j => setValor(j ? j.lleva_serial : null)).catch(() => setValor(null))
  }, [productId])

  if (valor === null) return null

  const cambiar = async (v: boolean): Promise<void> => {
    setGuardando(true)
    try {
      const r = await fetch(`/api/integraciones/kredix/productos/${productId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lleva_serial: v }) })
      if (!r.ok) throw new Error()
      setValor(v)
      toast(v ? 'Se registrará en Kredix con su serial' : 'Ya no pide serial', 'success')
    } catch { toast('No se pudo guardar', 'error') } finally { setGuardando(false) }
  }

  return (
    <div className={className} data-testid="kredix-serial-card">
      <FilaSwitch
        etiqueta="Lleva serial (Kredix)"
        ayuda="Se registra en Kredix con su serial: el cobro pide el cliente y el serial, aunque sea de contado."
        activo={valor}
        disabled={guardando}
        onChange={v => void cambiar(v)}
      />
    </div>
  )
}
