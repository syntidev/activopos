'use client'

import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Minus, Plus, Receipt, SquarePlus, Users } from 'lucide-react'
import { Button, Input, Pestanas } from '@/components/ui'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { AccionesSeparar, LineaSeparable, RepartoSalida } from '@/types/separar-cuenta'
import s from './SepararCuenta.module.css'

/**
 * Separar cuenta: dos columnas, "Se queda" | "Sale" (en teléfono, dos pestañas con contador). Tocar una línea la pasa entera
 * al otro lado; con más de una unidad, el stepper mueve de a una; por peso, la cantidad que sale se escribe en kg.
 * No sabe si la cuenta es un borrador del POS o una mesa: recibe líneas genéricas y avisa con lo que sale (id → cantidad).
 */

interface Props {
  lineas:            LineaSeparable[]
  rate:              number
  acciones:          AccionesSeparar
  ocupado?:          boolean
  /** Etiqueta propuesta para "Pasar a cuenta nueva". */
  etiquetaSugerida?: string
}

type Lado = 'queda' | 'sale'
type Paso = 'elegir' | 'nueva' | 'otra'

const ETIQUETA_MAX = 20
const r3 = (n: number): number => Math.round(n * 1000) / 1000
const cantidadTexto = (l: LineaSeparable, q: number): string => (l.por_peso ? `${r3(q)} kg` : `${r3(q)}`)
const sePuedePartir = (l: LineaSeparable): boolean => !l.entera && (l.por_peso || (l.cantidad > 1 && Number.isInteger(l.cantidad)))

export function SepararCuenta({ lineas, rate, acciones, ocupado = false, etiquetaSugerida = '' }: Props) {
  const [salida, setSalida] = useState<RepartoSalida>({})
  const [pestana, setPestana] = useState<Lado>('queda')
  const [paso, setPaso] = useState<Paso>('elegir')
  const [etiqueta, setEtiqueta] = useState(etiquetaSugerida.slice(0, ETIQUETA_MAX))
  const [errorEtiqueta, setErrorEtiqueta] = useState<string | null>(null)

  const enLado = (l: LineaSeparable, lado: Lado): number => {
    const sale = salida[l.id] ?? 0
    return lado === 'sale' ? sale : r3(l.cantidad - sale)
  }
  const fijar = (l: LineaSeparable, sale: number): void => {
    const q = Math.min(l.cantidad, Math.max(0, r3(sale)))
    setSalida(prev => {
      const next = { ...prev }
      if (q > 0) next[l.id] = q
      else delete next[l.id]
      return next
    })
    setPaso('elegir')
  }

  const resumen = useMemo(() => {
    let usdQueda = 0, usdSale = 0, nQueda = 0, nSale = 0
    for (const l of lineas) {
      const sale = salida[l.id] ?? 0
      const queda = r3(l.cantidad - sale)
      usdSale += sale * l.precio_usd
      usdQueda += queda * l.precio_usd
      if (sale > 0) nSale++
      if (queda > 0) nQueda++
    }
    return { usdQueda: Math.round(usdQueda * 100) / 100, usdSale: Math.round(usdSale * 100) / 100, nQueda, nSale }
  }, [lineas, salida])

  const aviso = resumen.nSale === 0
    ? 'Toca lo que sale de la cuenta.'
    : resumen.nQueda === 0
      ? 'Si sale todo, no es separar: para pasar la cuenta entera usa Mover.'
      : null
  const listo = aviso === null && !ocupado
  const reparto = (): RepartoSalida => ({ ...salida })

  const confirmarNueva = (e: FormEvent): void => {
    e.preventDefault()
    const t = etiqueta.trim()
    if (!t) { setErrorEtiqueta('Ponle una etiqueta: «Mesa 4 · Ana».'); return }
    acciones.nueva?.(reparto(), t)
  }

  const columna = (lado: Lado) => {
    const visibles = lineas.filter(l => enLado(l, lado) > 0)
    const titulo = lado === 'queda' ? 'Se queda' : 'Sale'
    const usd = lado === 'queda' ? resumen.usdQueda : resumen.usdSale
    return (
      <section className={s.columna} data-lado={lado} data-activa={pestana === lado ? '1' : '0'} aria-label={titulo} data-testid={`separar-${lado}`}>
        <header className={s.columnaCabecera}>
          <h3 className={s.columnaTitulo}>{titulo}</h3>
          <span className={s.columnaTotal} data-testid={`separar-total-${lado}`}>
            {formatUsd(usd)}<span className={s.bs}>{formatBs(usd * rate)}</span>
          </span>
        </header>
        {visibles.length === 0 ? (
          <p className={s.vacia}>{lado === 'sale' ? 'Nada todavía. Toca una línea de «Se queda».' : 'No queda nada en la cuenta.'}</p>
        ) : (
          <ul className={s.lineas}>
            {visibles.map(l => {
              const q = enLado(l, lado)
              const otro = l.cantidad - q
              const sub = Math.round(q * l.precio_usd * 100) / 100
              const Flecha = lado === 'queda' ? ArrowRight : ArrowLeft
              return (
                <li key={l.id} className={s.linea} data-testid="separar-linea" data-id={l.id}>
                  {/* ui-ok: la línea entera es el botón que la pasa al otro lado */}
                  <button
                    type="button" className={s.lineaBoton} disabled={ocupado}
                    onClick={() => fijar(l, lado === 'queda' ? l.cantidad : 0)}
                    aria-label={`Pasar ${cantidadTexto(l, q)} de ${l.nombre} a ${lado === 'queda' ? 'Sale' : 'Se queda'}`}
                  >
                    <span className={s.lineaTexto}>
                      <span className={s.lineaNombre}>{cantidadTexto(l, q)} × {l.nombre}</span>
                      {l.detalle ? <span className={s.lineaDetalle}>{l.detalle}</span> : null}
                    </span>
                    <span className={s.lineaPrecio}>{formatUsd(sub)}<span className={s.bs}>{formatBs(sub * rate)}</span></span>
                    <Flecha size={18} aria-hidden="true" className={s.flecha} />
                  </button>
                  {sePuedePartir(l) && !l.por_peso && (
                    <div className={s.stepper}>
                      <Button variant="ghost" size="sm" aria-label={`Pasar uno de ${l.nombre} a ${lado === 'queda' ? 'Sale' : 'Se queda'}`} disabled={ocupado || q <= 0}
                        onClick={() => fijar(l, lado === 'queda' ? (salida[l.id] ?? 0) + 1 : (salida[l.id] ?? 0) - 1)}>
                        <Minus size={16} aria-hidden="true" />
                      </Button>
                      <span className={s.cantidad} aria-label={`${q} en ${titulo}`}>{q}</span>
                      <Button variant="ghost" size="sm" aria-label={`Traer uno de ${l.nombre} a ${titulo}`} disabled={ocupado || otro <= 0}
                        onClick={() => fijar(l, lado === 'queda' ? (salida[l.id] ?? 0) - 1 : (salida[l.id] ?? 0) + 1)}>
                        <Plus size={16} aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                  {sePuedePartir(l) && l.por_peso && lado === 'sale' && (
                    <div className={s.peso}>
                      <Input
                        type="number" inputMode="decimal" step="0.001" min="0.001" max={l.cantidad}
                        aria-label={`Kilos de ${l.nombre} que salen`} value={String(q)} disabled={ocupado}
                        onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) fijar(l, v) }}
                      />
                      <span className={s.pesoUnidad}>kg de {r3(l.cantidad)}</span>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    )
  }

  return (
    <div className={s.raiz} data-testid="separar-cuenta">
      <div className={s.pestanas}>
        <Pestanas
          ariaLabel="Lados de la cuenta"
          valor={pestana}
          onChange={id => setPestana(id === 'sale' ? 'sale' : 'queda')}
          items={[{ id: 'queda', label: `Se queda (${resumen.nQueda})` }, { id: 'sale', label: `Sale (${resumen.nSale})` }]}
        />
      </div>
      <div className={s.columnas}>
        {columna('queda')}
        {columna('sale')}
      </div>

      <footer className={s.pie}>
        {aviso && <p className={s.aviso} role="status">{aviso}</p>}
        {paso === 'nueva' && acciones.nueva && (
          <form className={s.form} onSubmit={confirmarNueva} aria-label="Cuenta nueva">
            <Input
              value={etiqueta} maxLength={ETIQUETA_MAX} placeholder="Mesa 4 · Ana" aria-label="Etiqueta de la cuenta nueva"
              onChange={e => { setEtiqueta(e.target.value.slice(0, ETIQUETA_MAX)); setErrorEtiqueta(null) }}
              error={errorEtiqueta ?? undefined} autoFocus data-testid="separar-etiqueta"
            />
            <Button type="submit" variant="primary" disabled={!listo} loading={ocupado}>Crear cuenta</Button>
          </form>
        )}
        {paso === 'otra' && acciones.otra && (
          acciones.otra.cuentas.length === 0
            ? <p className={s.aviso}>No hay otra cuenta abierta. Usa «Pasar a cuenta nueva».</p>
            : (
              <ul className={s.destinos} aria-label="Cuentas abiertas">
                {acciones.otra.cuentas.map(c => (
                  <li key={c.id}>
                    <Button variant="secondary" className={s.destino} disabled={!listo} onClick={() => acciones.otra?.elegir(reparto(), c)}>{c.etiqueta}</Button>
                  </li>
                ))}
              </ul>
            )
        )}
        <div className={s.acciones}>
          {acciones.otra && (
            <Button variant="secondary" leftIcon={<Users size={16} aria-hidden="true" />} disabled={!listo} aria-expanded={paso === 'otra'}
              onClick={() => setPaso(p => (p === 'otra' ? 'elegir' : 'otra'))} data-testid="separar-otra">
              Pasar a otra cuenta abierta
            </Button>
          )}
          {acciones.nueva && (
            <Button variant="secondary" leftIcon={<SquarePlus size={16} aria-hidden="true" />} disabled={!listo} aria-expanded={paso === 'nueva'}
              onClick={() => setPaso(p => (p === 'nueva' ? 'elegir' : 'nueva'))} data-testid="separar-nueva">
              Pasar a cuenta nueva
            </Button>
          )}
          {acciones.cobrar && (
            <Button variant="success" leftIcon={<Receipt size={16} aria-hidden="true" />} disabled={!listo} loading={ocupado && paso === 'elegir'}
              onClick={() => acciones.cobrar?.(reparto())} data-testid="separar-cobrar">
              Cobrar ahora {formatUsd(resumen.usdSale)}
            </Button>
          )}
        </div>
      </footer>
    </div>
  )
}
