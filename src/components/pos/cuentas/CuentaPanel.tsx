'use client'

import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Minus, MoreHorizontal, Pencil, Plus, Trash2, UtensilsCrossed, X } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { agruparExtras, formatoMinutos, tipoServicio } from '@/lib/pos-modo-cuentas'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { TicketItem, TicketState, TicketTotals } from '@/lib/pos'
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
  /** Acciones del POS de siempre que siguen disponibles en este modo (cliente, descuento, cargo, crédito, imprimir cuenta). */
  acciones:      ReadonlyArray<{ texto: string; onClick: () => void; deshabilitada?: boolean }>
}

const subtotal = (i: TicketItem): number => Math.max(0, i.subtotal_usd - i.discount_usd)
const cantidadTexto = (i: TicketItem): string => (i.sale_mode === 'weight' ? `${i.quantity} kg` : `${i.quantity}`)
const clave = (i: TicketItem): string => `${i.product_id}-${i.variant_id ?? 'x'}`

export function CuentaPanel(props: CuentaPanelProps) {
  const { ticket, totals, rate, etiqueta, minutos, usuario, editando, errorEtiqueta, cobroBloqueado } = props
  const [borrador, setBorrador] = useState(etiqueta ?? '')
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const reducir = useReducedMotion()
  const vacia = ticket.items.length === 0
  const grupos = agruparExtras(ticket.items)

  useEffect(() => { if (editando) { setBorrador(etiqueta ?? ''); requestAnimationFrame(() => inputRef.current?.focus()) } }, [editando, etiqueta])

  useEffect(() => {
    if (!menu) return
    const cerrar = (e: MouseEvent | KeyboardEvent): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false)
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
      <div className={s.cuentaCabecera}>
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
            <div className={s.menuWrap} ref={menuRef}>
              <Button variant="secondary" size="sm" rightIcon={<MoreHorizontal size={16} aria-hidden="true" />} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(m => !m)}>
                Mover · Dividir
              </Button>
              {menu && (
                <div className={s.menu} role="menu">
                  {/* ui-ok: opción de menú */}
                  <button type="button" role="menuitem" className={s.menuItem} onClick={() => { setMenu(false); props.onEditar(true) }}>Mover / renombrar etiqueta</button>
                  {/* ui-ok: opción de menú (deshabilitada: dividir un borrador del POS aún no existe en el código) */}
                  <button type="button" role="menuitem" className={s.menuItem} disabled aria-disabled="true">Dividir cuenta <span className={s.pronto}>Próximamente</span></button>
                  {props.acciones.map(a => (
                    // ui-ok: opción de menú
                    <button key={a.texto} type="button" role="menuitem" className={s.menuItem} disabled={a.deshabilitada} onClick={() => { setMenu(false); a.onClick() }}>{a.texto}</button>
                  ))}
                  {/* ui-ok: opción de menú */}
                  <button type="button" role="menuitem" className={`${s.menuItem} ${s.menuItemPeligro}`} onClick={() => { setMenu(false); props.onAnular() }}>Anular cuenta</button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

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
          <span className={s.totalBs}>En bolívares {formatBs(totals.total_bs)}</span>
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
