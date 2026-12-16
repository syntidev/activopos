import type { CSSProperties } from 'react'
import type { NegocioV2 } from '@/types/catalogo-v2'
import styles from './catalogoV2.module.css'

const iniciales = (n: string): string => n.split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('')

/** El navegador elige el ancho: a todo el ancho en teléfono; el ancho del contenido (tope 1320 px) en computador. */
const SIZES = '(min-width: 1024px) min(calc(100vw - 48px), 1272px), 100vw'

/**
 * Portada del catálogo 360. Con portada PROPIA: la imagen ENTERA a su proporción real (nunca se corta el texto que trae),
 * con un tope de alto por ancho de pantalla; si lo toca, los lados se rellenan con la misma imagen desenfocada (mismo archivo,
 * una sola descarga) centrada en el enfoque de Configuración. Sin portada propia: cabecera simple del negocio (logo, nombre,
 * horario y zona), nunca una imagen genérica o de marketing.
 */
export function Portada({ negocio }: { negocio: NegocioV2 }) {
  const p = negocio.portada
  if (!p) return <CabeceraSimple negocio={negocio} />
  const vars = { '--portada-ar': `${p.ancho} / ${p.alto}`, '--portada-foco': p.foco } as CSSProperties
  return (
    <div className={styles.bandaCaja}>
      <div className={styles.banda} style={vars} data-testid="portada">
        <img className={styles.bandaFondo} src={p.src} srcSet={p.srcSet} sizes={SIZES} alt="" aria-hidden="true" decoding="async" />
        <img
          className={styles.bandaImg}
          src={p.src}
          srcSet={p.srcSet}
          sizes={SIZES}
          alt={`Portada de ${negocio.nombre}`}
          fetchPriority="high"
          loading="eager"
          decoding="async"
          width={p.ancho}
          height={p.alto}
        />
      </div>
    </div>
  )
}

function CabeceraSimple({ negocio }: { negocio: NegocioV2 }) {
  const datos = [negocio.horarioTexto, negocio.zona].filter(Boolean).join(' · ')
  return (
    <section className={styles.cabecera} aria-labelledby="cabecera-nombre" data-testid="cabecera-simple">
      {negocio.logo ? (
        <img src={negocio.logo} alt="" className={styles.cabeceraLogo} width={56} height={56} />
      ) : (
        <span className={`${styles.cabeceraLogo} ${styles.cabeceraIniciales}`} aria-hidden="true">{iniciales(negocio.nombre)}</span>
      )}
      <div className={styles.cabeceraTexto}>
        <h1 id="cabecera-nombre" className={styles.cabeceraNombre}>{negocio.nombre}</h1>
        {datos && <p className={styles.cabeceraDatos}>{datos}</p>}
      </div>
    </section>
  )
}
