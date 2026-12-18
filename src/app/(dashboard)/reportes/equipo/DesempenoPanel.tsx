'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Award, BadgeCheck, ChevronLeft, ChevronRight, Download, MessageSquareHeart, Settings2, Users } from 'lucide-react'
import { Button, Campo, EmptyState, KpiCard } from '@/components/ui'
import { shiftDateKey } from '@/lib/business-day'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { esDia, etiquetaSemana } from '@/lib/servicio/semana'
import type { DesempenoEquipoDTO, MetricasPersona } from '@/types/servicio'
import s from './equipo.module.css'

const ROL: Record<string, string> = { admin: 'Administrador', super_admin: 'Administrador', cashier: 'Cajero', mesero: 'Mesero' }
const coma = (x: number): string => x.toLocaleString('es-VE', { maximumFractionDigits: 1 })

function totales(personas: MetricasPersona[]) {
  const op = personas.reduce((a, p) => a + p.opinion.cantidad, 0)
  const sumaOp = personas.reduce((a, p) => a + (p.opinion.promedio ?? 0) * p.opinion.cantidad, 0)
  const si = personas.reduce((a, p) => a + p.verificado.confirmados, 0)
  return {
    si, respondidas: si + personas.reduce((a, p) => a + p.verificado.negados, 0), op, promedio: op > 0 ? sumaOp / op : null,
    usd: personas.reduce((a, p) => a + p.sugerencias.generado.usd, 0),
    bs: personas.reduce((a, p) => a + p.sugerencias.generado.bs, 0),
  }
}

/**
 * Panel del dueño: desempeño del servicio por persona y semana (lunes a domingo), con sus reconocimientos y exportable a
 * CSV para el incentivo del personal. Solo datos internos y, para el ranking, SOLO lo verificable: opinión privada, rituales
 * que el cliente confirmó, venta sugerida cobrada y postres vendidos. Lo marcado por el equipo («Hecho») se ve aparte,
 * informativo. Nunca Google.
 */
export function DesempenoPanel({ semanaInicial }: { semanaInicial: string | null }) {
  const [dia, setDia] = useState(esDia(semanaInicial) ? semanaInicial : '')
  const [datos, setDatos] = useState<DesempenoEquipoDTO | null>(null)
  const [error, setError] = useState('')

  const cargar = useCallback(async (d: string): Promise<void> => {
    try {
      const r = await fetch(`/api/reports/servicio-equipo${d ? `?semana=${d}` : ''}`, { cache: 'no-store' })
      const j = await r.json() as DesempenoEquipoDTO & { error?: string }
      if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar el desempeño')
      setDatos(j); setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el desempeño')
    }
  }, [])

  useEffect(() => { void cargar(dia) }, [cargar, dia])

  const t = datos ? totales(datos.personas) : null
  const mover = (dias: number): void => { if (datos) setDia(shiftDateKey(datos.semana, dias)) }

  return (
    <div className={`${s.pagina} page-container`} data-testid="desempeno-panel">
      <header className={s.cabecera}>
        <div>
          <h1 className={s.titulo}>Desempeño del servicio</h1>
          <p className={s.sub}>Equipo, por persona y semana. El ranking, los reconocimientos y el CSV de incentivos usan solo lo verificado: la opinión privada y las confirmaciones de los clientes, la venta sugerida cobrada y los postres vendidos. Lo marcado «Hecho» por cada persona se ve aparte, informativo. Nunca usa reseñas de Google.</p>
        </div>
        <Link href="/configuracion?tab=servicio" className={s.ajustes}><Settings2 size={16} aria-hidden="true" />Ajustes</Link>
      </header>

      <section className={s.filtros} aria-label="Semana">
        <Button variant="secondary" aria-label="Semana anterior" onClick={() => mover(-7)} disabled={!datos}><ChevronLeft size={18} aria-hidden="true" /></Button>
        <Campo label={datos ? `Semana del ${etiquetaSemana(datos.semana)}` : 'Semana'} type="date" value={dia || datos?.semana || ''} onChange={e => setDia(e.target.value)} data-testid="desempeno-semana" />
        <Button variant="secondary" aria-label="Semana siguiente" onClick={() => mover(7)} disabled={!datos}><ChevronRight size={18} aria-hidden="true" /></Button>
        {datos && (
          <a className={s.exportar} href={`/api/reports/servicio-equipo?semana=${datos.semana}&formato=csv`} download data-testid="desempeno-exportar">
            <Download size={16} aria-hidden="true" />Exportar CSV
          </a>
        )}
      </section>

      {error && <p className={s.error} role="alert">{error}</p>}

      {datos && t && (
        <>
          <div className={s.kpis}>
            <KpiCard hero label="Generado por venta sugerida" icon={Award} value={formatUsd(t.usd)} valueBs={formatBs(t.bs)} />
            <KpiCard label="Confirmado por los clientes" icon={BadgeCheck} iconVariant="success" value={t.respondidas > 0 ? `${Math.round((t.si / t.respondidas) * 100)} %` : '—'} valueBs={`${t.si} de ${t.respondidas} respuestas`} />
            <KpiCard label="Opinión interna" icon={MessageSquareHeart} iconVariant="info" value={t.promedio === null ? '—' : `${coma(t.promedio)} de 5`} valueBs={`${t.op} ${t.op === 1 ? 'opinión' : 'opiniones'}`} />
          </div>

          <section className={s.tarjeta} aria-labelledby="eq-logros" data-testid="desempeno-reconocimientos">
            <h2 id="eq-logros" className={s.h2}><Award size={18} aria-hidden="true" />Reconocimientos de la semana</h2>
            {datos.reconocimientos.length === 0 ? (
              <p className={s.sub}>Aún nadie en esta semana. Salen solos y solo de lo verificado: mejor opinión privada (con el mínimo de opiniones de Ajustes), más mesas con postre vendido y mesas perfectas (opinión de 4 o más y algo que el cliente confirmó o se cobró).</p>
            ) : (
              <ul className={s.logros}>
                {datos.reconocimientos.map(r => (
                  <li key={`${r.tipo}:${r.user_id}`} className={s.logro} data-tipo={r.tipo} data-user={r.user_id}>
                    <span className={s.logroTitulo}>{r.titulo}</span>
                    <span className={s.logroNombre}>{r.nombre}</span>
                    {r.detalle && <span className={s.meta}>{r.detalle}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {datos.personas.length === 0 ? (
            <div className={s.tarjeta}>
              <EmptyState icon={Users} title="Sin actividad de servicio esta semana" description="Cuando el equipo trabaje cuentas en el Modo Caja o en la tableta del mesero, aquí verás a cada persona." />
            </div>
          ) : (
            <ul className={s.personas} data-testid="desempeno-personas">
              {datos.personas.map(p => {
                const ritu = p.rituales.hechos + p.rituales.ahora_no
                const resp = p.verificado.confirmados + p.verificado.negados
                return (
                  <li key={p.user_id} className={s.persona} data-user={p.user_id}>
                    <div className={s.personaCab}>
                      <p className={s.nombre}>{p.nombre}</p>
                      <span className={s.meta}>{ROL[p.rol] ?? p.rol}</span>
                    </div>
                    <p className={s.meta}>Verificado</p>
                    <dl className={s.metricas} data-grupo="verificado">
                      <div><dt>Opinión de sus mesas</dt><dd data-k="opinion">{p.opinion.promedio === null ? '—' : `${coma(p.opinion.promedio)} (${p.opinion.cantidad})`}</dd></div>
                      <div><dt>Confirmado por clientes</dt><dd data-k="confirmados">{p.verificado.confirmados}{resp > 0 ? ` de ${resp}` : ''}</dd></div>
                      <div><dt>Sugerencias cobradas</dt><dd data-k="cobradas">{p.sugerencias.cobradas} de {p.sugerencias.mostradas}</dd></div>
                      <div><dt>Generado</dt><dd>{formatUsd(p.sugerencias.generado.usd)}<span className={s.bs}>{formatBs(p.sugerencias.generado.bs)}</span></dd></div>
                      <div><dt>Postres vendidos</dt><dd data-k="postres">{p.postres}</dd></div>
                      <div><dt>Bebidas vendidas</dt><dd data-k="bebidas">{p.bebidas}</dd></div>
                      <div><dt>Mesas perfectas</dt><dd data-k="perfectas">{p.mesas_perfectas}</dd></div>
                      <div><dt>Mesas atendidas</dt><dd data-k="mesas">{p.mesas}</dd></div>
                      <div><dt>Ticket promedio</dt><dd>{p.ticket ? <>{formatUsd(p.ticket.usd)}<span className={s.bs}>{formatBs(p.ticket.bs)}</span></> : '—'}</dd></div>
                    </dl>
                    <p className={s.meta}>Marcado por la persona (informativo, sin ranking)</p>
                    <dl className={s.metricas} data-grupo="marcado">
                      <div><dt>Rituales «Hecho»</dt><dd data-k="rituales">{p.rituales.hechos}{ritu > 0 ? ` de ${ritu}` : ''}</dd></div>
                      <div><dt>Sugerencias agregadas</dt><dd data-k="agregadas">{p.sugerencias.agregadas}</dd></div>
                    </dl>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
