'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/Input'
import { businessDateKey } from '@/lib/business-day'
import { formatBs } from '@/app/(dashboard)/reservas/format'
import type { CuotaDTO, PagoDTO, PatrocinioDTO } from '@/types/patrocinios'
import config from '../../configuracion.module.css'
import { FormModal, api, periodoLabel, texto, type DatosPatrocinio } from './comun'

interface Base { datos: DatosPatrocinio; patrocinio: PatrocinioDTO; onClose: () => void }

const METODOS = ['Pago móvil', 'Transferencia', 'Zelle', 'Binance', 'Efectivo USD', 'Efectivo Bs']

/** cuota null = primer pago (activa el patrocinio y crea las cuotas). */
export function PagoModal({ datos, patrocinio: p, cuota, onClose }: Base & { cuota: CuotaDTO | null }) {
  const [monto, setMonto] = useState(String(cuota?.saldo_usd ?? p.precio_usd))
  const bs = formatBs(Number(monto) || 0, datos.rate)
  return (
    <FormModal
      title={`Registrar pago de ${p.empresa}`}
      confirmar="Registrar pago"
      onClose={onClose}
      onSubmit={async d => {
        await api(`/api/evento/${datos.evento.id}/patrocinios/${p.id}/pago`, 'POST', {
          ...(cuota ? { periodo: cuota.periodo } : {}),
          monto:      Number(monto),
          metodo:     texto(d, 'metodo'),
          referencia: texto(d, 'referencia') || null,
          fecha:      texto(d, 'fecha'),
        })
        await datos.recargar()
      }}
    >
      <p className={config.colorDesc}>
        {cuota
          ? `${periodoLabel(cuota.periodo)}. Puedes registrar el saldo completo o un abono.`
          : 'Se activa desde la fecha del pago hasta 15 días después del evento. El cuadro aparece cuando la cuota queda completa.'}
      </p>
      <Input id="pago-monto" name="monto" label="Monto (USD)" type="number" inputMode="decimal" min="0.01" step="0.01" required value={monto} onChange={e => setMonto(e.target.value)} hint={bs ?? undefined} />
      <Input id="pago-metodo" name="metodo" label="Método" list="pago-metodos" required maxLength={30} />
      <datalist id="pago-metodos">{METODOS.map(m => <option key={m} value={m} />)}</datalist>
      <Input id="pago-referencia" name="referencia" label="Referencia (opcional)" maxLength={80} />
      <Input id="pago-fecha" name="fecha" label="Fecha del pago" type="date" required defaultValue={businessDateKey()} />
    </FormModal>
  )
}

export function MotivoModal({ title, confirmar, ayuda, onClose, onSubmit }: { title: string; confirmar: string; ayuda: string; onClose: () => void; onSubmit: (motivo: string) => Promise<void> }) {
  return (
    <FormModal title={title} confirmar={confirmar} peligro onClose={onClose} onSubmit={d => onSubmit(texto(d, 'motivo'))}>
      <p className={config.colorDesc}>{ayuda}</p>
      <div className={config.fieldGroup}>
        <label className={config.label} htmlFor="motivo">Motivo</label>
        <textarea id="motivo" name="motivo" className={config.textarea} required maxLength={300} rows={3} />
      </div>
    </FormModal>
  )
}

export function AnularModal({ datos, patrocinio: p, pago, onClose }: Base & { pago: PagoDTO }) {
  return (
    <MotivoModal
      title="Anular pago"
      confirmar="Anular pago"
      ayuda="El pago queda en el historial como anulado. Si la cuota deja de estar cubierta, el cuadro deja de verse."
      onClose={onClose}
      onSubmit={async motivo => {
        await api(`/api/evento/${datos.evento.id}/patrocinios/${p.id}/pagos/${pago.id}/anular`, 'POST', { motivo })
        await datos.recargar()
      }}
    />
  )
}
