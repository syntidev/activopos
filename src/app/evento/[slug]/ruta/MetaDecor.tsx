import styles from './ruta.module.css'

/**
 * Decorado de la meta: confeti ya asentado (se reproduce al entrar), flashes, cámaras y el arco con ciclistas.
 * Todo es SVG/HTML estático; el movimiento vive en ruta.module.css y se dispara con [data-fiesta].
 */

const PIEZAS = 48 // tope del brief: ≤ 60
const FORMAS = ['papel', 'tira', 'papel', 'estrella'] as const

/** Pseudoaleatorio fijo (misma salida en servidor y cliente). */
const azar = (semilla: number): (() => number) => {
  let s = semilla
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296 }
}

const confeti = (() => {
  const r = azar(7)
  return Array.from({ length: PIEZAS }, (_, i) => {
    const n = (m: number): number => Math.floor(r() * m)
    return `${styles.pieza} ${styles[FORMAS[i % FORMAS.length]]} ${styles[`x${n(10)}`]} ${styles[`y${n(6)}`]} ${styles[`r${n(6)}`]} ${styles[`c${n(6)}`]} ${styles[`d${n(5)}`]}`
  })
})()

/** Banderines a lo largo de la cuerda (parábola de la cuerda: y = 14 + 26·(1 − ((x − 300)/280)²)). */
const BANDERINES = Array.from({ length: 9 }, (_, i) => {
  const x = 50 + i * 62
  const y = 14 + 26 * (1 - ((x - 300) / 280) ** 2)
  return { x, y, clase: styles[`c${i % 6}`] }
})

const CICLISTAS = [0, 1, 2, 3, 4].map(i => ({ x: 120 + i * 88, y: 168 + (i % 2) * 8, clase: styles[`c${(i + 2) % 6}`] }))

function Camara({ clase }: { clase: string }): JSX.Element {
  return (
    <svg className={`${styles.camara} ${clase}`} viewBox="0 0 64 48" aria-hidden="true" focusable="false">
      <path d="M8 14h12l4-6h16l4 6h12a4 4 0 0 1 4 4v22a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4z" />
      <circle cx="32" cy="29" r="9" />
      <circle cx="32" cy="29" r="3.5" />
    </svg>
  )
}

export default function MetaDecor(): JSX.Element {
  return (
    <>
      <div className={styles.confeti} aria-hidden="true">
        {confeti.map((c, i) => <span key={i} className={c} />)}
      </div>
      <div className={styles.flashes} aria-hidden="true">
        <span className={`${styles.flash} ${styles.f0}`} />
        <span className={`${styles.flash} ${styles.f1}`} />
        <span className={`${styles.flash} ${styles.f2}`} />
        <Camara clase={styles.f0} />
        <Camara clase={styles.f1} />
        <Camara clase={styles.f2} />
      </div>
      <svg className={styles.llegada} viewBox="-10 -6 620 216" aria-hidden="true" focusable="false">
        <defs>
          <pattern id="meta-cuadros" width="20" height="20" patternUnits="userSpaceOnUse">
            <rect width="10" height="10" className={styles.cuadroOscuro} />
            <rect x="10" y="10" width="10" height="10" className={styles.cuadroOscuro} />
          </pattern>
        </defs>
        <path className={styles.cuerda} d="M20 14 Q300 66 580 14" />
        {BANDERINES.map(b => <path key={b.x} className={`${styles.banderin} ${b.clase}`} d={`M${b.x - 8} ${b.y} L${b.x + 8} ${b.y} L${b.x} ${b.y + 20} Z`} />)}
        <rect className={styles.poste} x="44" y="62" width="14" height="118" rx="3" />
        <rect className={styles.poste} x="542" y="62" width="14" height="118" rx="3" />
        <rect className={styles.pancarta} x="36" y="62" width="528" height="66" rx="10" />
        <rect className={styles.cuadros} x="46" y="116" width="508" height="10" />
        <text className={styles.letraMeta} x="300" y="106" textAnchor="middle">META</text>
        <line className={styles.carril} x1="30" y1="190" x2="570" y2="190" />
        <g className={styles.ciclistas}>
          {CICLISTAS.map(c => (
            <g key={c.x} transform={`translate(${c.x} ${c.y})`}>
              <ellipse className={styles.rueda} cx="-20" cy="0" rx="12" ry="3.5" />
              <ellipse className={styles.rueda} cx="20" cy="0" rx="12" ry="3.5" />
              <line className={styles.cuadro} x1="-20" y1="0" x2="20" y2="0" />
              <line className={styles.cuadro} x1="17" y1="-9" x2="17" y2="9" />
              <ellipse className={`${styles.torso} ${c.clase}`} cx="0" cy="0" rx="13" ry="7.5" />
              <circle className={styles.casco} cx="11" cy="0" r="5" />
            </g>
          ))}
        </g>
      </svg>
    </>
  )
}
