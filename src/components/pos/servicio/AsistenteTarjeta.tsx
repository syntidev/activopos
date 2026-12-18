'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AnimationEvent, CSSProperties, ReactNode } from 'react'
import { BellOff, Check, ConciergeBell, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { cardPrice, toPOSProduct } from '@/lib/pos-products'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { ProductForPOS } from '@/lib/pos'
import type { PriceMode } from '@/lib/pricing'
import type { Tip } from '@/lib/servicio/motor'
import { aQuien, nombreVisible } from '@/lib/servicio/asistente'
import type { Asistente } from '@/lib/servicio/asistente'
import { ubicarAviso } from './ubicarAviso'
import type { LugarAviso } from './ubicarAviso'
import a from './Asistente.module.css'

interface AsistenteTarjetaProps {
  tip:       Tip | null
  /** Quién habla: nombre en la cabecera y en las etiquetas de accesibilidad. */
  asistente: Asistente
  rate:      number
  /** Modo de precio de la cuenta (BCV / Divisa): el precio sugerido es el mismo que tendrá la línea. */
  mode:      PriceMode
  /** Pantalla que lo muestra. Todas usan el mismo aviso flotante arriba a la derecha; 'vista' = la muestra de
   *  Configuración: en su lugar, sin animación, sin recogerse y sin acciones. */
  donde:     'mesero' | 'caja' | 'pos' | 'pedidos' | 'vista'
  onHecho:   (tip: Tip) => void
  onAhoraNo: (tip: Tip) => void
  /** Suma el producto sugerido a la cuenta (la misma acción que tocar su tarjeta). Sin él no hay botón "Agregar". */
  onAgregar?: (producto: ProductForPOS, tip: Tip) => void
  /** Apaga al asistente para este usuario (se vuelve a encender en la barra de la tableta o en Configuración › Servicio). */
  onApagar:  () => void
}

/** Sin tocarlo, el aviso se recoge en la píldora a los 12 s (el tip sigue vivo: la píldora lo vuelve a abrir). */
const RECOGER_MS = 12_000
/** Con el teclado abierto (poca altura) el aviso no cabe sin tapar: solo la píldora. Igual que Mesero.module.css. */
const POCA_ALTURA = 520
/** Además de reaccionar a cada cambio de la pantalla, la posición se revisa cada tanto (p. ej. una transición CSS que mueve Marchar). */
const REVISAR_MS = 600

/** `inert` (aún sin tipo en React 18): la muestra no recibe foco ni toques. */
const inerte = (el: HTMLDivElement | null): void => { el?.setAttribute('inert', '') }

/** Cómo se va lo que deja de verse: el aviso hacia la derecha (Hecho / Ahora no / cerrar) o encogiéndose hacia la píldora
 *  (se recoge); la píldora, achicándose. Las animaciones son CSS (Asistente.module.css): corren aunque el reloj de la página
 *  esté detenido o simulado, y el movimiento reducido las cambia por opacidad. */
type Salida = 'salir' | 'recoger' | 'irse'
/** Si el navegador no avisa el fin de la animación (pestaña oculta), la pieza que sale se quita igual. */
const SALIDA_MAX_MS = 700

/**
 * El aviso del asistente (tips de servicio): una tarjeta flotante arriba a la derecha, la misma en /mesero, Modo Caja, POS
 * clásico y Pedidos. Entra con un resorte corto y un brillo que recorre su borde dos veces; si nadie la toca en 12 s se
 * recoge en una píldora (ícono + avisos pendientes) que la vuelve a abrir. Nunca tapa Marchar, Cobrar, Pedir la cuenta,
 * Enviar a cocina, el buscador ni el total (ver ubicarAviso). No es un diálogo: no roba el foco ni bloquea la pantalla.
 */
export function AsistenteTarjeta(props: AsistenteTarjetaProps) {
  if (props.donde === 'vista') {
    return (
      <div className={`${a.ancla} ${a.enVista}`} ref={inerte}>
        {props.tip && <TarjetaAviso {...props} tip={props.tip} muestra />}
      </div>
    )
  }
  return <AvisoFlotante {...props} />
}

interface Lugar { aviso: LugarAviso | null; pildora: LugarAviso; medido: boolean }
interface Pieza { id: string; tipo: 'aviso' | 'pildora'; tip: Tip; lugar: LugarAviso }
interface Saliente extends Pieza { modo: Salida }

const estilo = (l: LugarAviso): CSSProperties => ({ top: l.top, right: l.right })

function AvisoFlotante(props: AsistenteTarjetaProps) {
  const { tip, asistente, donde } = props
  const [recogido, setRecogido] = useState(false)
  const [toques, setToques] = useState(0)
  const [lugar, setLugar] = useState<Lugar>({ aviso: null, pildora: { top: 0, right: 0 }, medido: false })
  const [salientes, setSalientes] = useState<Saliente[]>([])
  const avisoRef = useRef<HTMLDivElement>(null)
  const pildoraRef = useRef<HTMLDivElement>(null)
  // Última medida del aviso abierto: con la píldora a la vista se sigue sabiendo si el aviso cabría.
  const medida = useRef({ ancho: 0, alto: 220 })
  const previa = useRef<Pieza | null>(null)
  const clave = tip?.clave ?? null

  // Un aviso nuevo entra abierto (es la señal); si no cabe (teclado abierto), la píldora late una vez.
  useEffect(() => { setRecogido(false) }, [clave])

  const ubicar = useCallback((): void => {
    const av = avisoRef.current
    if (av) medida.current = { ancho: av.offsetWidth, alto: av.offsetHeight }
    const vw = window.innerWidth
    const ancho = medida.current.ancho || Math.min(340, vw - 24)
    const ignorar = [avisoRef.current, pildoraRef.current]
    const aviso = window.innerHeight <= POCA_ALTURA ? null : ubicarAviso({ ancho, alto: medida.current.alto, ignorar })
    const pi = pildoraRef.current
    const pildora = ubicarAviso({ ancho: pi?.offsetWidth ?? 72, alto: pi?.offsetHeight ?? 48, ignorar }) ?? ubicarAviso({ ancho: 72, alto: 0, ignorar }) ?? { top: 0, right: 0 }
    const igual = (x: LugarAviso | null, y: LugarAviso | null): boolean => x?.top === y?.top && x?.right === y?.right
    setLugar(prev => (prev.medido && igual(prev.aviso, aviso) && igual(prev.pildora, pildora) ? prev : { aviso, pildora, medido: true }))
  }, [])

  useLayoutEffect(() => { if (tip) ubicar() }, [tip, recogido, ubicar])
  useEffect(() => {
    if (!tip) return
    // Cuando la pantalla cambia (se abre la cuenta, aparece Marchar, sale un toast) se reubica en el mismo cuadro, antes de
    // pintar: nunca queda un instante encima de algo protegido. Varios cambios seguidos se reúnen en una sola medida.
    let pendiente = false
    const pronto = (): void => {
      if (pendiente) return
      pendiente = true
      queueMicrotask(() => { pendiente = false; ubicar() })
    }
    const vigia = new MutationObserver(pronto)
    vigia.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'disabled'] })
    window.addEventListener('resize', ubicar)
    const t = setInterval(ubicar, REVISAR_MS)
    return () => { vigia.disconnect(); window.removeEventListener('resize', ubicar); clearInterval(t) }
  }, [tip, ubicar])

  const abierto = !!tip && !recogido && lugar.aviso !== null
  // Lo que se ve ahora (hasta la primera medida, nada: sin un parpadeo de píldora antes del aviso).
  const actual: Pieza | null = !tip || !lugar.medido ? null
    : abierto && lugar.aviso ? { id: `aviso-${tip.clave}`, tipo: 'aviso', tip, lugar: lugar.aviso }
    : { id: 'pildora', tipo: 'pildora', tip, lugar: lugar.pildora }

  // Lo que deja de verse no desaparece de golpe: queda como "saliente" mientras corre su animación de salida.
  useLayoutEffect(() => {
    const antes = previa.current
    previa.current = actual
    if (!antes || antes.id === actual?.id) return
    const modo: Salida = antes.tipo === 'pildora' ? 'irse'
      : actual?.tipo === 'pildora' && actual.tip.clave === antes.tip.clave ? 'recoger' : 'salir'
    setSalientes(prev => [...prev.filter(x => x.id !== antes.id), { ...antes, modo }])
  })
  const quitar = useCallback((id: string): void => setSalientes(prev => prev.filter(x => x.id !== id)), [])
  useEffect(() => {
    if (salientes.length === 0) return
    const t = setTimeout(() => setSalientes([]), SALIDA_MAX_MS)
    return () => clearTimeout(t)
  }, [salientes])

  // Sin ninguna acción sobre el aviso en 12 s, se recoge. Cualquier toque, foco o tecla dentro reinicia la cuenta.
  useEffect(() => {
    if (!abierto) return
    const t = setTimeout(() => setRecogido(true), RECOGER_MS)
    return () => clearTimeout(t)
  }, [abierto, clave, toques])

  const marcar = (): void => setToques(n => n + 1)
  const fin = (id: string) => (e: AnimationEvent<HTMLDivElement>): void => { if (e.target === e.currentTarget) quitar(id) }

  return (
    <div className={a.capa} aria-live="polite" data-donde={donde} data-estado={!tip ? 'vacio' : abierto ? 'abierto' : 'pildora'} data-testid="antonio-capa">
      {salientes.map(x => (
        <div
          key={`sale-${x.id}`}
          className={x.tipo === 'aviso' ? a.aviso : a.pildoraLugar}
          style={estilo(x.lugar)}
          data-sale={x.modo}
          aria-hidden="true"
          ref={inerte}
          onAnimationEnd={fin(x.id)}
        >
          {x.tipo === 'aviso'
            ? <TarjetaAviso {...props} tip={x.tip} muestra={false} eco />
            : <span className={a.pildora}><ConciergeBell size={20} aria-hidden="true" /><span className={a.pildoraCuenta}>1</span></span>}
        </div>
      ))}
      {actual?.tipo === 'aviso' && (
        <div
          key={actual.id}
          ref={avisoRef}
          className={a.aviso}
          style={estilo(actual.lugar)}
          onPointerDown={marcar}
          onFocus={marcar}
          onKeyDown={marcar}
        >
          <TarjetaAviso {...props} tip={actual.tip} muestra={false} />
        </div>
      )}
      {actual?.tipo === 'pildora' && (
        <div key="pildora" ref={pildoraRef} className={a.pildoraLugar} style={estilo(actual.lugar)}>
          {/* ui-ok: píldora flotante del asistente (vuelve a abrir el aviso); su forma no existe en ui/ */}
          <button
            type="button"
            className={a.pildora}
            onClick={() => {
              // Con el teclado abierto el aviso no cabe: soltar el foco lo cierra en la tableta y el aviso entra al haber lugar.
              if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
              setRecogido(false)
              marcar()
            }}
            aria-label={`Ver el aviso de ${nombreVisible(asistente)}: ${actual.tip.etiqueta}`}
            data-testid="antonio-pildora"
          >
            <span key={actual.tip.clave} className={a.pildoraLate} aria-hidden="true" />
            <ConciergeBell size={20} aria-hidden="true" />
            {/* El motor entrega un aviso a la vez: hay 1 pendiente mientras la píldora está a la vista. */}
            <span className={a.pildoraCuenta} data-testid="antonio-pildora-cuenta">1</span>
          </button>
        </div>
      )}
    </div>
  )
}

function TarjetaAviso({ tip, asistente, rate, mode, onHecho, onAhoraNo, onAgregar, onApagar, muestra, eco = false }: AsistenteTarjetaProps & { tip: Tip; muestra: boolean; eco?: boolean }): ReactNode {
  // La copia que sale (eco) no lleva test ids: nunca hay dos «antonio» a la vez para pruebas ni lectores.
  const id = (x: string): string | undefined => (eco ? undefined : x)
  const producto = tip.sugerencia ? toPOSProduct(tip.sugerencia.producto) : null
  const precio = producto ? cardPrice(producto, mode).price : 0
  const texto = tip.texto ?? tip.regla.texto

  return (
    <section
      className={a.tarjeta}
      role="status"
      aria-label={`${nombreVisible(asistente)}: ${texto}`}
      data-testid={eco ? 'antonio-saliendo' : muestra ? 'antonio-muestra' : 'antonio'}
      data-regla={tip.regla.id}
      data-momento={tip.regla.momento}
      data-sugerencia={tip.sugerencia?.tipo}
    >
      <header className={a.cabeza}>
        <span className={a.avatar} aria-hidden="true"><ConciergeBell size={20} /></span>
        <span className={a.quien}>
          <span className={a.nombre} data-testid={id('antonio-nombre')} data-trato={asistente.trato}>{nombreVisible(asistente)}</span>
          <span className={a.mesa}>{tip.etiqueta}</span>
        </span>
        <Button variant="ghost" size="md" className={a.icono} aria-label={`Apagar ${aQuien(asistente)} para mí`} title="No mostrar más" onClick={onApagar} data-testid={id('antonio-apagar')}>
          <BellOff size={18} aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="md" className={a.icono} aria-label="Ahora no" onClick={() => onAhoraNo(tip)} data-testid={id('antonio-cerrar')}>
          <X size={18} aria-hidden="true" />
        </Button>
      </header>

      <p className={a.contexto} data-testid={id('antonio-contexto')}>{tip.contexto}</p>
      <p className={a.accion} data-testid={id('antonio-texto')}>{texto}</p>

      {producto && onAgregar && (
        <div className={a.sugerencia} data-testid={id('antonio-sugerencia')}>
          <span className={a.sugNombre}>{producto.name}</span>
          <span className={a.sugPrecio}>
            <span className={a.sugUsd}>{formatUsd(precio)}</span>
            <span className={a.sugBs}>{formatBs(precio * rate)}</span>
          </span>
          <Button
            variant="secondary" size="md" leftIcon={<Plus size={18} aria-hidden="true" />}
            onClick={() => onAgregar(producto, tip)} data-testid={id('antonio-agregar')}
          >
            Agregar
          </Button>
        </div>
      )}

      <div className={a.acciones}>
        <Button variant="primary" size="md" leftIcon={<Check size={18} aria-hidden="true" />} onClick={() => onHecho(tip)} data-testid={id('antonio-hecho')}>
          Hecho
        </Button>
        <Button variant="ghost" size="md" onClick={() => onAhoraNo(tip)} data-testid={id('antonio-ahora-no')}>
          Ahora no
        </Button>
      </div>
    </section>
  )
}
