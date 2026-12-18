'use client'

import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRightLeft, ChefHat, ChevronDown, HandCoins, MessageSquarePlus, Minus, Pencil, Plus, Split, Trash2, Undo2, Users, UtensilsCrossed, X } from 'lucide-react'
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
/** Largo máximo de la etiqueta de la cuenta (Sale.draft_label). */
const ETIQUETA_MAX = 20

/** Acciones del menú «Cuenta» (armar la cuenta): separar, partes iguales, mover platos y renombrar. */
export type AccionCuenta = 'separar' | 'partes' | 'mover' | 'renombrar'

interface CuentaMeseroProps {
  etiqueta:     string
  ticket:       TicketState
  totals:       TicketTotals
  rate:         number
  minutos:      number | null
  abiertaPor:   string | null
  pideCuenta:   boolean
  /** Pidió la cuenta en N partes iguales. */
  pidePartes:   number | null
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
  /** «El mesero puede dividir y mover cuentas» (Configuración): sin él no hay menú «Cuenta». */
  accionesCuenta: boolean
  /** Hay otra cuenta abierta en el salón a la que pasar platos. */
  hayOtras:     boolean
  onAccion:     (accion: Exclude<AccionCuenta, 'renombrar'>) => void
  /** Renombrar en el sitio: el título se vuelve un campo. */
  renombrando:  boolean
  errorEtiqueta: string | null
  onRenombrando: (abierto: boolean) => void
  onRenombrar:  (etiqueta: string) => void
}

const horaCorta = (iso: string): string => new Date(iso).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: false })
const subtotal = (i: TicketItem): number => Math.max(0, i.subtotal_usd - i.discount_usd)
const cantidadTexto = (i: TicketItem): string => (i.sale_mode === 'weight' ? `${i.quantity} kg` : `${i.quantity}`)

/**
 * La cuenta abierta en la tableta: líneas, cantidades y nota de cocina por plato; Marchar (la misma acción del Modo Caja) y
 * "Pedir la cuenta". Menú «Cuenta» (si el dueño lo permite): separar, partes iguales, mover platos y renombrar, con los mismos
 * endpoints de la caja. Nunca cobro, descuento ni anular lo marchado (eso es de la caja). El total se ve, solo informativo,
 * en $ y Bs.
 */
export function CuentaMesero(props: CuentaMeseroProps) {
  const { etiqueta, ticket, totals, rate, comanda, pideCuenta } = props
  const [notaDe, setNotaDe] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [borradorEtiqueta, setBorradorEtiqueta] = useState(etiqueta)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [borradorNota, setBorradorNota] = useState('')
  const reducir = useReducedMotion()
  const vacia = ticket.items.length === 0
  const grupos = agruparExtras(ticket.items)
  /** Cantidad ya marchada de la línea: el mesero no baja de ahí (anular lo marchado es de la caja, con merma). */
  const enCocina = (i: TicketItem): number => comanda.marchado[claveLinea(i.product_id, i.variant_id)]?.q ?? 0

  /** Unidades de la cuenta: separar o mover pide al menos 2 (con 1 sola, todo saldría: eso es Partes iguales o renombrar). */
  const unidades = ticket.items.reduce((a, i) => a + (i.sale_mode === 'weight' ? 1 : i.quantity), 0)

  useEffect(() => { if (props.renombrando) setBorradorEtiqueta(etiqueta) }, [props.renombrando, etiqueta])
  useEffect(() => {
    if (!menu) return
    const cerrar = (e: MouseEvent | KeyboardEvent): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('mousedown', cerrar)
    document.addEventListener('keydown', cerrar)
    return () => { document.removeEventListener('mousedown', cerrar); document.removeEventListener('keydown', cerrar) }
  }, [menu])
  const elegir = (a: AccionCuenta): void => {
    setMenu(false)
    if (a === 'renombrar') props.onRenombrando(true)
    else props.onAccion(a)
  }
  const guardarEtiqueta = (e: FormEvent): void => { e.preventDefault(); props.onRenombrar(borradorEtiqueta.trim()) }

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
          {props.renombrando ? (
            <form className={s.etiquetaForm} onSubmit={guardarEtiqueta} aria-label="Renombrar la cuenta">
              <div className={s.etiquetaFila}>
                <Input
                  value={borradorEtiqueta}
                  onChange={e => { setBorradorEtiqueta(e.target.value.slice(0, ETIQUETA_MAX)); if (props.errorEtiqueta) props.onRenombrando(true) }}
                  placeholder="Mesa 4, Ana o Para llevar"
                  aria-label="Nuevo nombre de la cuenta"
                  error={props.errorEtiqueta ?? undefined}
                  maxLength={ETIQUETA_MAX}
                  enterKeyHint="done"
                  autoFocus
                  data-testid="mesero-renombrar-campo"
                />
                <Button type="submit" variant="primary" size="md" loading={props.ocupado} data-testid="mesero-renombrar-guardar">Guardar</Button>
                <Button type="button" variant="ghost" size="md" aria-label="Cancelar" onClick={() => props.onRenombrando(false)}><X size={18} aria-hidden="true" /></Button>
              </div>
            </form>
          ) : (
            <h2 className={`${s.cuentaTitulo} ${m.titulo}`}><span data-testid="mesero-cuenta-titulo">{etiqueta}</span></h2>
          )}
          {props.accionesCuenta && !props.renombrando && (
            // Menú «Cuenta»: las acciones para armar la cuenta en un solo lugar (no botones sueltos que roben espacio).
            <div className={s.menuWrap} ref={menuRef}>
              <Button
                variant="secondary" size="md" aria-haspopup="menu" aria-expanded={menu}
                rightIcon={<ChevronDown size={16} aria-hidden="true" />}
                onClick={() => setMenu(v => !v)} disabled={props.ocupado}
                data-testid="mesero-menu-cuenta"
              >
                Cuenta
              </Button>
              {menu && (
                <div className={s.menu} role="menu" aria-label="Acciones de la cuenta">
                  {/* ui-ok: opción de menú */}
                  <button type="button" role="menuitem" className={s.menuItem} disabled={unidades < 2} onClick={() => elegir('separar')} data-testid="mesero-accion-separar">
                    Separar cuenta<Split size={16} aria-hidden="true" />
                  </button>
                  {/* ui-ok: opción de menú */}
                  <button type="button" role="menuitem" className={s.menuItem} disabled={vacia} onClick={() => elegir('partes')} data-testid="mesero-accion-partes">
                    Partes iguales<Users size={16} aria-hidden="true" />
                  </button>
                  {/* ui-ok: opción de menú */}
                  <button type="button" role="menuitem" className={s.menuItem} disabled={unidades < 2 || !props.hayOtras} onClick={() => elegir('mover')} data-testid="mesero-accion-mover">
                    Mover platos<ArrowRightLeft size={16} aria-hidden="true" />
                  </button>
                  {/* ui-ok: opción de menú */}
                  <button type="button" role="menuitem" className={s.menuItem} onClick={() => elegir('renombrar')} data-testid="mesero-accion-renombrar">
                    Renombrar<Pencil size={16} aria-hidden="true" />
                  </button>
                  {vacia
                    ? <p className={s.menuNota}>Agrega un plato para separar o repartir la cuenta</p>
                    : unidades < 2
                      ? <p className={s.menuNota}>Con un solo plato: usa Partes iguales</p>
                      : !props.hayOtras && <p className={s.menuNota}>Para mover platos abre otra cuenta primero</p>}
                </div>
              )}
            </div>
          )}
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
          <span className={`${s.badgePideCuenta} ${m.pideEnCabecera}`} data-testid="mesero-cuenta-pedida"><HandCoins size={12} aria-hidden="true" />{props.pidePartes ? `Cuenta pedida en ${props.pidePartes} partes: la caja la cobra` : 'Cuenta pedida: la caja la cobra'}</span>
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
