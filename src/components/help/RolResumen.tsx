import { lineaRol } from '@/lib/roles-info'
import type { UserRole } from '@/types'
import styles from './RolResumen.module.css'

/** «Entra en · Puede · No puede» del rol elegido en Usuarios. El texto sale SOLO de src/lib/roles-info.ts. */
export function RolResumen({ rol }: { rol: UserRole }) {
  const l = lineaRol(rol)
  return (
    <p className={styles.linea} data-testid="rol-resumen" data-rol={rol} aria-live="polite">
      <span><strong>Entra en:</strong> {l.entra}</span>
      <span><strong>Puede:</strong> {l.puede}</span>
      <span><strong>No puede:</strong> {l.noPuede}</span>
    </p>
  )
}
