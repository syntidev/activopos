'use client'

import { useCallback, useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, Award, BadgeCheck, CakeSlice, HandPlatter, ListChecks, MessageSquareHeart, Receipt, Sparkles } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { EmptyState, Pestanas } from '@/components/ui'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { etiquetaSemana } from '@/lib/servicio/semana'
import type { MiTurnoDTO } from '@/types/servicio'
import { ASISTENTE_DEFECTO, quien, v } from '@/lib/servicio/asistente'
import type { Asistente } from '@/lib/servicio/asistente'
import s from './MiTurno.module.css'

const PERIODOS = [{ id: 'hoy', label: 'Hoy' }, { id: 'semana', label: 'Esta semana' }]
const coma = (x: number): string => x.toLocaleString('es-VE', { maximumFractionDigits: 1 })

/**
 * Mensaje de ánimo según lo que ya hizo: siempre en positivo, nunca comparado con nadie. En el trato del asistente. Lo
 * verificado va primero; lo marcado solo anima ("te ayuda a recordar"), nunca se presenta como un logro medido.
 */
function animo(d: MiTurnoDTO, a: Asistente): string {
  const y = d.yo
  if (y.mesas_perfectas > 0) return `${y.mesas_perfectas === 1 ? 'Una mesa perfecta' : `${y.mesas_perfectas} mesas perfectas`}: así se hace.`
  if (y.opinion.promedio !== null && y.opinion.promedio >= 4.5) return v(a, 'Tus mesas se van contentas. Sigue así.', 'Sus mesas se van contentas. Siga así.')
  if (y.sugerencias.cobradas > 0) return v(a, 'Tus sugerencias están sumando a la cuenta.', 'Sus sugerencias están sumando a la cuenta.')
  if (y.rituales.hechos > 0) return v(a, 'Tu lista va al día: que tus clientes lo noten.', 'Su lista va al día: que sus clientes lo noten.')
  return d.periodo === 'hoy' ? v(a, 'Tu turno empieza aquí: cada mesa es una oportunidad.', 'Su turno empieza aquí: cada mesa es una oportunidad.') : 'La semana apenas arranca.'
}

function Dato({ icono: Icono, titulo, valor, sub, testid, children }: {
  icono: LucideIcon; titulo: string; valor: string; sub?: string; testid: string; children?: ReactNode
}) {
  return (
    <section className={s.dato} data-testid={testid}>
      <span className={s.datoIcono} aria-hidden="true"><Icono size={20} /></span>
      <div className={s.datoCuerpo}>
        <h2 className={s.datoTitulo}>{titulo}</h2>
        <p className={s.datoValor} data-valor>{valor}</p>
        {sub && <p className={s.datoSub}>{sub}</p>}
        {children}
      </div>
    </section>
  )
}

export function MiTurno({ nombre, volver }: { nombre: string; volver: string }) {
  const [periodo, setPeriodo] = useState<MiTurnoDTO['periodo']>('hoy')
  const [datos, setDatos] = useState<MiTurnoDTO | null>(null)
  const [error, setError] = useState('')

  const cargar = useCallback(async (p: MiTurnoDTO['periodo']): Promise<void> => {
    try {
      const r = await fetch(`/api/servicio/mi-turno?periodo=${p}`, { cache: 'no-store' })
      const j = await r.json() as MiTurnoDTO & { error?: string }
      if (!r.ok) throw new Error(j.error ?? 'No se pudo cargar tu turno')
      setDatos(j); setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar tu turno')
    }
  }, [])

  useEffect(() => { void cargar(periodo) }, [cargar, periodo])

  const y = datos?.yo
  /** Quién le habla (versión del asistente que eligió el dueño): nombre y trato tú / usted. */
  const a = datos?.asistente ?? ASISTENTE_DEFECTO
  const totalRituales = y ? y.rituales.hechos + y.rituales.ahora_no : 0
  const pctRituales = y && totalRituales > 0 ? Math.round((y.rituales.hechos / totalRituales) * 100) : null
  const mios = datos?.reconocimientos.lista.filter(r => r.user_id === y?.user_id) ?? []

  return (
    <div className={s.pagina} data-testid="mi-turno">
      <header className={s.cabecera}>
        <Link href={volver} className={s.volver}><ArrowLeft size={18} aria-hidden="true" />Volver</Link>
        <div className={s.saludo}>
          <h1 className={s.titulo}>Mi turno</h1>
          <p className={s.sub}>{v(a, 'Hola', 'Buen día')}, {nombre}. {datos ? animo(datos, a) : v(a, 'Así va tu servicio.', 'Así va su servicio.')}</p>
        </div>
      </header>

      <Pestanas items={PERIODOS} valor={periodo} onChange={id => setPeriodo(id === 'semana' ? 'semana' : 'hoy')} ariaLabel="Periodo" />

      {error && <p className={s.error} role="alert">{error}</p>}

      {y && (
        <>
          <section aria-labelledby="mt-verificado-t" data-testid="mt-verificado">
            <h2 id="mt-verificado-t" className={s.logrosTitulo}><BadgeCheck size={18} aria-hidden="true" />Verificado</h2>
            <p className={s.sub}>{v(a, 'Lo que confirman tus clientes y lo que se cobra. El ranking y los reconocimientos usan solo esto.', 'Lo que confirman sus clientes y lo que se cobra. El ranking y los reconocimientos usan solo esto.')}</p>
          </section>
          <div className={s.grid} data-testid="mi-turno-datos" data-user={y.user_id}>
            <Dato
              icono={MessageSquareHeart} titulo={v(a, 'Opinión de tus mesas', 'Opinión de sus mesas')} testid="mt-opinion"
              valor={y.opinion.promedio === null ? '—' : `${coma(y.opinion.promedio)} de 5`}
              sub={y.opinion.cantidad === 0 ? 'Aún sin opiniones en este periodo.' : `${y.opinion.cantidad} ${y.opinion.cantidad === 1 ? 'opinión privada' : 'opiniones privadas'} de ${v(a, 'tus', 'sus')} clientes`}
            />
            <Dato
              icono={BadgeCheck} titulo={v(a, 'Confirmado por tus clientes', 'Confirmado por sus clientes')} testid="mt-confirmados"
              valor={String(y.verificado.confirmados)}
              sub={y.verificado.confirmados + y.verificado.negados === 0
                ? v(a, 'Al opinar, tu cliente confirma si le ofreciste postre, si pasaste a preguntar…', 'Al opinar, su cliente confirma si le ofreció postre, si pasó a preguntar…')
                : `${y.verificado.confirmados === 1 ? 'ritual confirmado' : 'rituales confirmados'}${y.verificado.negados > 0 ? ` · ${y.verificado.negados} que no ${y.verificado.negados === 1 ? 'notó' : 'notaron'}` : ''}`}
            />
            <Dato
              icono={HandPlatter} titulo="Sugerencias cobradas" testid="mt-sugerencias"
              valor={String(y.sugerencias.cobradas)}
              sub={y.sugerencias.mostradas === 0 ? `Cuando ${quien(a)} sugiera algo, ${v(a, 'agrégalo', 'agréguelo')} con un toque.` : `de ${y.sugerencias.mostradas} que ${v(a, 'te', 'le')} sugirió ${quien(a)}: el producto está en la venta cobrada`}
            >
              <p className={s.monto} data-usd={y.sugerencias.generado.usd}>
                <span>{formatUsd(y.sugerencias.generado.usd)}</span>
                <span className={s.bs}>{formatBs(y.sugerencias.generado.bs)}</span>
                <span className={s.montoNota}>{v(a, 'cobrados por tus sugerencias', 'cobrados por sus sugerencias')}</span>
              </p>
            </Dato>
            <Dato
              icono={CakeSlice} titulo="Postres vendidos" testid="mt-postres"
              valor={String(y.postres)} sub={`${y.postres === 1 ? 'mesa' : 'mesas'} con postre en la cuenta cobrada${y.bebidas > 0 ? ` · ${y.bebidas} con bebida` : ''}`}
            />
            <Dato
              icono={Receipt} titulo="Ticket promedio" testid="mt-ticket"
              valor={y.ticket ? formatUsd(y.ticket.usd) : '—'}
              sub={`${y.mesas} ${y.mesas === 1 ? 'mesa atendida' : 'mesas atendidas'}`}
            >
              {y.ticket && <p className={s.bsLinea}>{formatBs(y.ticket.bs)}</p>}
            </Dato>
            <Dato
              icono={Sparkles} titulo="Mesas perfectas" testid="mt-perfectas"
              valor={String(y.mesas_perfectas)} sub="Opinión de 4 o más y algo que el cliente confirmó o se cobró"
            />
          </div>

          <section aria-labelledby="mt-marcado-t" data-testid="mt-marcado">
            <h2 id="mt-marcado-t" className={s.logrosTitulo}><ListChecks size={18} aria-hidden="true" />{v(a, 'Marcado por ti', 'Marcado por usted')}</h2>
            <p className={s.sub}>{v(a, 'Tu lista personal: te ayuda a recordar. Es informativa y no suma en el ranking.', 'Su lista personal: le ayuda a recordar. Es informativa y no suma en el ranking.')}</p>
          </section>
          <div className={s.grid}>
            <Dato
              icono={ListChecks} titulo="Rituales marcados «Hecho»" testid="mt-rituales"
              valor={String(y.rituales.hechos)}
              sub={totalRituales === 0 ? v(a, 'Marca los rituales en el checklist de cada mesa.', 'Marque los rituales en el checklist de cada mesa.') : `${pctRituales} % de lo que ${quien(a)} ${v(a, 'te', 'le')} recordó${y.rituales.ahora_no > 0 ? ` · ${y.rituales.ahora_no} para después` : ''}`}
            >
              {pctRituales !== null && (
                <span className={s.medidor} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pctRituales} aria-label="Rituales marcados">
                  <span className={s.medidorLleno} data-pct={pctRituales} style={{ '--pct': `${pctRituales}%` } as CSSProperties} />
                </span>
              )}
            </Dato>
          </div>
        </>
      )}

      {datos && datos.reconocimientos.visibles && (
        <section className={s.logros} aria-labelledby="mt-logros" data-testid="mt-reconocimientos">
          <h2 id="mt-logros" className={s.logrosTitulo}>
            <Award size={18} aria-hidden="true" />Reconocimientos · semana del {etiquetaSemana(datos.reconocimientos.semana)}
          </h2>
          {mios.length > 0 && (
            <p className={s.tuyo}>{v(a, '¡Te ganaste', '¡Se ganó')} {mios.length === 1 ? 'un reconocimiento' : `${mios.length} reconocimientos`}! {mios.map(r => r.detalle).filter(Boolean).join(' · ')}</p>
          )}
          {datos.reconocimientos.lista.length === 0 ? (
            <EmptyState icon={Award} title="Esta semana se definen los próximos" description="Mejor servicio, más postres vendidos y mesa perfecta: salen solos de lo verificado (la opinión y las confirmaciones de los clientes y lo cobrado), nunca de lo marcado." />
          ) : (
            <ul className={s.logrosLista}>
              {datos.reconocimientos.lista.map(r => (
                <li key={`${r.tipo}:${r.user_id}`} className={s.logro} data-mio={r.user_id === y?.user_id ? '1' : '0'} data-tipo={r.tipo}>
                  <span className={s.logroTitulo}>{r.titulo}</span>
                  <span className={s.logroNombre}>{r.nombre}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
