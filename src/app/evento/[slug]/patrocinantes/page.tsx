import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { FranjaPatrocinantes, cargarPatrocinantes } from '@/components/evento/Patrocinantes'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { eventoMetadata, loadEvento } from '@/lib/evento'
import { whatsappUrl } from '@/lib/whatsapp-message'
import styles from '../evento.module.css'

export const dynamic = 'force-dynamic'

interface Props { params: { slug: string } }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const evento = await loadEvento(params.slug)
  if (!evento) return {}
  return eventoMetadata(params.slug, '/patrocinantes', `Patrocinantes | ${evento.nombre}`, `Las empresas que hacen posible ${evento.nombre}.`)
}

/** Muro por paquetes: la lista ya viene ordenada (oficial primero). */
export default async function PatrocinantesPage({ params }: Props) {
  const evento = await loadEvento(params.slug)
  if (!evento || evento.eventoId === null) notFound()
  const [muro, pie] = await Promise.all([
    cargarPatrocinantes(evento.eventoId, params.slug, 'pagina'),
    cargarPatrocinantes(evento.eventoId, params.slug, 'pie'),
  ])
  const niveles = Array.from(new Set(muro.map(p => p.nivel)))
  const inicio = currentCustomDomain()?.kind === 'evento' ? '/' : `/evento/${params.slug}`
  // Hasta que exista el formulario (L3), el interés llega por WhatsApp. Sin teléfono válido no hay botón.
  const quiero = whatsappUrl(evento.telefono, `Hola, quiero ser patrocinante de ${evento.nombre}`)

  return (
    <main className={`${styles.sitio} ${styles.muro}`}>
      <h1 className={styles.nombre}>Patrocinantes del 200K</h1>
      {niveles.map(nivel => (
        <FranjaPatrocinantes key={nivel ?? 'otros'} titulo={nivel ?? 'Patrocinantes'} lista={muro.filter(p => p.nivel === nivel)} testid="muro-nivel" />
      ))}
      <div className={styles.vacio}>
        {muro.length === 0 && <p>Sé el primero en patrocinar el 200K</p>}
        {quiero && <a className={styles.reservar} href={quiero} target="_blank" rel="noopener noreferrer">Sé patrocinante</a>}
      </div>
      <FranjaPatrocinantes titulo="Aliados del 200K" lista={pie} testid="franja-pie" />
      <Link href={inicio} className={styles.enlace}>Volver al inicio</Link>
    </main>
  )
}
