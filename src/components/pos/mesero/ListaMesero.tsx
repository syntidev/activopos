'use client'

import type { ReactNode } from 'react'
import { Clock, HandCoins, Plus, Tablet } from 'lucide-react'
import { Button } from '@/components/ui'
import { calcularTotales } from '@/lib/pos'
import { edadFila, formatoMinutos, minutosDesde } from '@/lib/pos-modo-cuentas'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { CuentaSalon } from './useCuentasMesero'
import s from '@/components/pos/cuentas/ModoCaja.module.css'
import m from './Mesero.module.css'

export type FiltroMesero = 'mias' | 'todas'

interface ListaMeseroProps {
  cuentas:    CuentaSalon[]
  usuarioId:  number
  filtro:     FiltroMesero
  onFiltro:   (f: FiltroMesero) => void
  selId:      string | null
  ahora:      Date
  cargando:   boolean
  onCuenta:   (id: string) => void
  onNueva:    () => void
  /** Campo «Mesa o nombre…» (NuevaCuenta) debajo de "+ Nueva"; null = cerrado. */
  formNueva:  ReactNode
}

/**
 * Cuentas abiertas del salón en la tableta: las mismas de "Cuentas de hoy" de la caja. Filtro "Mis cuentas / Todas", la que
 * pidió la cuenta arriba y luego la más vieja. Sin cobradas ni montos de caja: eso es de la cajera.
 */
export function ListaMesero(props: ListaMeseroProps) {
  const { cuentas, usuarioId, filtro, ahora } = props
  const mias = cuentas.filter(c => c.abiertaPor?.id === usuarioId)
  const visibles = (filtro === 'mias' ? mias : cuentas)
    .map(c => {
      const minutos = minutosDesde(c.creada ?? ahora, ahora)
      return { c, minutos, tot: calcularTotales(c.ticket), platos: c.ticket.items.length }
    })
    .sort((a, b) => Number(!!b.c.pideCuenta) - Number(!!a.c.pideCuenta) || b.minutos - a.minutos)

  const segmentos: { id: FiltroMesero; texto: string; n: number }[] = [
    { id: 'mias', texto: 'Mis cuentas', n: mias.length },
    { id: 'todas', texto: 'Todas', n: cuentas.length },
  ]

  return (
    <>
      <div className={s.cabezaColumna}>
        <div className={s.columnaCabecera}>
          <h2 className={s.columnaTitulo}>Cuentas</h2>
          <Button
            variant="primary" size="md" leftIcon={<Plus size={18} aria-hidden="true" />} onClick={props.onNueva}
            className={props.formNueva !== null ? s.nuevaActiva : undefined}
            aria-expanded={props.formNueva !== null}
            data-testid="mesero-nueva"
          >
            Nueva
          </Button>
        </div>
        {props.formNueva}
        <div className={s.cuentasFiltros}>
          <div className={`${s.segmentos} ${m.segmentos2}`} role="group" aria-label="Filtrar cuentas">
            {segmentos.map(g => (
              // ui-ok: segmento de filtro con conteo (mismo control segmentado de la caja)
              <button key={g.id} type="button" className={s.segmento} aria-pressed={filtro === g.id} onClick={() => props.onFiltro(g.id)} data-testid={`mesero-filtro-${g.id}`}>
                <span className={s.segmentoNum}>{g.n}</span>
                <span className={s.segmentoTexto}>{g.texto}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={s.scroll}>
        <section className={s.seccion} aria-label="Cuentas abiertas">
          {props.cargando && cuentas.length === 0 ? (
            <p className={s.vacio}>Cargando cuentas…</p>
          ) : visibles.length === 0 ? (
            <p className={s.vacio}>
              {filtro === 'mias' && cuentas.length > 0
                ? 'No tienes cuentas abiertas. Toca «Todas» para ver las del salón.'
                : 'Sin cuentas abiertas. Toca «Nueva» y escribe la mesa o el nombre.'}
            </p>
          ) : (
            <ul className={s.lista} data-testid="mesero-cuentas">
              {visibles.map(({ c, minutos, tot, platos }) => (
                <li key={c.id}>
                  {/* ui-ok: fila de lista seleccionable (cuenta abierta, misma fila de la caja) */}
                  <button
                    type="button"
                    className={s.fila}
                    data-edad={edadFila(platos, minutos)}
                    data-pide={c.pideCuenta ? '1' : undefined}
                    data-testid="mesero-cuenta-fila"
                    aria-current={props.selId === c.id ? 'true' : undefined}
                    onClick={() => props.onCuenta(c.id)}
                  >
                    <span className={s.filaEtiqueta}>
                      {c.abiertaPor?.rol === 'mesero' && <Tablet size={14} className={s.filaTableta} aria-hidden="true" />}
                      {c.etiqueta}
                    </span>
                    <span className={s.filaTotal}>{formatUsd(tot.total_usd)}</span>
                    <span className={s.filaDetalle} title={c.abiertaPor?.nombre}>
                      {platos} {platos === 1 ? 'plato' : 'platos'} ·
                      <span className={s.filaTiempo}><Clock size={14} aria-hidden="true" />{formatoMinutos(minutos)}</span>
                      {filtro === 'todas' && c.abiertaPor && c.abiertaPor.id !== usuarioId ? <span className={m.filaQuien}>· {c.abiertaPor.nombre}</span> : null}
                    </span>
                    <span className={s.filaBs}>{formatBs(tot.total_bs)}</span>
                    {c.pideCuenta && <span className={s.badgePideCuenta}><HandCoins size={12} aria-hidden="true" />Cuenta pedida</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}
