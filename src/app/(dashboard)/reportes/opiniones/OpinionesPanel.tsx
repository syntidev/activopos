'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import Link from 'next/link'
import { MessageSquareHeart, QrCode, Settings2, Star, TabletSmartphone } from 'lucide-react'
import { Campo, EmptyState } from '@/components/ui'
import { CHIP_TEXTO, OPINION_CHIPS, TURNO_TEXTO, type OpinionesResumen, type Turno } from '@/types/opinion'
import s from './opiniones.module.css'

type Datos = OpinionesResumen & { desde: string; hasta: string }

const ETIQUETA_NOTA = ['Muy mal', 'Mal', 'Normal', 'Bien', 'Excelente'] as const
const tono = (r: number): 'baja' | 'media' | 'alta' => (r <= 2 ? 'baja' : r === 3 ? 'media' : 'alta')
/** Solo el dato (custom property): el aspecto de la barra vive en opiniones.module.css. Mismo patrón que TabTema. */
const ancho = (f: number): CSSProperties => ({ '--w': `${Math.round(f * 100)}%` } as CSSProperties)
const fechaCorta = (dia: string): string => { const [, m, d] = dia.split('-'); return `${d}/${m}` }
const fechaHora = (iso: string): string =>
  new Date(iso).toLocaleString('es-VE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Caracas' })

/**
 * Panel del dueño: promedio, distribución, tendencia por día, lo que destacan los clientes y cada comentario, con filtros
 * por día, turno y quién atendió. Es dato interno para mejorar el servicio: no es un ranking ni una cuota del equipo.
 */
export function OpinionesPanel() {
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [turno, setTurno] = useState<Turno | ''>('')
  const [atendio, setAtendio] = useState('')
  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(true)

  const cargar = useCallback(async (): Promise<void> => {
    setCargando(true)
    const qs = new URLSearchParams()
    if (desde) qs.set('desde', desde)
    if (hasta) qs.set('hasta', hasta)
    if (turno) qs.set('turno', turno)
    if (atendio) qs.set('atendio', atendio)
    try {
      const res = await fetch(`/api/opiniones?${qs.toString()}`, { cache: 'no-store' })
      const j = await res.json() as Datos & { error?: string }
      if (!res.ok) throw new Error(j.error ?? 'No se pudieron cargar las opiniones')
      setDatos(j); setError('')
      if (!desde) setDesde(j.desde)
      if (!hasta) setHasta(j.hasta)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar las opiniones')
    } finally {
      setCargando(false)
    }
  }, [desde, hasta, turno, atendio])

  useEffect(() => { void cargar() }, [cargar])

  const maxDist = useMemo(() => Math.max(1, ...(datos?.distribucion ?? [0])), [datos])
  const maxChip = useMemo(() => Math.max(1, ...OPINION_CHIPS.map(c => datos?.chips[c] ?? 0)), [datos])
  const bajas = datos ? datos.distribucion[0] + datos.distribucion[1] : 0

  return (
    <div className={`${s.pagina} page-container`} data-testid="opiniones-panel">
      <header className={s.cabecera}>
        <div>
          <h1 className={s.titulo}>Opiniones de tus clientes</h1>
          <p className={s.sub}>Lo que cuentan tras pagar, por QR del ticket o en la tableta. Privado: solo lo ves tú.</p>
        </div>
        <Link href="/configuracion?tab=opinion" className={s.ajustes}>
          <Settings2 size={16} aria-hidden="true" />Ajustes
        </Link>
      </header>

      <section className={s.filtros} aria-label="Filtros">
        <Campo label="Desde" type="date" value={desde} max={hasta || undefined} onChange={e => setDesde(e.target.value)} />
        <Campo label="Hasta" type="date" value={hasta} min={desde || undefined} onChange={e => setHasta(e.target.value)} />
        <Campo as="select" label="Turno" value={turno} onChange={e => setTurno(e.target.value as Turno | '')} data-testid="opiniones-turno">
          <option value="">Todo el día</option>
          {(Object.keys(TURNO_TEXTO) as Turno[]).map(t => <option key={t} value={t}>{TURNO_TEXTO[t]}</option>)}
        </Campo>
        <Campo as="select" label="Atendió" value={atendio} onChange={e => setAtendio(e.target.value)} data-testid="opiniones-atendio">
          <option value="">Todo el equipo</option>
          {datos?.personal.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </Campo>
      </section>

      {error && <p className={s.error} role="alert">{error}</p>}

      {datos && datos.total === 0 && !cargando ? (
        <div className={s.tarjeta}>
          <EmptyState
            icon={MessageSquareHeart}
            title="Todavía no hay opiniones en este rango"
            description="Activa el QR del ticket o usa «Pásale la tableta» tras cobrar. Las opiniones aparecen aquí al momento."
          />
        </div>
      ) : datos && (
        <>
          <div className={s.grid2}>
            <section className={s.tarjeta} aria-labelledby="op-prom">
              <h2 id="op-prom" className={s.h2}>Promedio</h2>
              <div className={s.promedio}>
                <span className={s.numero} data-testid="opiniones-promedio">{datos.promedio?.toFixed(1) ?? '—'}</span>
                <span className={s.de}>de 5 · {datos.total} {datos.total === 1 ? 'opinión' : 'opiniones'}</span>
              </div>
              {bajas > 0 && <p className={s.alerta}>{bajas} con 1 o 2: revisa sus comentarios abajo.</p>}
              <ul className={s.dist}>
                {[5, 4, 3, 2, 1].map(r => {
                  const n = datos.distribucion[r - 1]
                  return (
                    <li key={r} className={s.distFila}>
                      <span className={s.distEtiqueta}>{r}<Star size={12} aria-hidden="true" /></span>
                      <span className={s.barraFondo}><span className={s.barra} data-tono={tono(r)} style={ancho(n / maxDist)} /></span>
                      <span className={s.distN}>{n}</span>
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className={s.tarjeta} aria-labelledby="op-tend">
              <h2 id="op-tend" className={s.h2}>Tendencia por día</h2>
              <div className={s.tendencia} role="img" aria-label={`Promedio diario del ${fechaCorta(datos.desde)} al ${fechaCorta(datos.hasta)}`}>
                {datos.tendencia.map(d => (
                  <span key={d.dia} className={s.col} title={d.total ? `${fechaCorta(d.dia)}: ${d.promedio} (${d.total})` : `${fechaCorta(d.dia)}: sin opiniones`}>
                    <span className={s.colBarra} data-tono={d.total ? tono(Math.round(d.promedio)) : 'vacia'} style={{ '--h': `${d.total ? (d.promedio / 5) * 100 : 4}%` } as CSSProperties} />
                  </span>
                ))}
              </div>
              <div className={s.ejes}><span>{fechaCorta(datos.desde)}</span><span>{fechaCorta(datos.hasta)}</span></div>
              <h3 className={s.h3}>Lo que más destacan</h3>
              <ul className={s.chips}>
                {OPINION_CHIPS.map(c => (
                  <li key={c} className={s.chipFila}>
                    <span>{CHIP_TEXTO[c]}</span>
                    <span className={s.barraFondo}><span className={s.barra} data-tono="marca" style={ancho(datos.chips[c] / maxChip)} /></span>
                    <span className={s.distN}>{datos.chips[c]}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className={s.tarjeta} aria-labelledby="op-com">
            <h2 id="op-com" className={s.h2}>Comentarios</h2>
            <ul className={s.lista} data-testid="opiniones-lista">
              {datos.filas.map(f => (
                <li key={f.id} className={s.fila} data-rating={f.rating}>
                  <span className={s.nota} data-tono={tono(f.rating)} aria-label={`${f.rating} de 5`}>{f.rating}</span>
                  <div className={s.filaCuerpo}>
                    <p className={s.filaTitulo}>
                      <strong>{ETIQUETA_NOTA[f.rating - 1]}</strong>
                      {f.chips.length > 0 && <span className={s.filaChips}>· {f.chips.map(c => CHIP_TEXTO[c]).join(', ')}</span>}
                    </p>
                    {f.comentario && <p className={s.comentario}>«{f.comentario}»</p>}
                    <p className={s.meta}>
                      {fechaHora(f.created_at)} · {TURNO_TEXTO[f.turno]}{f.mesa ? ` · ${f.mesa}` : ''}{f.atendio ? ` · Atendió ${f.atendio}` : ''} · {f.ticket}
                      <span className={s.origen}>{f.origen === 'tableta' ? <TabletSmartphone size={13} aria-label="En la tableta" /> : <QrCode size={13} aria-label="Por QR" />}</span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}
