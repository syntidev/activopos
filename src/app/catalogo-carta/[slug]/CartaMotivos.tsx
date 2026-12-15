import styles from './carta.module.css'

interface ChevronesProps {
  /** Lado de la portada: los chevrones apuntan hacia el centro. */
  lado: 'izq' | 'der'
}

/** Chevrones mostaza del menú impreso (ley D): decorativos, fuera del árbol de accesibilidad. Solo se ven con la ley D. */
export function Chevrones({ lado }: ChevronesProps) {
  return (
    <svg className={lado === 'izq' ? styles.chevIzq : styles.chevDer} viewBox="0 0 40 96" aria-hidden="true" focusable="false">
      <path d="M6 8 L26 28 L6 48 M6 48 L26 68 L6 88" fill="none" strokeWidth="7" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  )
}

/** Marca de agua de rueda de bicicleta (ley D, opcional): ≤ 8 % de opacidad, solo en la portada sin foto y sin texto encima. */
export function RuedaMarca() {
  // Coordenadas redondeadas: el SSR y el navegador pintan exactamente el mismo SVG (sin avisos de hidratación).
  const r2 = (n: number): number => Math.round(n * 100) / 100
  const rayos = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8)
  return (
    <svg className={styles.ruedaMarca} viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <circle cx="100" cy="100" r="92" fill="none" strokeWidth="8" />
      <circle cx="100" cy="100" r="80" fill="none" strokeWidth="2" />
      <circle cx="100" cy="100" r="9" fill="none" strokeWidth="4" />
      {rayos.map(a => <line key={a} x1={r2(100 + 9 * Math.cos(a))} y1={r2(100 + 9 * Math.sin(a))} x2={r2(100 + 80 * Math.cos(a + 0.35))} y2={r2(100 + 80 * Math.sin(a + 0.35))} strokeWidth="1.5" />)}
    </svg>
  )
}
