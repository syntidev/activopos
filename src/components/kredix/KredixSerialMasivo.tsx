'use client'

import { useEffect, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { Button, Campo, Seccion, useToast } from '@/components/ui'
import styles from './Kredix.module.css'

interface Marca { id: number; name: string; total: number; con_serial: number }

/**
 * Productos › acción masiva del puente Kredix: filtrar por marca → «Marcar que llevan serial» (o quitarlo). Para marcar todo Garmin
 * desde el panel. Sin el puente Kredix (404) no se muestra.
 */
export function KredixSerialMasivo() {
  const { toast } = useToast()
  const [marcas, setMarcas] = useState<Marca[] | null>(null)
  const [marcaId, setMarcaId] = useState('')
  const [guardando, setGuardando] = useState(false)

  const cargar = (): void => {
    fetch('/api/integraciones/kredix/productos-serial').then(r => r.ok ? r.json() as Promise<{ marcas: Marca[] }> : null)
      .then(j => setMarcas(j ? j.marcas : null)).catch(() => setMarcas(null))
  }
  useEffect(cargar, [])

  if (!marcas) return null
  const marca = marcas.find(m => String(m.id) === marcaId) ?? null

  const aplicar = async (lleva: boolean): Promise<void> => {
    if (!marca) return
    setGuardando(true)
    try {
      const r = await fetch('/api/integraciones/kredix/productos-serial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand_id: marca.id, lleva_serial: lleva }) })
      const j = await r.json() as { actualizados?: number; error?: string }
      if (!r.ok) throw new Error(j.error ?? 'No se pudo guardar')
      toast(`${j.actualizados ?? 0} producto(s) de ${marca.name} ${lleva ? 'llevan serial' : 'ya no llevan serial'}`, 'success')
      cargar()
    } catch (e) { toast(e instanceof Error ? e.message : 'No se pudo guardar', 'error') } finally { setGuardando(false) }
  }

  return (
    <Seccion titulo="Productos con serial (Kredix)" icono={<ScanLine size={18} aria-hidden="true" />}
      descripcion="Los productos con serial se registran en Kredix a nombre del cliente, se vendan de contado o a crédito.">
      <div className={styles.masivo} data-testid="kredix-masivo">
        <div className={styles.masivoCampo}>
          <Campo as="select" label="Marca" value={marcaId} onChange={e => setMarcaId(e.target.value)} data-testid="kredix-masivo-marca"
            hint={marca ? `${marca.con_serial} de ${marca.total} producto(s) ya llevan serial.` : 'Elige la marca (por ejemplo Garmin).'}>
            <option value="">Elegir marca…</option>
            {marcas.map(m => <option key={m.id} value={m.id}>{m.name} ({m.total})</option>)}
          </Campo>
        </div>
        <Button onClick={() => void aplicar(true)} disabled={!marca} loading={guardando} data-testid="kredix-masivo-marcar">Marcar que llevan serial</Button>
        <Button variant="ghost" onClick={() => void aplicar(false)} disabled={!marca || marca.con_serial === 0 || guardando}>Quitar</Button>
      </div>
    </Seccion>
  )
}
