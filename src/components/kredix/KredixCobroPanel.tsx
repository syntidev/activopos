'use client'

import { useEffect, useMemo, useState } from 'react'
import { BadgeCheck, ScanLine } from 'lucide-react'
import { Badge, Button, Campo, CampoConAccion } from '@/components/ui'
import { SelectorClienteKredix } from './SelectorClienteKredix'
import { EscanerSerial } from './EscanerSerial'
import {
  KREDIX_FRECUENCIAS, type KredixCliente, type KredixClienteLocal, type KredixCobroContexto, type KredixCobroInput,
  type KredixFrecuencia, type KredixReglas,
} from '@/types/kredix'
import styles from './Kredix.module.css'

export interface KredixItemCobro { product_id: number; name: string; qty: number }

/** Estado que el panel entrega al cobro: si hace falta, si está listo y lo que se manda al servidor. */
export interface KredixPanelEstado { requerido: boolean; listo: boolean; input: KredixCobroInput | null; motivo: string }

interface Props {
  open: boolean
  /** El cobro usa «Crédito Kredix» (método elegido o en el pago mixto con monto). */
  usaCredito: boolean
  /** Monto a Crédito Kredix (USD): sugiere el plazo según las reglas de Kredix. */
  montoCreditoUsd: number
  rate: number
  items: KredixItemCobro[]
  clientId: number | null
  onCliente: (c: KredixClienteLocal) => void
  onChange: (e: KredixPanelEstado) => void
}

const FRECUENCIA_LABEL: Record<KredixFrecuencia, string> = { semanal: 'Semanal', quincenal: 'Quincenal', mensual: 'Mensual' }
const fmtUsd = (n: number): string => `$${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtBs = (n: number): string => `Bs. ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * Panel Kredix dentro del cobro. Aparece si el cobro usa Crédito Kredix o el ticket lleva productos con serial (Garmin):
 * cliente de Kredix (la garantía y el crédito van a su nombre), frecuencia y plazo del crédito, y un serial por unidad (opcional).
 * Si el negocio no tiene el puente (404), no hace nada.
 */
export function KredixCobroPanel({ open, usaCredito, montoCreditoUsd, rate, items, clientId, onCliente, onChange }: Props) {
  const [ctx, setCtx] = useState<KredixCobroContexto | null>(null)
  const [kredix, setKredix] = useState<KredixCliente | null>(null)
  const [cambiar, setCambiar] = useState(false)
  const [sinConexion, setSinConexion] = useState(false)
  const [reglas, setReglas] = useState<KredixReglas | null>(null)
  const [frecuencia, setFrecuencia] = useState<KredixFrecuencia | ''>('')
  const [plazo, setPlazo] = useState('')
  const [seriales, setSeriales] = useState<Record<string, string>>({})
  const [escaneando, setEscaneando] = useState<string | null>(null)
  const productIds = items.map(i => i.product_id).join(',')

  // Contexto: productos con serial del ticket y el cliente local con su vínculo.
  useEffect(() => {
    if (!open) return
    let vivo = true
    fetch(`/api/integraciones/kredix/cobro-contexto?product_ids=${productIds}${clientId ? `&client_id=${clientId}` : ''}`)
      .then(r => r.ok ? r.json() as Promise<KredixCobroContexto> : null)
      .then(j => { if (vivo) setCtx(j) })
      .catch(() => { if (vivo) setCtx(null) })
    return () => { vivo = false }
  }, [open, productIds, clientId])

  // Ficha del cliente vinculado en Kredix (saldo y mora). Si Kredix no responde, se sigue con el vínculo local.
  const vinculoId = ctx?.cliente?.kredix_cliente_id ?? null
  useEffect(() => {
    if (!open || vinculoId === null || kredix?.id === vinculoId) return
    let vivo = true
    fetch(`/api/integraciones/kredix/clientes/${vinculoId}`)
      .then(r => r.ok ? r.json() as Promise<{ cliente: KredixCliente }> : Promise.reject(new Error('sin conexión')))
      .then(j => { if (vivo) { setKredix(j.cliente); setSinConexion(false) } })
      .catch(() => { if (vivo) setSinConexion(true) })
    return () => { vivo = false }
  }, [open, vinculoId, kredix?.id])

  useEffect(() => {
    if (!open || !usaCredito || reglas) return
    fetch('/api/integraciones/kredix/reglas').then(r => r.ok ? r.json() as Promise<{ reglas: KredixReglas }> : null)
      .then(j => { if (j) setReglas(j.reglas) }).catch(() => {})
  }, [open, usaCredito, reglas])

  // Plazo y frecuencia sugeridos por Kredix según el monto financiado (el cajero puede cambiarlos).
  const sugerido = useMemo(() => reglas?.plazos.find(p => montoCreditoUsd >= p.monto_desde_usd && (p.monto_hasta_usd === null || montoCreditoUsd < p.monto_hasta_usd)) ?? null,
    [reglas, montoCreditoUsd])
  useEffect(() => {
    if (!sugerido) return
    setPlazo(p => p || String(sugerido.plazo_meses))
    setFrecuencia(f => f || sugerido.frecuencia || '')
  }, [sugerido])

  const serialIds = new Set(ctx?.productos_serial ?? [])
  const unidades = items.filter(i => serialIds.has(i.product_id))
    .flatMap(i => Array.from({ length: Math.max(0, Math.floor(i.qty)) }, (_, k) => ({ key: `${i.product_id}:${k}`, product_id: i.product_id, label: `${i.name}${i.qty > 1 ? ` (${k + 1} de ${Math.floor(i.qty)})` : ''}` })))
  const requerido = ctx !== null && (usaCredito || unidades.length > 0)
  const local = ctx?.cliente ?? null
  const vinculado = local?.kredix_cliente_id != null
  const localSirveSinConexion = local !== null && sinConexion && Boolean(local.cedula?.trim() || local.phone?.trim())
  const clienteListo = vinculado || localSirveSinConexion
  const terminosListos = !usaCredito || (frecuencia !== '' && Number(plazo) >= 1)
  const motivo = !clienteListo ? 'Elige el cliente de Kredix.' : !terminosListos ? 'Elige la frecuencia y el plazo del crédito.' : ''

  const serialesTxt = JSON.stringify(seriales)
  useEffect(() => {
    if (!requerido || !local) { onChange({ requerido, listo: !requerido, input: null, motivo: requerido ? 'Elige el cliente de Kredix.' : '' }); return }
    const porProducto = new Map<number, string[]>()
    for (const u of unidades) {
      const s = (seriales[u.key] ?? '').trim()
      if (s) porProducto.set(u.product_id, [...(porProducto.get(u.product_id) ?? []), s])
    }
    const input: KredixCobroInput = {
      client_id: local.id,
      ...(usaCredito && frecuencia ? { credito: { plazo_meses: Number(plazo), frecuencia_pago: frecuencia } } : {}),
      ...(porProducto.size > 0 ? { seriales: Array.from(porProducto, ([product_id, s]) => ({ product_id, seriales: s })) } : {}),
    }
    onChange({ requerido, listo: clienteListo && terminosListos, input, motivo })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requerido, local?.id, clienteListo, terminosListos, usaCredito, frecuencia, plazo, serialesTxt, unidades.length])

  if (!requerido) return null

  const alVincular = (c: KredixClienteLocal, k: KredixCliente): void => {
    setKredix(k); setCambiar(false); setSinConexion(false)
    setCtx(prev => prev ? { ...prev, cliente: c } : prev)
    onCliente(c)
  }

  return (
    <div className={styles.panel} data-testid="kredix-panel">
      <p className={styles.panelTitulo}>
        <BadgeCheck size={18} aria-hidden="true" />
        {usaCredito ? 'Crédito Kredix' : 'Garantía en Kredix'}
        {!ctx?.configurado && <Badge variant="warning" size="sm">Sin conectar: se enviará después</Badge>}
      </p>
      {!usaCredito && <p className={styles.muted}>Este ticket lleva productos con serial: se registran en Kredix a nombre del cliente.</p>}

      {vinculado && !cambiar ? (
        <div className={styles.clienteCard} data-testid="kredix-cliente-vinculado">
          <div className={styles.resultadoDatos}>
            <span className={styles.resultadoNombre}>{kredix?.nombre ?? local?.name}</span>
            <span className={styles.resultadoMeta}>{[kredix?.cedula ?? local?.cedula, kredix?.telefono ?? local?.phone].filter(Boolean).join(' · ')}</span>
            {kredix ? (
              <span className={styles.resultadoMeta}>Saldo en Kredix {fmtUsd(kredix.saldo_usd)} · {fmtBs(kredix.saldo_usd * rate)}</span>
            ) : sinConexion ? <span className={styles.resultadoMeta}>Kredix no responde: se usa el vínculo guardado.</span> : null}
            <span className={styles.badges}>
              {kredix?.en_mora && <Badge variant="danger" size="sm">En mora{kredix.dias_sin_pagar ? ` · ${kredix.dias_sin_pagar} días` : ''}</Badge>}
              {kredix && !kredix.ficha_completa && <Badge variant="warning" size="sm">Ficha incompleta</Badge>}
            </span>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setCambiar(true)}>Cambiar</Button>
        </div>
      ) : (
        <>
          <SelectorClienteKredix clienteLocal={local} rate={rate} onVinculado={alVincular} onSinConexion={setSinConexion} />
          {localSirveSinConexion && <p className={styles.muted} data-testid="kredix-sin-conexion-ok">Se cobrará con {local?.name}; Kredix lo recibirá al reconectar.</p>}
        </>
      )}

      {usaCredito && (
        <div className={styles.dosCol}>
          <Campo as="select" label="Frecuencia de pago" value={frecuencia} onChange={e => setFrecuencia(e.target.value as KredixFrecuencia)} data-testid="kredix-frecuencia">
            <option value="">Elegir…</option>
            {(reglas?.frecuencias ?? [...KREDIX_FRECUENCIAS]).map(f => <option key={f} value={f}>{FRECUENCIA_LABEL[f]}</option>)}
          </Campo>
          <Campo as="select" label="Plazo" value={plazo} onChange={e => setPlazo(e.target.value)} data-testid="kredix-plazo"
            hint={sugerido ? `Kredix sugiere ${sugerido.plazo_meses} ${sugerido.plazo_meses === 1 ? 'mes' : 'meses'} para ${fmtUsd(montoCreditoUsd)}.` : undefined}>
            <option value="">Elegir…</option>
            {Array.from({ length: 24 }, (_, i) => i + 1).map(m => <option key={m} value={m}>{m} {m === 1 ? 'mes' : 'meses'}</option>)}
          </Campo>
        </div>
      )}
      {usaCredito && montoCreditoUsd > 0 && (
        <p className={styles.muted}>A crédito en Kredix: {fmtUsd(montoCreditoUsd)} · {fmtBs(montoCreditoUsd * rate)}. La inicial se cobra aquí con los otros métodos (pago mixto).</p>
      )}

      {unidades.length > 0 && (
        <div className={styles.seriales}>
          {unidades.map(u => (
            <CampoConAccion
              key={u.key}
              label={`Serial · ${u.label}`}
              placeholder="Escanea o escribe el serial"
              value={seriales[u.key] ?? ''}
              onChange={e => setSeriales(s => ({ ...s, [u.key]: e.target.value }))}
              maxLength={60}
              autoComplete="off"
              data-testid={`kredix-serial-${u.key}`}
              accion={{ texto: 'Escanear', onClick: () => setEscaneando(u.key), ariaLabel: `Escanear serial de ${u.label}` }}
            />
          ))}
          <p className={styles.muted}><ScanLine size={14} aria-hidden="true" /> Opcional: si lo dejas vacío, lo cargas después en Kredix.</p>
        </div>
      )}

      <EscanerSerial
        open={escaneando !== null}
        onClose={() => setEscaneando(null)}
        onSerial={s => { if (escaneando) setSeriales(prev => ({ ...prev, [escaneando]: s })); setEscaneando(null) }}
      />
    </div>
  )
}
