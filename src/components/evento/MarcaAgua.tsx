import styles from './MarcaAgua.module.css'

/** Marca de agua del sistema 200K: fragmentos gigantes del arte en doodle de línea (SVG propio, nunca recortes del maillot). Va como primer hijo de un contenedor con `isolation: isolate`. */
export default function MarcaAgua() {
  return (
    <div className={styles.marca} aria-hidden="true" data-testid="marca-agua">
      <svg className={`${styles.pieza} ${styles.granFondo}`} viewBox="0 0 900 260">
        <text x="0" y="200" className={styles.texto}>GRAN FONDO</text>
      </svg>
      <svg className={`${styles.pieza} ${styles.doscientos}`} viewBox="0 0 600 260">
        <text x="0" y="220" className={styles.texto}>200</text>
      </svg>
      <svg className={`${styles.pieza} ${styles.miReto}`} viewBox="0 0 700 220">
        <text x="0" y="170" className={styles.texto}>MI RETO</text>
      </svg>
      <svg className={`${styles.pieza} ${styles.eme}`} viewBox="0 0 400 300">
        <text x="0" y="270" className={styles.texto}>M</text>
      </svg>
      <svg className={`${styles.pieza} ${styles.bici}`} viewBox="0 0 220 120">
        <g className={styles.linea}>
          <circle cx="45" cy="80" r="32" />
          <circle cx="175" cy="80" r="32" />
          <path d="M45 80 L90 40 L140 40 L175 80 M90 40 L110 80 L45 80 M110 80 L140 40 M85 30 L100 30 M138 30 L150 36" />
        </g>
      </svg>
      <svg className={`${styles.pieza} ${styles.estrella}`} viewBox="0 0 100 100">
        <path className={styles.linea} d="M50 8 L61 38 L93 40 L68 60 L77 92 L50 74 L23 92 L32 60 L7 40 L39 38 Z" />
      </svg>
    </div>
  )
}
