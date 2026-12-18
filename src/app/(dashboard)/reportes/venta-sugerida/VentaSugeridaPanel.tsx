'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import Link from 'next/link'
import { ArrowRight, DollarSign, Percent, Settings2, ShoppingCart, Sparkles } from 'lucide-react'
import { Campo, EmptyState, KpiCard } from '@/components/ui'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { FRANJA_ETIQUETA } from '@/lib/servicio/momentos'
import type { TipoSugerencia, VentaSugeridaResumen } from '@/types/servicio'
import s from './venta-sugerida.module.css'

const TIPO_TEXTO: Record<TipoSugerencia, string> = { combina: 'Combina con…', postre: 'Postre', bebida: 'Bebida' }
/** Solo el dato (custom property): el aspecto de la barra vive en el CSS. Mismo patrón que Opiniones. */
const ancho = (f: number): CSSProperties => ({ '--w': `${Math.round(f * 100)}%` } as CSSProperties)
const pct = (x: number | null): string => (x === null ? '—' : `${Math.round(x * 100)} %`)

/**
 * Panel del dueño: cuánto de lo que sugiere el asistente se agrega, cuánto se cobra por eso y qué pares funcionan. Es dato
 * interno para afinar el servicio (no un ranking del equipo).
 */
export function VentaSugeridaPanel() {
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [datos, setDatos] = useState<VentaSugeridaResumen | null>(null)
  const [error, setError] = useState('')
  const [cargando, setCargando] = useState(true)

  const cargar = useCallback(async (): Promise<void> => {
    setCargando(true)
    const qs = new URLSearchParams()
    if (desde) qs.set('desde', desde)
    if (hasta) qs.set('hasta', hasta)
    try {
      const res = await fetch(`/api/reports/venta-sugerida?${qs.toString()}`, { cache: 'no-store' })
      const j = await res.json() as VentaSugeridaResumen & { error?: string }
      if (!res.ok) throw new Error(j.error ?? 'No se pudo cargar la venta sugerida')
      setDatos(j); setError('')
      if (!desde) setDesde(j.desde)
      if (!hasta) setHasta(j.hasta)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar la venta sugerida')
    } finally {
      setCargando(false)
    }
  }, [desde, hasta])

  useEffect(() => { void cargar() }, [cargar])

  const maxFranja = useMemo(() => Math.max(1, ...(datos?.porFranja.map(f => f.mostradas) ?? [0])), [datos])

  return (
    <div className={`${s.pagina} page-container`} data-testid="venta-sugerida-panel">
      <header className={s.cabecera}>
        <div>
          <h1 className={s.titulo}>Venta sugerida</h1>
          <p className={s.sub}>Lo que el asistente ofrece en la mesa (lo que combina, el postre, la bebida) y lo que de verdad se cobra por eso.</p>
        </div>
        <Link href="/configuracion?tab=servicio" className={s.ajustes}>
          <Settings2 size={16} aria-hidden="true" />Ajustes
        </Link>
      </header>

      <section className={s.filtros} aria-label="Filtros">
        <Campo label="Desde" type="date" value={desde} max={hasta || undefined} onChange={e => setDesde(e.target.value)} />
        <Campo label="Hasta" type="date" value={hasta} min={desde || undefined} onChange={e => setHasta(e.target.value)} />
      </section>

      {error && <p className={s.error} role="alert">{error}</p>}

      {datos && (
        <>
          <div className={s.kpis}>
            <KpiCard
              hero label="Generado por sugerencias" icon={DollarSign}
              value={formatUsd(datos.generado.usd)} valueBs={formatBs(datos.generado.bs)}
            />
            <KpiCard label="Tasa de aceptación" icon={Percent} iconVariant="success" value={pct(datos.tasa)} valueBs={`${datos.agregadas} de ${datos.mostradas} sugerencias`} />
            <KpiCard label="Agregadas y cobradas" icon={ShoppingCart} iconVariant="info" value={String(datos.generado.cobradas)} valueBs={`${datos.agregadas} ${datos.agregadas === 1 ? 'agregada' : 'agregadas'} con un toque`} />
          </div>
          <p className={s.nota} data-testid="vs-resumen" data-mostradas={datos.mostradas} data-agregadas={datos.agregadas} data-usd={datos.generado.usd}>
            «Generado» cuenta una unidad por sugerencia agregada, a su precio cobrado, solo en cuentas ya cobradas y sin devolver.
          </p>

          {datos.mostradas === 0 && !cargando ? (
            <div className={s.tarjeta}>
              <EmptyState
                icon={Sparkles}
                title="Todavía no hay sugerencias en este rango"
                description="Enciende el asistente en Configuración › Servicio. Cuando una mesa pida algo que suele ir con otro producto, lo sugerirá aquí."
              />
            </div>
          ) : (
            <div className={s.grid2}>
              <section className={s.tarjeta} aria-labelledby="vs-top">
                <h2 id="vs-top" className={s.h2}>Lo que más se agrega</h2>
                <ul className={s.lista} data-testid="vs-top">
                  {datos.top.map(t => (
                    <li key={`${t.tipo}|${t.origen ?? ''}|${t.producto}`} className={s.fila}>
                      <div className={s.filaCuerpo}>
                        <p className={s.par}>
                          {t.origen ? <>{t.origen}<ArrowRight size={14} aria-label="combina con" />{t.producto}</> : t.producto}
                        </p>
                        <p className={s.meta}>{TIPO_TEXTO[t.tipo]} · {t.agregadas} de {t.mostradas} ({pct(t.mostradas ? t.agregadas / t.mostradas : null)})</p>
                      </div>
                      <span className={s.monto}>
                        <span>{formatUsd(t.usd)}</span>
                        <span className={s.bs}>{formatBs(t.bs)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              <section className={s.tarjeta} aria-labelledby="vs-franja">
                <h2 id="vs-franja" className={s.h2}>Por tipo y franja</h2>
                <ul className={s.lista}>
                  {datos.porTipo.map(t => (
                    <li key={t.tipo} className={s.fila} data-testid={`vs-tipo-${t.tipo}`}>
                      <div className={s.filaCuerpo}>
                        <p className={s.par}>{TIPO_TEXTO[t.tipo]}</p>
                        <p className={s.meta}>{t.agregadas} de {t.mostradas} ({pct(t.mostradas ? t.agregadas / t.mostradas : null)})</p>
                      </div>
                      <span className={s.monto}>
                        <span>{formatUsd(t.usd)}</span>
                        <span className={s.bs}>{formatBs(t.bs)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <ul className={s.barras}>
                  {datos.porFranja.map(f => (
                    <li key={f.franja} className={s.barraFila}>
                      <span>{FRANJA_ETIQUETA[f.franja]}</span>
                      <span className={s.barraFondo}><span className={s.barra} style={ancho(f.mostradas / maxFranja)} /></span>
                      <span className={s.barraN}>{f.agregadas}/{f.mostradas}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}

          <section className={s.tarjeta} aria-labelledby="vs-pares">
            <h2 id="vs-pares" className={s.h2}>Pares que el asistente ve hoy</h2>
            <p className={s.sub}>De tus ventas de los últimos 60 días. Confianza: de cada 100 tickets con el primero, cuántos llevan el segundo. Fuerza (lift): cuántas veces más se pide junto que por separado.</p>
            {datos.detectados.length === 0 ? (
              <p className={s.sub}>Aún no hay pares suficientes. Con más ventas aparecen solos.</p>
            ) : (
              <ul className={s.lista} data-testid="vs-detectados">
                {datos.detectados.map(p => (
                  <li key={`${p.origen}|${p.producto}`} className={s.fila}>
                    <div className={s.filaCuerpo}>
                      <p className={s.par}>{p.origen}<ArrowRight size={14} aria-label="combina con" />{p.producto}</p>
                      <p className={s.meta}>{p.soporte} tickets juntos · fuerza {p.lift.toFixed(1)}×</p>
                    </div>
                    <span className={s.confianza}>{pct(p.confianza)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}
