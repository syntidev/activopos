import styles from './landing.module.css'

/**
 * Escena decorativa de Macanao: cardón, palmera, cardón pequeño y sol, con brisa.
 * Cada planta va dibujada en tres pasadas (relleno tenue, trazo, trazo fino desplazado) y pasa por un filtro de trazo a mano:
 * el grosor cambia a lo largo de la línea y las puntas quedan redondas. Todo SVG; solo se animan transform y opacity.
 */
export function Escena() {
  return (
    <div className={styles.escena} aria-hidden="true" data-testid="escena">
      <svg viewBox="0 0 400 130" preserveAspectRatio="xMidYMax meet">
        <defs>
          <filter id="v200-mano" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="2" seed="7" />
            <feDisplacementMap in="SourceGraphic" scale="2.6" />
          </filter>
        </defs>
        <path className={styles.sueloEscena} d="M0 118C70 96 130 122 210 106S330 92 400 110V130H0Z" />
        <g filter="url(#v200-mano)">
          <g className={`${styles.planta} ${styles.p1}`}>
            <path className={styles.relleno} d="M63 116C62 94 61 74 63 62Q70 50 77 62C79 74 78 94 77 116Z" />
            <path className={styles.trazo} d="M63 116C62 94 61 74 63 62Q70 50 77 62C79 74 78 94 77 116" />
            <path className={styles.trazo} d="M63 92H55Q49 92 49 86V70Q49 64 55 64Q61 64 61 70V84M77 82H86Q92 82 92 76V62Q92 56 86 56Q80 56 80 62V74" />
            <path className={styles.fino} d="M70 112V58M66.5 110C65.5 92 65.5 76 66.5 63M73.5 110C74.5 92 74.5 76 73.5 63M52 86V70M89 76V62" />
            <path className={styles.fino} d="M60 78l-3-2M80 72l3-2M62 100l-3 0M78 96l3 0" />
          </g>
          <g className={`${styles.planta} ${styles.p2}`}>
            <path className={styles.trazo} d="M298 116Q291 88 305 58M303 116Q298 90 308 60" />
            <path className={styles.trazo} d="M306 58Q284 54 272 68M306 58Q296 42 276 42M306 58Q314 40 334 40M306 58Q328 56 336 74M306 58Q310 72 302 84" />
            <path className={styles.fino} d="M303 56Q290 50 280 56M303 54Q296 46 286 44M309 54Q316 44 326 44M310 58Q322 58 330 66" />
          </g>
          <g className={`${styles.planta} ${styles.p3}`}>
            <path className={styles.relleno} d="M351 116V92Q351 86 356 86Q361 86 361 92V116Z" />
            <path className={styles.trazo} d="M351 116V92Q351 86 356 86Q361 86 361 92V116M351 105H345Q341 105 341 101V92M361 100H366Q370 100 370 96V89" />
            <path className={styles.fino} d="M356 112V90" />
          </g>
          <g className={styles.sol}>
            <circle className={styles.relleno} cx="190" cy="34" r="13" />
            <circle className={styles.trazo} cx="190" cy="34" r="13" />
            <path className={styles.trazo} d="M190 12v-5M190 61v-5M168 34h-5M217 34h-5M174 18l-4-4M210 54l-4-4M174 50l-4 4M210 18l-4 4" />
          </g>
        </g>
        <g className={styles.brisa}>
          <path d="M112 70q20-8 40 0t40 0" />
          <path d="M214 86q16-6 32 0t32 0" />
          <path d="M20 84q14-6 28 0t28 0" />
        </g>
      </svg>
    </div>
  )
}
