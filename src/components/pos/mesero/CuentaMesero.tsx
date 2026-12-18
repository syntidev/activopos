'use client'

import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ChefHat, HandCoins, MessageSquarePlus, Minus, Plus, Trash2, Undo2, UtensilsCrossed, X } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { claveLinea } from '@/lib/comanda'
import { agruparExtras, formatoMinutos } from '@/lib/pos-modo-cuentas'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { TicketItem, TicketState, TicketTotals } from '@/lib/pos'
import type { ComandaUi } from '@/components/pos/cuentas/useComanda'
import s from '@/components/pos/cuentas/ModoCaja.module.css'
import m from './Mesero.module.css'

/** Largo máximo de la nota de cocina de una línea (SaleItem.nota). */
export const NOTA_MAX = 80

interface CuentaMeseroProps {
  etiqueta:     string
  ticket:       TicketState
  totals:       TicketTotals
  rate:         number
  minutos:      number | null
  abiertaPor:   string | null
  pideCuenta:   boolean
  guardando:    boolean
  comanda:      ComandaUi
  onCantidad:   (productId: number, variantId: number | null | undefined, qty: number) => void
  onQuitar:     (productId: number, variantId: number | null | undefined) => void
  onNota:       (productId: number, variantId: number | null | undefined, nota: string) => void
  onMarchar:    () => void
  onPedirCuenta: (pide: boolean) => void
  ocupado:      boolean
  /** Checklist de rituales del negocio (el asistente); null/undefined = apagado. */
  servicio?:    ReactNode
  /** La tarjeta del asistente, arriba del total (en la tableta nunca flota sobre productos ni categorías). */
  asistente?:   ReactNode
}

const horaCorta = (iso: string): string => new Date(iso).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: false })
const subtotal = (i: TicketItem): number => Math.max(0, i.subtotal_usd - i.discount_usd)
const cantidadTexto = (i: TicketItem): string => (i.sale_mode === 'weight' ? `${i.quantity} kg` : `${i.quantity}`)

/**
 * La cuenta abierta en la tableta: líneas, cantidades y nota de cocina por plato; Marchar (la misma acción del Modo Caja) y
 * "Pedir la cuenta". Sin dinero que mover: no hay Cobrar, Separar, descuento ni anular lo marchado (eso es de la caja). El
 * total se ve, solo informativo, en $ y Bs.
 */
export function CuentaMesero(props: CuentaMeseroProps) {
  const { etiqueta, ticket, totals, rate, comanda, pideCuenta } = props
  const [notaDe, setNotaDe] = useState<string | null>(null)
  const [borradorNota, setBorradorNota] = useState('')
  const reducir = useReducedMotion()
  const vacia = ticket.items.length === 0
  const grupos = agruparExtras(ticket.items)
  /** Cantidad ya marchada de la línea: el mesero no baja de ahí (anular lo marchado es de la caja, con merma). */
  const enCocina = (i: TicketItem): number => comanda.marchado[claveLinea(i.product_id, i.variant_id)]?.q ?? 0

  const abrirNota = (i: TicketItem): void => { setNotaDe(claveLinea(i.product_id, i.variant_id)); setBorradorNota(i.nota ?? '') }
  const guardarNota = (e: FormEvent, i: TicketItem): void => {
    e.preventDefault()
    props.onNota(i.product_id, i.variant_id, borradorNota.trim().slice(0, NOTA_MAX))
    setNotaDe(null)
  }

  const meta = [
    props.minutos !== null ? `Abierta ${formatoMinutos(props.minutos)}` : null,
    props.abiertaPor,
  ].filter(Boolean).join(' · ')

  return (
    <>
      <div className={`${s.cabezaColumna} ${s.cuentaCabecera} ${m.cabecera}`}>
        <div className={s.cuentaTituloFila}>
          <h2 className={`${s.cuentaTitulo} ${m.titulo}`}><span data-testid="mesero-cuenta-titulo">{etiqueta}</span></h2>
        </div>
        <div className={s.cuentaMetaFila}>
          <span className={s.cuentaMeta}>{meta}</span>
          {props.guardando && <span className={m.guardando} role="status">Guardando…</span>}
        </div>
        {comanda.veces > 0 && comanda.ultimaAt && (
          <span className={s.cuentaMarchado} data-testid="mesero-marchado">
            <ChefHat size={14} aria-hidden="true" />Marchado {comanda.veces === 1 ? '1 vez' : `${comanda.veces} veces`} · {horaCorta(comanda.ultimaAt)}
          </span>
        )}
        {pideCuenta && (
          <span className={`${s.badgePideCuenta} ${m.pideEnCabecera}`} data-testid="mesero-cuenta-pedida"><HandCoins size={12} aria-hidden="true" />Cuenta pedida: la caja la cobra</span>
        )}
      </div>

      <div className={m.servicio}>{props.servicio}</div>

      <div className={s.scroll}>
        {vacia ? (
          <div className={s.cuentaVacia}>
            <UtensilsCrossed size={28} aria-hidden="true" />
            <strong>Cuenta sin platos</strong>
            <span>Toca un producto para agregarlo.</span>
          </div>
        ) : (
          <ul className={s.lineas} data-testid="mesero-lineas">
            {grupos.map(({ plato, extras }) => {
              const clave = claveLinea(plato.product_id, plato.variant_id)
              const marchados = enCocina(plato)
              return (
                <li key={clave} className={`${s.linea} ${s.lineaEntra} ${m.linea}`} data-testid="mesero-linea">
                  <div className={s.lineaPrincipal}>
                    <span className={s.lineaNombre}>
                      {cantidadTexto(plato)} × {plato.product_name}
                      {plato.variant_label ? <span className={s.lineaVariante}> · {plato.variant_label}</span> : null}
                      {plato.nota && notaDe !== clave ? <span className={s.lineaNota} data-testid="mesero-linea-nota">{plato.nota}</span> : null}
                      {marchados > 0 && <span className={m.enCocina}><ChefHat size={12} aria-hidden="true" />{marchados} en cocina</span>}
                    </span>
                    <span className={s.lineaPrecio}>{formatUsd(subtotal(plato))}<span className={s.lineaBs}>{formatBs(subtotal(plato) * rate)}</span></span>
                  </div>
                  {notaDe === clave ? (
                    <form className={m.notaForm} onSubmit={e => guardarNota(e, plato)} aria-label={`Nota para ${plato.product_name}`}>
                      <Input
                        value={borradorNota}
                        onChange={e => setBorradorNota(e.target.value.slice(0, NOTA_MAX))}
                        placeholder="Sin cebolla, término medio…"
                        aria-label={`Nota de cocina para ${plato.product_name}`}
                        maxLength={NOTA_MAX}
                        enterKeyHint="done"
                        autoFocus
                        data-testid="mesero-nota-campo"
                      />
                      <Button type="submit" variant="primary" size="md" data-testid="mesero-nota-guardar">Listo</Button>
                      <Button type="button" variant="ghost" size="md" aria-label="Cancelar nota" onClick={() => setNotaDe(null)}><X size={18} aria-hidden="true" /></Button>
                    </form>
                  ) : (
                    <div className={`${s.lineaControles} ${m.controles}`}>
                      {plato.sale_mode !== 'weight' && (
                        <>
                          <Button variant="secondary" size="md" aria-label={`Quitar uno de ${plato.product_name}`} onClick={() => props.onCantidad(plato.product_id, plato.variant_id, plato.quantity - 1)} disabled={plato.quantity <= Math.max(1, marchados)}><Minus size={18} aria-hidden="true" /></Button>
                          <span className={s.cantidad}>{plato.quantity}</span>
                          <Button variant="secondary" size="md" aria-label={`Agregar uno de ${plato.product_name}`} onClick={() => props.onCantidad(plato.product_id, plato.variant_id, plato.quantity + 1)}><Plus size={18} aria-hidden="true" /></Button>
                        </>
                      )}
                      <Button variant="ghost" size="md" leftIcon={<MessageSquarePlus size={18} aria-hidden="true" />} onClick={() => abrirNota(plato)} aria-label={plato.nota ? `Editar nota de ${plato.product_name}` : `Agregar nota a ${plato.product_name}`} data-testid="mesero-nota">
                        Nota
                      </Button>
                      {marchados === 0 && (
                        <Button variant="ghost" size="md" className={m.quitar} aria-label={`Eliminar ${plato.product_name}`} onClick={() => props.onQuitar(plato.product_id, plato.variant_id)}><Trash2 size={18} aria-hidden="true" /></Button>
                      )}
                    </div>
                  )}
                  {extras.map(x => (
                    <div key={claveLinea(x.product_id, x.variant_id)} className={`${s.extraLinea} ${s.lineaEntra}`}>
                      <span>+ {x.product_name}{x.variant_label ? <> · <b>{x.variant_label}</b></> : null}{x.quantity > 1 ? ` ×${cantidadTexto(x)}` : ''}</span>
                      <span className={s.extraLineaPrecio}>{formatUsd(subtotal(x))}</span>
                      {enCocina(x) === 0 ? (
                        <Button variant="ghost" size="sm" aria-label={`Quitar ${x.product_name} ${x.variant_label ?? ''}`.trim()} onClick={() => props.onQuitar(x.product_id, x.variant_id)}><X size={16} aria-hidden="true" /></Button>
                      ) : <ChefHat size={14} aria-label="En cocina" className={m.extraEnCocina} />}
                    </div>
                  ))}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {props.asistente}

      <div className={`${s.pie} ${m.pie}`}>
        <div className={`${s.totales} ${m.totales}`}>
          <span className={`${s.totalRotulo} ${m.totalRotulo}`}>Total de la cuenta</span>
          <motion.span
            key={totals.total_usd.toFixed(2)}
            className={`${s.totalUsd} ${m.totalUsd}`}
            data-testid="mesero-total"
            initial={reducir ? false : { opacity: 0.2, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
          >
            {formatUsd(totals.total_usd)}
          </motion.span>
          <span className={`${s.totalBs} ${m.totalBs}`}>{rate > 0 ? formatBs(totals.total_bs) : 'Cargando tasa…'}</span>
        </div>
        <div className={m.acciones}>
          <Button
            variant="secondary" size="lg" className={m.botonPedir}
            leftIcon={pideCuenta ? <Undo2 size={18} aria-hidden="true" /> : <HandCoins size={18} aria-hidden="true" />}
            onClick={() => props.onPedirCuenta(!pideCuenta)}
            disabled={(vacia && !pideCuenta) || props.ocupado}
            aria-pressed={pideCuenta}
            data-testid="mesero-pedir-cuenta"
          >
            {pideCuenta ? 'Deshacer' : 'Pedir la cuenta'}
          </Button>
          <Button
            variant="primary" size="lg" className={m.botonMarchar}
            leftIcon={<ChefHat size={20} aria-hidden="true" />}
            loading={comanda.ocupado}
            onClick={props.onMarchar}
            disabled={!comanda.hayPorMarchar || props.ocupado}
            aria-busy={!comanda.disponible}
            data-testid="mesero-marchar"
          >
            {/* Mientras llega el estado de la comanda no se afirma nada: "Marchar" a secas, deshabilitado. */}
            {comanda.hayPorMarchar
              ? `Marchar${comanda.platosPorMarchar > 0 ? ` ${comanda.platosPorMarchar}` : ''}`
              : vacia || !comanda.disponible ? 'Marchar' : 'En cocina'}
          </Button>
        </div>
      </div>
    </>
  )
}
