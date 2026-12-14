import { PERFIL_ALTO, PERFIL_ANCHO, RUTA, perfilRuta } from '@/lib/evento-ruta'
import type { EstacionRuta } from '@/types/evento-ruta'
import styles from './ruta.module.css'

interface Props {
  estaciones: readonly EstacionRuta[]
  /** Identificador único del recorte (la página pinta el perfil dos veces: escenario y adelanto). */
  id: string
  /** El escenario lo anima: expone el recorte y el cursor al script. */
  animado?: boolean
  className?: string
  /** Rótulos de los extremos (ya armados con etiquetaExtremo). */
  salida?: string
  meta?: string
}

/** Perfil de elevación con los puntos de hidratación en su km real. Sin elevación en el GPX no se pinta. */
export default function PerfilRuta({ estaciones, id, animado = false, className = '', salida = 'Salida', meta = 'Meta' }: Props) {
  const { linea, area } = perfilRuta(RUTA)
  if (!linea) return null
  const clip = `perfil-clip-${id}`
  return (
    <svg className={`${styles.perfil} ${className}`} viewBox={`0 0 ${PERFIL_ANCHO} ${PERFIL_ALTO}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={clip}><rect x="0" y="0" width={PERFIL_ANCHO} height={PERFIL_ALTO} {...(animado ? { 'data-perfil-clip': '' } : {})} /></clipPath>
      </defs>
      <path className={styles.perfilFondo} d={linea} />
      <g clipPath={`url(#${clip})`}>
        <path className={styles.perfilArea} d={area} />
        <path className={styles.perfilLinea} d={linea} />
      </g>
      {animado && <line className={styles.perfilCursor} x1="0" x2="0" y1="0" y2={PERFIL_ALTO} data-perfil-cursor="" />}
      <g className={styles.marcaPerfil} data-marca="salida">
        <path className={styles.mastil} d={`M0 0V${PERFIL_ALTO}`} />
        <text x="8" y="22">{salida}</text>
      </g>
      <g className={styles.marcaPerfil} data-marca="meta">
        <path className={styles.mastil} d={`M${PERFIL_ANCHO} 0V${PERFIL_ALTO}`} />
        <text x={PERFIL_ANCHO - 8} y="22" textAnchor="end">{meta}</text>
      </g>
      {estaciones.map(e => (
        <g key={e.numero} className={styles.perfilPunto} transform={`translate(${Math.round(e.f * PERFIL_ANCHO)} ${e.yPerfil})`} data-perfil-punto={e.numero}>
          <circle r="15" />
          <text y="6" textAnchor="middle">{e.numero}</text>
        </g>
      ))}
    </svg>
  )
}
