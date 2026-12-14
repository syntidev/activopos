import { notFound, redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { DevUiView } from './DevUiView'
import styles from './devui.module.css'

export const metadata = { title: 'Librería interna — ActivoPOS', robots: { index: false, follow: false } }

interface DevUiPageProps { searchParams?: { solo?: string } }

/**
 * Catálogo vivo de src/components/ui. Solo en desarrollo o para super_admin.
 * Arriba: la misma página dentro de un iframe de 390 px (los @media usan el viewport del iframe,
 * así que lo que ves es el móvil real). Abajo: ancho de escritorio.
 */
export default async function DevUiPage({ searchParams }: DevUiPageProps) {
  const session = await getSession()
  if (!session) redirect('/login')
  if (process.env.NODE_ENV === 'production' && session.role !== 'super_admin') notFound()

  if (searchParams?.solo) return <DevUiView />

  return (
    <div className={styles.pagina}>
      <h1 className={styles.titulo}>Librería interna del panel</h1>
      <p className={styles.nota}>Piezas de <code>src/components/ui</code>. Móvil (390 px) y escritorio, lado a lado.</p>
      <div className={styles.dos}>
        <section aria-label="Móvil 390 px">
          <h2 className={styles.sub}>390 px</h2>
          <iframe className={styles.marco} src="/dev/ui?solo=1" title="Librería en 390 px" />
        </section>
        <section aria-label="Escritorio" className={styles.escritorio}>
          <h2 className={styles.sub}>Escritorio</h2>
          <DevUiView />
        </section>
      </div>
    </div>
  )
}
