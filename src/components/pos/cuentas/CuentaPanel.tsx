'use client'

import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ChefHat, ChevronDown, Minus, MoreHorizontal, Pencil, Plus, Printer, Trash2, UtensilsCrossed, X } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { agruparExtras, formatoMinutos, tipoServicio } from '@/lib/pos-modo-cuentas'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { TicketItem, TicketState, TicketTotals } from '@/lib/pos'
import type { ComandaUi } from './useComanda'
import s from './ModoCaja.module.css'

export const ETIQUETA_MAX = 20
export const SUGERENCIAS_ETIQUETA = ['Para llevar'] as const

interface CuentaPanelProps {
  ticket:        TicketState
  totals:        TicketTotals
  rate:          number
  /** null = la cuenta todavía no tiene etiqueta puesta por una persona. */
  etiqueta:      string | null
  minutos:       number | null
  usuario:       string
  editando:      boolean
  errorEtiqueta: string | null
  cobroBloqueado: boolean
  onEditar:      (abierto: boolean) => void
  onGuardarEtiqueta: (etiqueta: string) => void
  onEnEspera:    () => void
  onCobrar:      () => void
  onCantidad:    (productId: number, variantId: number | null | undefined, qty: number) => void
  onQuitar:      (productId: number, variantId: number | null | undefined) => void
  onAnular:      () => void
  /** Acciones del POS de siempre que siguen disponibles en este modo (cliente, descuento, cargo, crédito), en ⋯. */
  acciones:      ReadonlyArray<{ texto: string; onClick: () => void; deshabilitada?: boolean }>
  /** Marchar / imprimir cuenta / reimprimir comanda (useComanda). */
  comanda:       ComandaUi
  onMarchar:     () => void
  /** Abre "Separar cuenta" (elegir qué sale y qué se queda). */
  onDividir:     () => void
  /** Checklist de rituales del negocio (el asistente); null/undefined = apagado. */
  servicio?:     ReactNode
}

type Menu = 'imprimir' | 'mas' | null
const horaCorta = (iso: string): string => new Date(iso).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: false })

const subtotal = (i: TicketItem): number => Math.max(0, i.subtotal_usd - i.discount_usd)
const cantidadTexto = (i: TicketItem): string => (i.sale_mode === 'weight' ? `${i.quantity} kg` : `${i.quantity}`)
const clave = (i: TicketItem): string => `${i.product_id}-${i.variant_id ?? 'x'}`

export function CuentaPanel(props: CuentaPanelProps) {
  const { ticket, totals, rate, etiqueta, minutos, usuario, editando, errorEtiqueta, cobroBloqueado, comanda } = props
  const [borrador, setBorrador] = useState(etiqueta ?? '')
  const [menu, setMenu] = useState<Menu>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const reducir = useReducedMotion()
  const vacia = ticket.items.length === 0
  const grupos = agruparExtras(ticket.items)

  useEffect(() => { if (editando) { setBorrador(etiqueta ?? ''); requestAnimationFrame(() => inputRef.current?.focus()) } }, [editando, etiqueta])

  useEffect(() => {
    if (!menu) return
    const cerrar = (e: MouseEvent | KeyboardEvent): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(null)
    }
    document.addEventListener('mousedown', cerrar)
    document.addEventListener('keydown', cerrar)
    return () => { document.removeEventListener('mousedown', cerrar); document.removeEventListener('keydown', cerrar) }
  }, [menu])

  const guardar = (e: FormEvent): void => { e.preventDefault(); props.onGuardarEtiqueta(borrador) }

  const meta = minutos === null || (etiqueta === null && vacia)
    ? `Cuenta nueva · ${usuario}`
    : `Abierta ${formatoMinutos(minutos)} · ${usuario} · ${tipoServicio(etiqueta ?? '')}`

  return (
    <>
      <div className={`${s.cabezaColumna} ${s.cuentaCabecera}`}>
        <div className={s.cuentaTituloFila}>
          {editando ? (
            <form className={s.etiquetaForm} onSubmit={guardar} aria-label="Etiqueta de la cuenta">
              <div className={s.etiquetaFila}>
                <Input
                  ref={inputRef}
                  value={borrador}
                  onChange={e => setBorrador(e.target.value.slice(0, ETIQUETA_MAX))}
                  placeholder="Mesa 4, Ana o Para llevar"
                  aria-label="Etiqueta de la cuenta"
                  error={errorEtiqueta ?? undefined}
                  maxLength={ETIQUETA_MAX}
                  data-testid="cuenta-etiqueta"
                />
                <Button type="submit" variant="primary" size="sm">Guardar</Button>
                {etiqueta !== null && (
                  <Button type="button" variant="ghost" size="sm" aria-label="Cancelar" onClick={() => props.onEditar(false)}><X size={18} aria-hidden="true" /></Button>
                )}
              </div>
              <div className={s.sugerencias}>
                {SUGERENCIAS_ETIQUETA.map(t => (
                  // ui-ok: atajo de etiqueta frecuente
                  <button key={t} type="button" className={s.chip} onClick={() => props.onGuardarEtiqueta(t)}>{t}</button>
                ))}
              </div>
            </form>
          ) : (
            <h2 className={`${s.cuentaTitulo}${etiqueta === null ? ` ${s.cuentaTituloSinNombre}` : ''}`}>
              {/* ui-ok: el título de la cuenta es editable al tocarlo */}
              <button type="button" className={s.cuentaTituloBoton} onClick={() => props.onEditar(true)} aria-label={`Editar etiqueta: ${etiqueta ?? 'sin etiqueta'}`}>
                <span data-testid="cuenta-titulo">{etiqueta ?? 'Sin etiqueta'}</span>
                <Pencil size={16} aria-hidden="true" className={s.lapiz} />
              </button>
            </h2>
          )}
        </div>
        <div className={s.cuentaMetaFila}>
          <span className={s.cuentaMeta} data-testid="cuenta-meta">{meta}</span>
          {!editando && (
            // Barra de acciones de la cuenta: el ÚNICO lugar de sus acciones (Carlos, 2026-12-15). Cerrar = Cobrar o En espera.
            <div className={s.accionesCuenta} ref={menuRef} data-testid="cuenta-barra">
              {comanda.hayPorMarchar && (
                <Button
                  variant="secondary" size="sm" className={s.botonMarchar}
                  leftIcon={<ChefHat size={16} aria-hidden="true" />}
                  loading={comanda.ocupado}
                  onClick={() => { setMenu(null); props.onMarchar() }}
                  data-testid="cuenta-marchar"
                >
                  Marchar{comanda.platosPorMarchar > 0 ? ` ${comanda.platosPorMarchar}` : ''}
                </Button>
              )}
              <div className={s.menuWrap}>
                <Button
                  variant="secondary" size="sm" aria-label="Imprimir" aria-haspopup="menu" aria-expanded={menu === 'imprimir'}
                  rightIcon={<ChevronDown size={14} aria-hidden="true" />}
                  onClick={() => setMenu(m => (m === 'imprimir' ? null : 'imprimir'))}
                  data-testid="cuenta-imprimir"
                >
                  <Printer size={16} aria-hidden="true" />
                </Button>
                {menu === 'imprimir' && (
                  <div className={s.menu} role="menu" aria-label="Imprimir">
                    {/* ui-ok: opción de menú */}
                    <button type="button" role="menuitem" className={s.menuItem} disabled={vacia || comanda.ocupado} onClick={() => { setMenu(null); void comanda.imprimirCuenta() }}>Cuenta para el cliente</button>
                    {/* ui-ok: opción de menú */}
                    <button type="button" role="menuitem" className={s.menuItem} disabled={!comanda.puedeReimprimir} onClick={() => { setMenu(null); void comanda.reimprimirComanda() }}>Reimprimir última comanda</button>
                  </div>
                )}
              </div>
              <div className={s.menuWrap}>
                <Button variant="secondary" size="sm" aria-label="Más acciones" aria-haspopup="menu" aria-expanded={menu === 'mas'} onClick={() => setMenu(m => (m === 'mas' ? null : 'mas'))} data-testid="cuenta-mas">
                  <MoreHorizontal size={18} aria-hidden="true" />
                </Button>
                {menu === 'mas' && (
                  <div className={s.menu} role="menu" aria-label="Más acciones">
                    {/* ui-ok: opción de menú */}
                    <button type="button" role="menuitem" className={s.menuItem} onClick={() => { setMenu(null); props.onEditar(true) }}>Mover / renombrar</button>
                    {/* ui-ok: opción de menú */}
                    <button type="button" role="menuitem" className={s.menuItem} disabled={vacia} onClick={() => { setMenu(null); props.onDividir() }} data-testid="cuenta-dividir">Dividir cuenta</button>
                    {props.acciones.map(a => (
                      // ui-ok: opción de menú
                      <button key={a.texto} type="button" role="menuitem" className={s.menuItem} disabled={a.deshabilitada} onClick={() => { setMenu(null); a.onClick() }}>{a.texto}</button>
                    ))}
                    {vacia && <p className={s.menuNota} data-testid="cuenta-mas-nota">Agrega un plato para usar estas opciones</p>}
                    <hr className={s.menuSeparador} />
                    {/* ui-ok: opción de menú */}
                    <button type="button" role="menuitem" className={`${s.menuItem} ${s.menuItemPeligro}`} onClick={() => { setMenu(null); props.onAnular() }}>Anular cuenta</button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {comanda.veces > 0 && comanda.ultimaAt && (
          <span className={s.cuentaMarchado} data-testid="cuenta-marchado">
            <ChefHat size={14} aria-hidden="true" />Marchado {comanda.veces === 1 ? '1 vez' : `${comanda.veces} veces`} · {horaCorta(comanda.ultimaAt)}
          </span>
        )}
      </div>

      {props.servicio}

      <div className={s.scroll}>
        {vacia ? (
          <div className={s.cuentaVacia}>
            <UtensilsCrossed size={28} aria-hidden="true" />
            <strong>Cuenta sin platos</strong>
            <span>Busca o toca un producto para empezar.</span>
          </div>
        ) : (
          <ul className={s.lineas} data-testid="cuenta-lineas">
            {grupos.map(({ plato, extras }) => (
              <li key={clave(plato)} className={`${s.linea} ${s.lineaEntra}`} data-testid="cuenta-linea">
                <div className={s.lineaPrincipal}>
                  <span className={s.lineaNombre}>
                    {cantidadTexto(plato)} × {plato.product_name}
                    {plato.variant_label ? <span className={s.lineaVariante}> · {plato.variant_label}</span> : null}
                    {plato.nota ? <span className={s.lineaNota} data-testid="cuenta-linea-nota">{plato.nota}</span> : null}
                  </span>
                  <span className={s.lineaPrecio}>{formatUsd(subtotal(plato))}<span className={s.lineaBs}>{formatBs(subtotal(plato) * rate)}</span></span>
                </div>
                <div className={s.lineaControles}>
                  {plato.sale_mode !== 'weight' && (
                    <>
                      <Button variant="ghost" size="sm" aria-label={`Quitar uno de ${plato.product_name}`} onClick={() => props.onCantidad(plato.product_id, plato.variant_id, plato.quantity - 1)} disabled={plato.quantity <= 1}><Minus size={16} aria-hidden="true" /></Button>
                      <span className={s.cantidad}>{plato.quantity}</span>
                      <Button variant="ghost" size="sm" aria-label={`Agregar uno de ${plato.product_name}`} onClick={() => props.onCantidad(plato.product_id, plato.variant_id, plato.quantity + 1)}><Plus size={16} aria-hidden="true" /></Button>
                    </>
                  )}
                  <Button variant="ghost" size="sm" aria-label={`Eliminar ${plato.product_name}`} onClick={() => props.onQuitar(plato.product_id, plato.variant_id)}><Trash2 size={16} aria-hidden="true" /></Button>
                </div>
                {extras.map(x => (
                  <div key={clave(x)} className={`${s.extraLinea} ${s.lineaEntra}`} data-testid="cuenta-extra">
                    <span>+ {x.product_name}{x.variant_label ? <> · <b>{x.variant_label}</b></> : null}{x.quantity > 1 ? ` ×${cantidadTexto(x)}` : ''}</span>
                    <span className={s.extraLineaPrecio}>{formatUsd(subtotal(x))}</span>
                    <Button variant="ghost" size="sm" aria-label={`Quitar ${x.product_name} ${x.variant_label ?? ''}`.trim()} onClick={() => props.onQuitar(x.product_id, x.variant_id)}><X size={16} aria-hidden="true" /></Button>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className={s.pie}>
        <div className={s.totales}>
          <span className={s.totalRotulo}>Total</span>
          {/* El total entra suave cuando cambia (la clave remonta el nodo); sin animación con movimiento reducido. */}
          <motion.span
            key={totals.total_usd.toFixed(2)}
            className={s.totalUsd}
            data-testid="cuenta-total"
            initial={reducir ? false : { opacity: 0.2, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          >
            {formatUsd(totals.total_usd)}
          </motion.span>
          <span className={s.totalBs}>{rate > 0 ? `En bolívares ${formatBs(totals.total_bs)}` : 'Cargando tasa…'}</span>
        </div>
        <div className={s.acciones}>
          <Button variant="secondary" size="lg" className={s.botonEspera} onClick={props.onEnEspera} disabled={vacia && etiqueta === null}>En espera</Button>
          <Button variant="success" size="lg" className={s.botonCobrar} onClick={props.onCobrar} disabled={vacia || cobroBloqueado} data-testid="cuenta-cobrar">
            Cobrar {formatUsd(totals.total_usd)}
          </Button>
        </div>
      </div>
    </>
  )
}
