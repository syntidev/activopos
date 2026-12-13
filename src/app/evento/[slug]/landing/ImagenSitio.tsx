import { srcSetImagen } from '@/lib/evento'

interface Props {
  ruta: string
  alt: string
  sizes: string
  className?: string
  /** Portada (LCP): carga ya y con prioridad alta. */
  prioridad?: boolean
}

/** Foto del sitio con srcset 768 / 1280 / 1920. El contenedor le da el tamaño (la imagen lo llena). */
export default function ImagenSitio({ ruta, alt, sizes, className, prioridad = false }: Props) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={ruta}
      srcSet={srcSetImagen(ruta)}
      sizes={sizes}
      alt={alt}
      className={className}
      loading={prioridad ? 'eager' : 'lazy'}
      fetchPriority={prioridad ? 'high' : 'auto'}
      decoding="async"
    />
  )
}
