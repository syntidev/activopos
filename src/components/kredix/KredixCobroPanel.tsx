'use client'

import { useEffect, useMemo, useState } from 'react'
import { BadgeCheck, CalendarClock, ScanLine } from 'lucide-react'
import { Badge, Button, Campo, CampoConAccion, FilaSwitch } from '@/components/ui'
import { SelectorClienteKredix } from './SelectorClienteKredix'
import { EscanerSerial } from './EscanerSerial'
import { businessDateKey } from '@/lib/business-day'
import { cuotasPlan, fechaCorta } from '@/lib/kredix/plan'
import {
  KREDIX_CUOTAS_MAX, KREDIX_FRECUENCIAS, type KredixCliente, type KredixClienteLocal, type KredixCobroContexto, type KredixCobroInput,
  type KredixFrecuencia, type KredixReglaPlazo, type KredixReglas,
} from '@/types/kredix'
import styles from './Kredix.module.css'

/** Línea del cobro (POS: en el orden del ticket, que es el orden en que el servidor crea las líneas de la venta). */
export interface KredixItemCobro { product_id: number; name: string; qty: number }

/** Estado que el panel entrega al cobro: si hace falta, si está listo y lo que se manda al servidor. */
export interface KredixPanelEstado { requerido: boolean; listo: boolean; input: KredixCobroInput | null; motivo: string }

/** Documento ya creado que se cobra: sus líneas y su cliente salen del servidor (cobro-contexto). */
export type KredixDocumento = { sale_id: number } | { order_id: number }

interface Props {
  open: boolean
  /** El cobro usa «Crédito Kredix» (método elegido o en el pago mixto con monto). */
  usaCredito: boolean
  /** Monto a Crédito Kredix (USD): tramo de plazo según las reglas de Kredix. */
  montoCreditoUsd: number
  /** Total del cobro (USD): la inicial = total − parte Kredix. */
  totalUsd: number
  rate: number
  /** Líneas del ticket (POS). Si viene `documento`, se usan las del servidor. */
  items?: KredixItemCobro[]
  documento?: KredixDocumento
  clientId: number | null
  onCliente: (c: KredixClienteLocal) => void
  onChange: (e: KredixPanelEstado) => void
}

const FRECUENCIA_LABEL: Record<KredixFrecuencia, string> = { semanal: 'Semanal', quincenal: 'Quincenal', mensual: 'Mensual' }
const fmtUsd = (n: number): string => `$${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtBs = (n: number): string => `Bs. ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtQty = (n: number): string => Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000)
const meses = (m: number): string => `${m} ${m === 1 ? 'mes' : 'meses'}`
const MSG_CANTIDAD = 'Indica la cantidad (unidades enteras) para ingresar los seriales.'
/** Cuotas con que nace el plan al encenderlo (mismo valor por defecto que «Nueva compra» de Kredix). */
const CUOTAS_INICIALES = 3

/** Tramo de Kredix (plazos_por_monto) para el monto financiado; null = sin regla. Mismo criterio que lib/kredix/clientes. */
function tramoPara(reglas: KredixReglas | null, monto: number): KredixReglaPlazo | null {
  return reglas?.plazos_por_monto.find(p => monto >= p.monto_min - 0.005 && monto <= p.monto_max + 0.005) ?? null
}

/**
 * Panel Kredix dentro del cobro (contrato v1.1, copia de «Nueva compra» de Kredix):
 *  - Casilla «Lleva serial (garantía)» POR LÍNEA: nace tildada si el producto la lleva por defecto, se destilda (Garmin usado) o se
 *    tilda en cualquier línea. Tildada → cantidad entera y un campo por unidad (escáner). Vacío = «lo cargo después en Kredix».
 *    Tildar enseña al producto para la próxima venta; destildar no lo desmarca (eso, desde el editor del producto).
 *  - Cliente de Kredix obligatorio con Crédito Kredix o alguna línea tildada. Frecuencia y plazo dentro del tramo de Kredix.
 *  - «Financiar con plan» (adenda v1.2), apagado por defecto (clientes de la casa = crédito simple). Encendido: cuotas (1–cuotas_max
 *    de Kredix) y % de mora (precargado con el sugerido de Configuración). Vista previa con el mismo reparto y fechas que Kredix.
 * Si el negocio no tiene el puente (404 del contexto), no aparece.
 */
export function KredixCobroPanel({ open, usaCredito, montoCreditoUsd, totalUsd, rate, items, documento, clientId, onCliente, onChange }: Props) {
  const [ctx, setCtx] = useState<KredixCobroContexto | null>(null)
  const [kredix, setKredix] = useState<KredixCliente | null>(null)
  const [cambiar, setCambiar] = useState(false)
  const [sinConexion, setSinConexion] = useState(false)
  const [reglas, setReglas] = useState<KredixReglas | null>(null)
  const [frecuencia, setFrecuencia] = useState<KredixFrecuencia | ''>('')
  const [plazo, setPlazo] = useState('')
  /** Casilla elegida por el cajero, por índice de línea (ausente = default del producto). */
  const [marcas, setMarcas] = useState<Record<number, boolean>>({})
  const [seriales, setSeriales] = useState<Record<string, string>>({})
  const [mostrarLineas, setMostrarLineas] = useState(false)
  const [escaneando, setEscaneando] = useState<string | null>(null)
  const [financiar, setFinanciar] = useState(false)
  const [cuotas, setCuotas] = useState(String(CUOTAS_INICIALES))
  const [mora, setMora] = useState<string | null>(null)

  const docKey = documento ? ('sale_id' in documento ? `sale_id=${documento.sale_id}` : `order_id=${documento.order_id}`) : ''
  const productIds = (items ?? []).map(i => i.product_id).join(',')

  // Contexto: productos con serial por defecto, cliente local con su vínculo y (documento) las líneas del servidor.
  useEffect(() => {
    if (!open) return
    let vivo = true
    const q = docKey ? docKey : `product_ids=${productIds}`
    fetch(`/api/integraciones/kredix/cobro-contexto?${q}${clientId ? `&client_id=${clientId}` : ''}`)
      .then(r => r.ok ? r.json() as Promise<KredixCobroContexto> : null)
      .then(j => { if (vivo) setCtx(j) })
      .catch(() => { if (vivo) setCtx(null) })
    return () => { vivo = false }
  }, [open, docKey, productIds, clientId])

  // Si cambian las líneas (otro ticket u otra parte de la cuenta), las casillas vuelven a su default.
  const lineas: KredixItemCobro[] = useMemo(() => ctx?.lineas ?? items ?? [], [ctx?.lineas, items])
  const firma = lineas.map(l => `${l.product_id}x${l.qty}`).join(',')
  useEffect(() => { setMarcas({}); setSeriales({}) }, [firma])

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

  // Plazo dentro del tramo de Kredix para el monto financiado (sugerido = el máximo del tramo).
  const tramo = useMemo(() => tramoPara(reglas, montoCreditoUsd), [reglas, montoCreditoUsd])
  const plazoMin = tramo?.plazo_min_meses ?? 1
  const plazoMax = tramo?.plazo_max_meses ?? 24
  useEffect(() => {
    if (!tramo) return
    setPlazo(p => (p && Number(p) >= tramo.plazo_min_meses && Number(p) <= tramo.plazo_max_meses) ? p : String(tramo.plazo_max_meses))
  }, [tramo])

  const defaults = new Set(ctx?.productos_serial ?? [])
  const lleva = (i: number): boolean => marcas[i] ?? defaults.has(lineas[i].product_id)
  const tildadas = lineas.map((_, i) => i).filter(i => lleva(i))
  const hayDefault = lineas.some(l => defaults.has(l.product_id))
  const noEnteras = tildadas.filter(i => !Number.isInteger(lineas[i].qty) || lineas[i].qty < 1)
  const requerido = ctx !== null && (usaCredito || tildadas.length > 0 || hayDefault)
  const requiereCliente = usaCredito || tildadas.length > 0
  const local = ctx?.cliente ?? null
  const vinculado = local?.kredix_cliente_id != null
  const localSirveSinConexion = local !== null && sinConexion && Boolean(local.cedula?.trim() || local.phone?.trim())
  const clienteListo = !requiereCliente || vinculado || localSirveSinConexion
  const inicialUsd = Math.max(0, Math.round((totalUsd - montoCreditoUsd) * 100) / 100)
  const plazoOk = Number(plazo) >= plazoMin && Number(plazo) <= plazoMax
  const terminosListos = !usaCredito || (frecuencia !== '' && plazoOk)
  const abonoOk = !usaCredito || !tramo?.requiere_abono || inicialUsd > 0
  // Plan de cuotas: solo con Crédito Kredix y el interruptor encendido.
  const cuotasMax = reglas?.plan.cuotas_max ?? KREDIX_CUOTAS_MAX
  const moraTxt = mora ?? String(ctx?.mora_sugerida ?? 0)
  const nCuotas = Number(cuotas)
  const pctMora = Number(moraTxt.replace(',', '.'))
  const conPlan = usaCredito && financiar
  const cuotasOk = Number.isInteger(nCuotas) && nCuotas >= 1 && nCuotas <= cuotasMax
  const moraOk = moraTxt.trim() !== '' && Number.isFinite(pctMora) && pctMora >= 0 && pctMora <= 100
  const planOk = !conPlan || (cuotasOk && moraOk)
  const vistaPrevia = useMemo(
    () => conPlan && cuotasOk && montoCreditoUsd > 0 && frecuencia !== '' ? cuotasPlan(montoCreditoUsd, nCuotas, frecuencia, businessDateKey()) : [],
    [conPlan, cuotasOk, montoCreditoUsd, nCuotas, frecuencia],
  )
  const motivo = noEnteras.length > 0 ? MSG_CANTIDAD
    : !clienteListo ? 'Elige el cliente de Kredix.'
    : !terminosListos ? 'Elige la frecuencia y el plazo del crédito.'
    : !abonoOk ? 'Para este monto Kredix exige una inicial: cobra una parte aquí con otro método (pago mixto).'
    : !planOk ? (cuotasOk ? 'El % de mora va de 0 a 100.' : `El plan va de 1 a ${cuotasMax} cuotas.`)
    : ''

  const estadoTxt = JSON.stringify([marcas, seriales])
  useEffect(() => {
    if (!requerido) { onChange({ requerido: false, listo: true, input: null, motivo: '' }); return }
    const input: KredixCobroInput = {
      ...(local ? { client_id: local.id } : {}),
      ...(usaCredito && frecuencia ? { credito: {
        plazo_meses: Number(plazo), frecuencia_pago: frecuencia,
        ...(conPlan && planOk ? { plan: { numero_cuotas: nCuotas, porcentaje_mora: pctMora } } : {}),
      } } : {}),
      lineas: lineas.map((l, i) => {
        const n = lleva(i) && Number.isInteger(l.qty) ? l.qty : 0
        return { indice: i, product_id: l.product_id, lleva_serial: lleva(i), seriales: Array.from({ length: n }, (_, k) => (seriales[`${i}:${k}`] ?? '').trim().toUpperCase()) }
      }),
    }
    onChange({ requerido: true, listo: motivo === '', input, motivo })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requerido, local?.id, motivo, usaCredito, frecuencia, plazo, estadoTxt, firma, conPlan, nCuotas, pctMora])

  if (ctx === null || lineas.length === 0) return null

  const alVincular = (c: KredixClienteLocal, k: KredixCliente): void => {
    setKredix(k); setCambiar(false); setSinConexion(false)
    setCtx(prev => prev ? { ...prev, cliente: c } : prev)
    onCliente(c)
  }

  const verLineas = requerido || mostrarLineas
  return (
    <div className={styles.panel} data-testid="kredix-panel">
      <p className={styles.panelTitulo}>
        <BadgeCheck size={18} aria-hidden="true" />
        {usaCredito ? 'Crédito Kredix' : 'Garantía en Kredix'}
        {requerido && !ctx.configurado && <Badge variant="warning" size="sm">Sin conectar: se enviará después</Badge>}
      </p>

      {!verLineas && (
        <Button size="sm" variant="ghost" onClick={() => setMostrarLineas(true)} data-testid="kredix-mostrar-lineas">
          ¿Alguna línea lleva serial (garantía)?
        </Button>
      )}

      {verLineas && (
        <div className={styles.seriales} data-testid="kredix-lineas">
          {lineas.map((l, i) => (
            <div key={`${i}:${l.product_id}`} className={styles.lineaSerial} data-testid={`kredix-linea-${i}`}>
              <span className={styles.resultadoNombre}>{l.name} <span className={styles.resultadoMeta}>× {fmtQty(l.qty)}</span></span>
              <FilaSwitch
                etiqueta="Lleva serial (garantía)"
                ayuda={lleva(i) && !defaults.has(l.product_id) ? 'Se marcará este producto para la próxima venta.' : undefined}
                activo={lleva(i)}
                onChange={v => setMarcas(m => ({ ...m, [i]: v }))}
              />
              {lleva(i) && (!Number.isInteger(l.qty) || l.qty < 1) && (
                <p className={styles.aviso} role="alert" data-testid={`kredix-linea-${i}-entera`}>{MSG_CANTIDAD}</p>
              )}
              {lleva(i) && Number.isInteger(l.qty) && Array.from({ length: l.qty }, (_, k) => {
                const key = `${i}:${k}`
                return (
                  <CampoConAccion
                    key={key}
                    label={l.qty > 1 ? `Serial de la unidad ${k + 1}` : 'Serial'}
                    placeholder="Escanea o escribe el serial"
                    value={seriales[key] ?? ''}
                    onChange={e => setSeriales(s => ({ ...s, [key]: e.target.value.toUpperCase() }))}
                    maxLength={60}
                    autoComplete="off"
                    autoCapitalize="characters"
                    data-testid={`kredix-serial-${i}-${k}`}
                    accion={{ texto: 'Escanear', onClick: () => setEscaneando(key), ariaLabel: `Escanear serial de ${l.name}, unidad ${k + 1}` }}
                  />
                )
              })}
            </div>
          ))}
          {tildadas.length > 0 && (
            <p className={styles.muted}><ScanLine size={14} aria-hidden="true" /> Opcional: si dejas un serial vacío, lo cargas después en Kredix.</p>
          )}
        </div>
      )}

      {requerido && (vinculado && !cambiar ? (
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
          {!requiereCliente && <p className={styles.muted}>Elige el cliente para registrar el artículo en Kredix (opcional sin serial).</p>}
          <SelectorClienteKredix clienteLocal={local} rate={rate} onVinculado={alVincular} onSinConexion={setSinConexion} />
          {localSirveSinConexion && <p className={styles.muted} data-testid="kredix-sin-conexion-ok">Se cobrará con {local?.name}; Kredix lo recibirá al reconectar.</p>}
        </>
      ))}

      {usaCredito && (
        <div className={styles.dosCol}>
          <Campo as="select" label="Frecuencia de pago" value={frecuencia} onChange={e => setFrecuencia(e.target.value as KredixFrecuencia)} data-testid="kredix-frecuencia">
            <option value="">Elegir…</option>
            {(reglas?.frecuencias ?? [...KREDIX_FRECUENCIAS]).map(f => <option key={f} value={f}>{FRECUENCIA_LABEL[f]}</option>)}
          </Campo>
          <Campo as="select" label="Plazo" value={plazo} onChange={e => setPlazo(e.target.value)} data-testid="kredix-plazo"
            hint={tramo ? `Kredix permite de ${meses(tramo.plazo_min_meses)} a ${meses(tramo.plazo_max_meses)} para ${fmtUsd(montoCreditoUsd)}.` : undefined}>
            <option value="">Elegir…</option>
            {Array.from({ length: plazoMax - plazoMin + 1 }, (_, i) => plazoMin + i).map(m => <option key={m} value={m}>{meses(m)}</option>)}
          </Campo>
        </div>
      )}
      {usaCredito && (
        <div className={styles.plan} data-testid="kredix-plan">
          <FilaSwitch
            etiqueta="Financiar con plan (cuotas con fecha y mora)"
            ayuda={financiar ? 'Kredix crea las cuotas con su fecha y cobra la mora si se atrasa.' : 'Apagado: crédito simple, como a los clientes de la casa.'}
            activo={financiar}
            onChange={setFinanciar}
          />
          {financiar && (
            <>
              <div className={styles.dosCol}>
                <Campo label="Número de cuotas" type="number" inputMode="numeric" min={1} max={cuotasMax} step={1}
                  value={cuotas} onChange={e => setCuotas(e.target.value)} data-testid="kredix-plan-cuotas"
                  hint={`De 1 a ${cuotasMax}.`} error={cuotasOk ? undefined : `De 1 a ${cuotasMax} cuotas.`} />
                <Campo label="% de mora" type="number" inputMode="decimal" min={0} max={100} step="0.01"
                  value={moraTxt} onChange={e => setMora(e.target.value)} data-testid="kredix-plan-mora"
                  hint="Sugerido en Configuración; puedes cambiarlo." error={moraOk ? undefined : 'De 0 a 100.'} />
              </div>
              {frecuencia === '' ? (
                <p className={styles.muted}>Elige la frecuencia de pago para ver las fechas de las cuotas.</p>
              ) : vistaPrevia.length > 0 && (
                <ol className={styles.cuotas} data-testid="kredix-plan-preview" aria-label="Vista previa de las cuotas">
                  {vistaPrevia.map(c => (
                    <li key={c.numero} className={styles.cuota} data-testid={`kredix-cuota-${c.numero}`}>
                      <span className={styles.cuotaNumero}>Cuota {c.numero}</span>
                      <span className={styles.cuotaFecha}><CalendarClock size={14} aria-hidden="true" /> {fechaCorta(c.vence)}</span>
                      <span className={styles.cuotaMonto}>
                        <span data-testid={`kredix-cuota-${c.numero}-usd`}>{fmtUsd(c.monto_usd)}</span>
                        <span className={styles.resultadoMeta}>{fmtBs(c.monto_usd * rate)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              {vistaPrevia.length > 0 && (
                <p className={styles.muted} data-testid="kredix-plan-total">
                  {vistaPrevia.length} cuota{vistaPrevia.length === 1 ? '' : 's'} · total financiado {fmtUsd(montoCreditoUsd)} · {fmtBs(montoCreditoUsd * rate)}. Vista previa: Kredix confirma las cuotas al registrar la venta.
                </p>
              )}
            </>
          )}
        </div>
      )}
      {usaCredito && montoCreditoUsd > 0 && (
        <p className={styles.muted}>
          A crédito en Kredix: {fmtUsd(montoCreditoUsd)} · {fmtBs(montoCreditoUsd * rate)}.
          {tramo?.requiere_abono ? ' Este monto exige inicial: cóbrala aquí con otro método (pago mixto).' : ' La inicial se cobra aquí con los otros métodos (pago mixto).'}
        </p>
      )}

      <EscanerSerial
        open={escaneando !== null}
        onClose={() => setEscaneando(null)}
        onSerial={s => { if (escaneando) setSeriales(prev => ({ ...prev, [escaneando]: s.toUpperCase() })); setEscaneando(null) }}
      />
    </div>
  )
}
