import { getImageProps } from 'next/image'
import type { CapturaApp as Captura } from '@/types/landing-novedades'

/** Medidas reales de los WebP (tests/landing-novedades-capturas.spec.ts: viewport ×2 reducido a ×1.5); un recorte declara las suyas. */
const ESCRITORIO = { width: 2160, height: 1350 }
const TELEFONO = { width: 585, height: 1266 }

interface Props {
  captura:   Captura
  /** 'auto' = escritorio en pantallas anchas y la captura de teléfono por debajo de 640 px (dirección de arte). */
  modo?:     'auto' | 'escritorio' | 'telefono'
  sizes:     string
  className?: string
}

/**
 * Captura real de la app (nunca un mockup). Server Component: sin JS en el cliente. Carga diferida por defecto
 * y ancho/alto declarados para que no haya saltos de diseño (CLS).
 */
export default function CapturaApp({ captura, modo = 'auto', sizes, className }: Props) {
  if (modo !== 'auto') {
    const dims = modo === 'telefono' ? TELEFONO : (captura.escritorioDims ?? ESCRITORIO)
    const src = modo === 'telefono' ? captura.telefono : captura.escritorio
    const { props } = getImageProps({ src, alt: captura.alt, sizes, quality: 80, ...dims })
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- props de getImageProps (incluye alt)
    return <img {...props} className={className} />
  }
  const comun = { alt: captura.alt, sizes, quality: 80 }
  const { props: { srcSet: srcEscritorio, width: wE, height: hE } } = getImageProps({ ...comun, ...(captura.escritorioDims ?? ESCRITORIO), src: captura.escritorio })
  const { props: telefono } = getImageProps({ ...comun, ...TELEFONO, src: captura.telefono })
  return (
    <picture>
      <source media="(min-width: 640px)" srcSet={srcEscritorio} sizes={sizes} width={wE} height={hE} />
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- props de getImageProps (incluye alt) */}
      <img {...telefono} className={className} />
    </picture>
  )
}
