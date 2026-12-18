'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle, Clock, Globe, HandCoins, Plus, Search, Tablet } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { plano } from '@/lib/catalog-deportes'
import { formatBs, formatUsd } from '@/lib/restaurante'
import { formatoMinutos } from '@/lib/pos-modo-cuentas'
import type { PedidoPorCobrar, VentaCobrada } from '@/types/pos-cuentas'
import type { CuentaFila, Seleccion } from './tipos'
import s from './ModoCaja.module.css'

type Filtro = 'todas' | 'abiertas' | 'por_cobrar' | 'cobradas'

interface CuentasListaProps {
  cuentas:        CuentaFila[]
  porCobrar:      PedidoPorCobrar[]
  cobradas:       VentaCobrada[]
  cobradoTotal:   { usd: number; bs: number }
  /** Etiqueta de la cuenta que originó cada venta cobrada (id de venta → etiqueta), si se conoce. */
  etiquetasCobradas: Readonly<Record<number, string>>
  seleccion:      Seleccion
  onCuenta:       (id: string) => void
  onPedido:       (id: number) => void
  onNueva:        () => void
  /** Campo «Mesa o nombre…» de "+ Nueva" (NuevaCuenta), debajo del botón; null = cerrado. */
  formNueva:      ReactNode
  /** Cuenta recién creada: se resalta un instante y se trae a la vista. */
  resaltada:      string | null
}

/** Varias palabras = Y; sin tildes ni mayúsculas (convención de búsqueda híbrida de CLAUDE.md). */
function coincide(campos: ReadonlyArray<string | null | undefined>, q: string): boolean {
  const palabras = plano(q).split(/\s+/).filter(Boolean).slice(0, 5)
  if (palabras.length === 0) return true
  const texto = plano(campos.filter(Boolean).join(' '))
  return palabras.every(p => texto.includes(p.replace(/^#/, '')))
}

export function CuentasLista({ cuentas, porCobrar, cobradas, cobradoTotal, etiquetasCobradas, seleccion, onCuenta, onPedido, onNueva, formNueva, resaltada }: CuentasListaProps) {
  const [q, setQ] = useState('')
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const listaRef = useRef<HTMLUListElement | null>(null)

  // La cuenta nueva queda en su lugar del orden por antigüedad (la más vieja arriba: alerta de 1 h); se trae a la vista.
  useEffect(() => {
    if (!resaltada) return
    listaRef.current?.querySelector<HTMLElement>(`[data-cuenta-id="${CSS.escape(resaltada)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [resaltada])

  const abiertas = useMemo(() => cuentas.filter(c => coincide([c.etiqueta], q)), [cuentas, q])
  const pendientes = useMemo(() => porCobrar.filter(p => coincide([p.order_number, p.cliente, 'web'], q)), [porCobrar, q])
  const pagadas = useMemo(() => cobradas.filter(v => coincide([v.ticket, v.cliente, etiquetasCobradas[v.id]], q)), [cobradas, q, etiquetasCobradas])

  const ver = (f: Filtro): boolean => filtro === 'todas' || filtro === f
  const chips: { id: Filtro; texto: string; n: number }[] = [
    { id: 'abiertas', texto: 'Abiertas', n: cuentas.length },
    { id: 'por_cobrar', texto: 'Por cobrar', n: porCobrar.length },
    { id: 'cobradas', texto: 'Cobradas', n: cobradas.length },
  ]

  return (
    <>
      <div className={s.cabezaColumna}>
      <div className={s.columnaCabecera}>
        <h2 className={s.columnaTitulo}>Cuentas de hoy</h2>
        {/* Con el campo abierto, "+ Nueva" queda activo (no abre un segundo campo: lleva al que ya está). */}
        <Button
          variant="primary" size="sm" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={onNueva}
          className={formNueva !== null ? s.nuevaActiva : undefined}
          title="Nueva cuenta (tecla N)" aria-keyshortcuts="N" aria-expanded={formNueva !== null}
          data-activo={formNueva !== null ? '1' : undefined} data-testid="cuentas-nueva"
        >
          Nueva
        </Button>
      </div>
      {formNueva}
      <div className={s.cuentasFiltros}>
        <Input
          type="search"
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Mesa, nombre o #"
          aria-label="Buscar cuenta por mesa, nombre o número"
          leftIcon={<Search size={18} aria-hidden="true" />}
          maxLength={60}
        />
        <div className={s.segmentos} role="group" aria-label="Filtrar cuentas">
          {chips.map(c => (
            // ui-ok: segmento de filtro con conteo (la librería no tiene control segmentado conmutable)
            <button key={c.id} type="button" className={s.segmento} aria-pressed={filtro === c.id} onClick={() => setFiltro(f => (f === c.id ? 'todas' : c.id))}>
              <span className={s.segmentoNum}>{c.n}</span>
              <span className={s.segmentoTexto}>{c.texto}</span>
            </button>
          ))}
        </div>
      </div>
      </div>

      <div className={s.scroll} data-testid="cuentas-scroll">
        {ver('abiertas') && (
          <section className={s.seccion} aria-label="Cuentas abiertas">
            <h3 className={s.seccionTitulo}>Abiertas</h3>
            {abiertas.length === 0 ? (
              <p className={s.vacio}>{cuentas.length === 0 ? 'Sin cuentas abiertas. Las que pongas en espera aparecen aquí.' : 'Ninguna coincide con la búsqueda.'}</p>
            ) : (
              <ul ref={listaRef} className={s.lista} data-testid="cuentas-abiertas">
                {abiertas.map(c => (
                  <li key={c.id}>
                    {/* ui-ok: fila de lista seleccionable (cuenta abierta) */}
                    <button
                      type="button"
                      className={s.fila}
                      data-edad={c.edad}
                      data-cuenta-id={c.id}
                      data-nueva={resaltada === c.id ? '1' : undefined}
                      data-testid="cuenta-fila"
                      data-pide={c.pideCuenta ? '1' : undefined}
                      aria-current={seleccion.tipo === 'cuenta' && seleccion.id === c.id ? 'true' : undefined}
                      onClick={() => onCuenta(c.id)}
                    >
                      <span className={s.filaEtiqueta} data-parte="nombre">
                        {c.tableta && <Tablet size={14} className={s.filaTableta} aria-label={`Abierta en tableta por ${c.usuario}`} data-testid="cuenta-tableta" />}
                        {c.etiqueta}
                      </span>
                      <span className={s.filaTotal}>{formatUsd(c.total_usd)}</span>
                      <span className={s.filaDetalle} data-parte="detalle" title={c.usuario}>
                        {c.platos} {c.platos === 1 ? 'plato' : 'platos'} ·
                        <span className={s.filaTiempo}><Clock size={14} aria-hidden="true" />{formatoMinutos(c.minutos)}</span>
                        {c.tableta && <span className={s.filaMesero}>· {c.usuario}</span>}
                      </span>
                      <span className={s.filaBs}>{formatBs(c.total_bs)}</span>
                      {c.pideCuenta && (
                        <span className={s.badgePideCuenta} data-testid="cuenta-pide"><HandCoins size={12} aria-hidden="true" />Pide la cuenta{c.pidePartes ? ` · ${c.pidePartes} partes` : ''}</span>
                      )}
                      {c.edad === 'rojo' && (
                        <span className={s.alertaVieja} data-testid="cuenta-alerta"><AlertTriangle size={12} aria-hidden="true" />Sin cobrar hace más de 1 h</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {ver('por_cobrar') && (pendientes.length > 0 || filtro === 'por_cobrar') && (
          <section className={s.seccion} aria-label="Por cobrar">
            <h3 className={s.seccionTitulo}>Por cobrar · pedidos web</h3>
            {pendientes.length === 0 ? <p className={s.vacio}>No hay pedidos web esperando pago.</p> : (
              <ul className={s.lista} data-testid="cuentas-por-cobrar">
                {pendientes.map(p => (
                  <li key={p.id}>
                    {/* ui-ok: fila de lista seleccionable (pedido web por validar) */}
                    <button
                      type="button"
                      className={`${s.fila} ${s.filaPorCobrar}`}
                      aria-current={seleccion.tipo === 'pedido' && seleccion.id === p.id ? 'true' : undefined}
                      onClick={() => onPedido(p.id)}
                    >
                      <span className={s.filaEtiqueta}>#{p.order_number}{p.cliente ? ` · ${p.cliente}` : ''}</span>
                      <span className={s.filaTotal}>{formatUsd(p.total_usd)}</span>
                      <span className={s.filaDetalle}><Globe size={13} aria-hidden="true" /> Validar pago móvil · {p.platos} {p.platos === 1 ? 'plato' : 'platos'}</span>
                      <span className={s.filaBs}>{formatBs(p.total_bs)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {ver('cobradas') && (
          <section className={s.seccion} aria-label="Cobradas hoy">
            <h3 className={s.seccionTitulo}>
              <span>Cobradas hoy</span>
              <strong data-testid="cobradas-total">{formatUsd(cobradoTotal.usd)} · {formatBs(cobradoTotal.bs)}</strong>
            </h3>
            {pagadas.length === 0 ? <p className={s.vacio}>Aún no hay cobros en esta caja.</p> : (
              <ul className={s.lista} data-testid="cuentas-cobradas">
                {pagadas.map(v => {
                  const etiqueta = etiquetasCobradas[v.id] ?? v.cliente
                  return (
                    <li key={v.id} className={s.filaCobrada}>
                      <span className={s.cobradaNombre}><b>#{v.ticket}</b>{etiqueta ? ` · ${etiqueta}` : ''}</span>
                      <span className={s.cobradaMonto}><b>{formatUsd(v.total_usd)}</b> · {v.metodo}<span className={s.lineaBs}>{formatBs(v.total_bs)}</span></span>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )}
      </div>
    </>
  )
}
