'use client'

import { useCallback, useRef, useState } from 'react'
import { ImageOff, Share2 } from 'lucide-react'
import type { FotoV2 } from '@/types/catalogo-v2'
import f from './ficha.module.css'
import { desplazamiento } from './hooks'

interface Props {
  fotos:  FotoV2[]
  nombre: string
}

/** El navegador elige el ancho: a todo el ancho en teléfono, ~media columna en computador. */
const SIZES = '(min-width: 1024px) 480px, 100vw'

/** Si la foto redimensionada falla (p. ej. vista previa de un catálogo no publicado), cae a la original. */
const alFallar = (e: React.SyntheticEvent<HTMLImageElement>): void => {
  const img = e.currentTarget
  if (img.srcset) { img.removeAttribute('srcset'); img.src = img.dataset.original ?? img.src }
}

/**
 * Galería de la ficha 360: en teléfono se desliza con el dedo (scroll-snap, puntos de posición); en computador, foto grande y
 * miniaturas. La primera foto es el LCP: eager, fetchpriority alta y srcset de 400/720/1080. Caja 4:5 fija (CLS 0) con
 * object-fit: contain sobre fondo neutro. Sin foto: ícono neutro, nunca una letra gigante.
 */
export function Galeria({ fotos, nombre }: Props) {
  const pista = useRef<HTMLDivElement>(null)
  const [actual, setActual] = useState(0)

  const ir = useCallback((i: number): void => {
    const el = pista.current
    if (!el) return
    el.scrollTo({ left: i * el.clientWidth, behavior: desplazamiento() })
    setActual(i)
  }, [])

  const alDeslizar = (): void => {
    const el = pista.current
    if (!el || el.clientWidth === 0) return
    setActual(Math.round(el.scrollLeft / el.clientWidth))
  }

  const compartir = (): void => {
    navigator.share?.({ title: nombre, url: window.location.href }).catch(() => {})
  }

  return (
    <div className={f.galeria}>
      <div className={f.marcoFoto}>
        {fotos.length === 0 ? (
          <div className={f.sinFoto} role="img" aria-label={`${nombre} (sin foto)`}>
            <ImageOff size={48} strokeWidth={1.25} aria-hidden="true" />
          </div>
        ) : (
          <div ref={pista} className={f.pista} onScroll={alDeslizar} aria-roledescription="carrusel" aria-label={`Fotos de ${nombre}`}
            tabIndex={fotos.length > 1 ? 0 : undefined}>
            {fotos.map((foto, i) => (
              <div key={foto.src + i} className={f.diapo} aria-roledescription="foto" aria-label={`${i + 1} de ${fotos.length}`}>
                <img
                  src={foto.src}
                  srcSet={foto.srcSet}
                  sizes={SIZES}
                  data-original={foto.src}
                  onError={alFallar}
                  alt={i === 0 ? nombre : `${nombre} — foto ${i + 1}`}
                  width={800}
                  height={1000}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  fetchPriority={i === 0 ? 'high' : undefined}
                  decoding={i === 0 ? 'sync' : 'async'}
                />
              </div>
            ))}
          </div>
        )}
        <button type="button" className={f.compartir} onClick={compartir} aria-label={`Compartir ${nombre}`}>
          <Share2 size={18} aria-hidden="true" />
        </button>
        {fotos.length > 1 && (
          <div className={f.puntos} role="group" aria-label="Elegir foto">
            {fotos.map((_, i) => (
              <button key={i} type="button" className={f.puntoBtn} onClick={() => ir(i)} aria-label={`Foto ${i + 1} de ${fotos.length}`}
                aria-pressed={i === actual}>
                <span className={i === actual ? f.puntoActivo : f.punto} />
              </button>
            ))}
          </div>
        )}
      </div>

      {fotos.length > 1 && (
        <div className={f.miniaturas} role="group" aria-label="Fotos del producto">
          {fotos.map((foto, i) => (
            <button key={foto.src + i} type="button" className={`${f.mini} ${i === actual ? f.miniActiva : ''}`}
              onClick={() => ir(i)} aria-label={`Ver foto ${i + 1}`} aria-pressed={i === actual}>
              <img src={foto.src} srcSet={foto.srcSet} sizes="72px" data-original={foto.src} onError={alFallar} alt="" loading="lazy" width={72} height={90} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
