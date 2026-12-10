'use client'

import { useState } from 'react'
import { MessageCircle } from 'lucide-react'
import { businessDateKey } from '@/lib/business-day'
import type { SituacionCuota } from '@/lib/patrocinios-reglas'
import { whatsappUrl } from '@/lib/whatsapp-message'
import { formatBs, formatUsd } from '@/app/(dashboard)/reservas/format'
import type { CuotaDTO, PagoDTO, PatrocinioDTO } from '@/types/patrocinios'
import config from '../../configuracion.module.css'
import { Etiqueta, Monto, fechaCorta, periodoLabel, sinPago, type DatosPatrocinio, type Tono } from './comun'
import { AnularModal, PagoModal } from './Pagos'
import styles from './tabEvento.module.css'

const SITUACION: Record<SituacionCuota, { label: string; tono: Tono; orden: number }> = {
  vencida:    { label: 'Vencida',    tono: 'mal',   orden: 0 },
  abonada:    { label: 'Abonada',    tono: 'info',  orden: 1 },
  por_cobrar: { label: 'Por cobrar', tono: 'aviso', orden: 2 },
  cobrada:    { label: 'Cobrada',    tono: 'bien',  orden: 3 },
}

interface Fila { p: PatrocinioDTO; c: CuotaDTO }

function recordatorio(datos: DatosPatrocinio, { p, c }: Fila): string | null {
  const bs = formatBs(c.saldo_usd, datos.rate)
  return whatsappUrl(p.telefono, `Hola ${p.contacto_nombre}, te recordamos el pago del patrocinio de ${p.empresa} en ${datos.evento.nombre} (${periodoLabel(c.periodo).toLowerCase()}). Saldo pendiente: ${formatUsd(c.saldo_usd)}${bs ? ` (${bs})` : ''}.`)
}

export function Cobranza({ datos }: { datos: DatosPatrocinio }) {
  const [todas, setTodas] = useState(false)
  const [pago, setPago] = useState<{ p: PatrocinioDTO; c: CuotaDTO | null } | null>(null)
  const [anular, setAnular] = useState<{ p: PatrocinioDTO; pago: PagoDTO } | null>(null)

  const mes = businessDateKey().slice(0, 7)
  const filas: Fila[] = datos.patrocinios
    .filter(p => p.estado === 'activo' || p.estado === 'vencido' || p.estado === 'retirado')
    .flatMap(p => p.cuotas.filter(c => p.estado !== 'retirado' || c.pagos.length > 0).map(c => ({ p, c })))
  const visibles = filas
    .filter(({ c }) => todas || c.periodo === mes || c.periodo === 'temporada' || c.situacion === 'vencida' || c.situacion === 'abonada')
    .sort((a, b) => SITUACION[a.c.situacion].orden - SITUACION[b.c.situacion].orden || a.c.periodo.localeCompare(b.c.periodo))
  const esperando = datos.patrocinios.filter(p => p.estado === 'pendiente_pago')

  const suma = (lista: Fila[], campo: 'saldo_usd' | 'abonado_usd'): number => lista.reduce((t, f) => t + Math.round(f.c[campo] * 100), 0) / 100
  const porCobrar = visibles.filter(f => f.p.estado !== 'retirado')
  const resumen = [
    { titulo: 'Por cobrar', usd: suma(porCobrar.filter(f => f.c.situacion === 'por_cobrar' || f.c.situacion === 'abonada'), 'saldo_usd') },
    { titulo: 'Vencido',    usd: suma(porCobrar.filter(f => f.c.situacion === 'vencida'), 'saldo_usd') },
    { titulo: 'Cobrado',    usd: suma(visibles, 'abonado_usd') },
  ]

  return (
    <div>
      <div className={styles.resumen}>
        {resumen.map(r => (
          <div key={r.titulo} className={styles.card}><span className={styles.suave}>{r.titulo}</span><Monto usd={r.usd} rate={datos.rate} /></div>
        ))}
      </div>
      <div className={styles.barra}>
        <p className={styles.suave}>{todas ? 'Todas las cuotas' : 'Cuotas de este mes y pendientes'}</p>
        <button type="button" className={styles.mini} onClick={() => setTodas(v => !v)} aria-pressed={todas}>{todas ? 'Ver solo lo de ahora' : 'Ver todas'}</button>
      </div>

      {visibles.length === 0 && esperando.length === 0 && <p className={config.pageSubtitle}>Todavía no hay nada por cobrar.</p>}

      <div className={styles.grid}>
        {esperando.map(p => (
          <article key={`p-${p.id}`} className={styles.card} data-testid="cobranza-esperando">
            <header className={styles.cardCab}><strong>{p.empresa}</strong><Etiqueta tono="aviso">Esperando primer pago</Etiqueta></header>
            <Monto usd={p.precio_usd} rate={datos.rate} />
            <div className={styles.acciones}>
              <button type="button" className={styles.miniPrimario} onClick={() => setPago({ p, c: null })}>Registrar pago</button>
            </div>
          </article>
        ))}
        {visibles.map(fila => {
          const { p, c } = fila
          const wa = c.saldo_usd > 0 && p.estado !== 'retirado' ? recordatorio(datos, fila) : null
          return (
            <article key={c.id} className={styles.card} data-testid={`cuota-${c.situacion}`}>
              <header className={styles.cardCab}>
                <strong>{p.empresa}</strong>
                <Etiqueta tono={SITUACION[c.situacion].tono}>{SITUACION[c.situacion].label}</Etiqueta>
                {p.estado === 'retirado' && <Etiqueta tono="neutro">Retirado</Etiqueta>}
                {sinPago(p) && <Etiqueta tono="mal">Activo sin pago</Etiqueta>}
              </header>
              <p className={styles.suave}>{periodoLabel(c.periodo)}</p>
              <div className={styles.montos}>
                <div><span className={styles.suave}>Cuota</span><Monto usd={c.monto_usd} rate={datos.rate} /></div>
                <div><span className={styles.suave}>Saldo</span><Monto usd={c.saldo_usd} rate={datos.rate} /></div>
              </div>
              {c.pagos.length > 0 && (
                <ul className={styles.pagos}>
                  {c.pagos.map(g => (
                    <li key={g.id} className={g.anulado ? styles.anulado : undefined} data-testid="pago">
                      <div>
                        <Monto usd={g.monto_usd} rate={datos.rate} />
                        <span className={styles.suave}>{[fechaCorta(g.fecha), g.metodo, g.referencia].filter(Boolean).join(' · ')}</span>
                        {g.anulado && <span className={styles.suave}>Anulado: {g.motivo_anulacion}</span>}
                      </div>
                      {!g.anulado && <button type="button" className={styles.mini} onClick={() => setAnular({ p, pago: g })}>Anular</button>}
                    </li>
                  ))}
                </ul>
              )}
              <div className={styles.acciones}>
                {c.saldo_usd > 0 && p.estado !== 'retirado' && <button type="button" className={styles.miniPrimario} onClick={() => setPago(fila)}>Registrar pago</button>}
                {wa && <a className={styles.mini} href={wa} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} aria-hidden="true" />Recordar</a>}
              </div>
            </article>
          )
        })}
      </div>

      {pago && <PagoModal datos={datos} patrocinio={pago.p} cuota={pago.c} onClose={() => setPago(null)} />}
      {anular && <AnularModal datos={datos} patrocinio={anular.p} pago={anular.pago} onClose={() => setAnular(null)} />}
    </div>
  )
}
