'use client'

import { BellOff, Check, ConciergeBell, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { cardPrice, toPOSProduct } from '@/lib/pos-products'
import { formatBs, formatUsd } from '@/lib/restaurante'
import type { ProductForPOS } from '@/lib/pos'
import type { PriceMode } from '@/lib/pricing'
import type { Tip } from '@/lib/servicio/motor'
import { aQuien, nombreVisible } from '@/lib/servicio/asistente'
import type { Asistente } from '@/lib/servicio/asistente'
import a from './Asistente.module.css'

interface AsistenteTarjetaProps {
  tip:       Tip | null
  /** Quién habla: nombre en la cabecera y en las etiquetas de accesibilidad. */
  asistente: Asistente
  rate:      number
  /** Modo de precio de la cuenta (BCV / Divisa): el precio sugerido es el mismo que tendrá la línea. */
  mode:      PriceMode
  /** Dónde va: sobre la columna de productos del Modo Caja o del POS clásico, o en la esquina de Pedidos (nunca sobre Cobrar
   *  ni Marchar). 'mesero-panel' = Modo mesero: franja en el flujo (en la tableta, columna de la cuenta arriba del total;
   *  en el teléfono, la vista abierta), nunca encima de productos ni categorías. 'vista' = la muestra de Configuración: en su lugar, sin animación y sin acciones. */
  donde:     'mesero-panel' | 'caja' | 'pos' | 'pedidos' | 'vista'
  onHecho:   (tip: Tip) => void
  onAhoraNo: (tip: Tip) => void
  /** Suma el producto sugerido a la cuenta (la misma acción que tocar su tarjeta). Sin él no hay botón "Agregar". */
  onAgregar?: (producto: ProductForPOS, tip: Tip) => void
  /** Apaga al asistente para este usuario (se vuelve a encender en la barra de la tableta o en Configuración › Servicio). */
  onApagar:  () => void
}

/** `inert` (aún sin tipo en React 18): la muestra no recibe foco ni toques. */
const inerte = (el: HTMLDivElement | null): void => { el?.setAttribute('inert', '') }

const ANCLA: Record<AsistenteTarjetaProps['donde'], string> = {
  'mesero-panel': a.enMeseroPanel, caja: a.enCaja, pos: a.enPos, pedidos: a.enPedidos, vista: a.enVista,
}

/**
 * La tarjeta del asistente (tips de servicio). Discreta, en la esquina inferior de la columna de productos (en el teléfono,
 * arriba), una sola a la vez. No es un diálogo: no roba el foco ni bloquea la pantalla; se cierra con un toque.
 */
export function AsistenteTarjeta({ tip, asistente, rate, mode, donde, onHecho, onAhoraNo, onAgregar, onApagar }: AsistenteTarjetaProps) {
  const producto = tip?.sugerencia ? toPOSProduct(tip.sugerencia.producto) : null
  const precio = producto ? cardPrice(producto, mode).price : 0
  const texto = tip ? tip.texto ?? tip.regla.texto : ''
  // Vista previa: la tarjeta se ve igual pero es inerte (sin foco ni toques): nada parece funcionar sin hacerlo.
  const muestra = donde === 'vista'

  return (
    <div className={`${a.ancla} ${ANCLA[donde]}`} aria-live={muestra ? undefined : 'polite'} ref={muestra ? inerte : undefined}>
      {/* Entra con un movimiento corto (CSS, respeta reduced-motion); al responder se va al instante: nunca conviven dos. */}
        {tip && (
          <section
            key={tip.clave}
            className={a.tarjeta}
            role="status"
            aria-label={`${nombreVisible(asistente)}: ${texto}`}
            data-testid={muestra ? 'antonio-muestra' : 'antonio'}
            data-regla={tip.regla.id}
            data-momento={tip.regla.momento}
            data-sugerencia={tip.sugerencia?.tipo}
          >
            <header className={a.cabeza}>
              <span className={a.avatar} aria-hidden="true"><ConciergeBell size={20} /></span>
              <span className={a.quien}>
                <span className={a.nombre} data-testid="antonio-nombre" data-trato={asistente.trato}>{nombreVisible(asistente)}</span>
                <span className={a.mesa}>{tip.etiqueta}</span>
              </span>
              <Button variant="ghost" size="md" className={a.icono} aria-label={`Apagar ${aQuien(asistente)} para mí`} title="No mostrar más" onClick={onApagar} data-testid="antonio-apagar">
                <BellOff size={18} aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="md" className={a.icono} aria-label="Ahora no" onClick={() => onAhoraNo(tip)} data-testid="antonio-cerrar">
                <X size={18} aria-hidden="true" />
              </Button>
            </header>

            <p className={a.contexto} data-testid="antonio-contexto">{tip.contexto}</p>
            <p className={a.accion} data-testid="antonio-texto">{texto}</p>

            {producto && onAgregar && (
              <div className={a.sugerencia} data-testid="antonio-sugerencia">
                <span className={a.sugNombre}>{producto.name}</span>
                <span className={a.sugPrecio}>
                  <span className={a.sugUsd}>{formatUsd(precio)}</span>
                  <span className={a.sugBs}>{formatBs(precio * rate)}</span>
                </span>
                <Button
                  variant="secondary" size="md" leftIcon={<Plus size={18} aria-hidden="true" />}
                  onClick={() => onAgregar(producto, tip)} data-testid="antonio-agregar"
                >
                  Agregar
                </Button>
              </div>
            )}

            <div className={a.acciones}>
              <Button variant="primary" size="md" leftIcon={<Check size={18} aria-hidden="true" />} onClick={() => onHecho(tip)} data-testid="antonio-hecho">
                Hecho
              </Button>
              <Button variant="ghost" size="md" onClick={() => onAhoraNo(tip)} data-testid="antonio-ahora-no">
                Ahora no
              </Button>
            </div>
          </section>
        )}
    </div>
  )
}
