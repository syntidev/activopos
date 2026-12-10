import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { eventoMetadata, loadEvento } from '@/lib/evento'
import styles from './evento.module.css'

// Portada PROVISIONAL (L0). El diseño llega en L1.
export const dynamic = 'force-dynamic'

interface Props { params: { slug: string } }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const evento = await loadEvento(params.slug)
  if (!evento) return {}
  const { nombre, config } = evento
  return eventoMetadata(params.slug, '/', nombre, [nombre, config.fecha_texto, 'Reserva tu kit oficial.'].filter(Boolean).join(' · '))
}

export default async function EventoPage({ params }: Props) {
  const evento = await loadEvento(params.slug)
  if (!evento) notFound()
  const enSubdominio = currentCustomDomain()?.kind === 'evento'

  return (
    <main className={styles.portada}>
      <h1 className={styles.nombre}>{evento.nombre}</h1>
      {evento.config.fecha_texto && <p className={styles.fecha}>{evento.config.fecha_texto}</p>}
      <Link href={enSubdominio ? '/kit' : `/evento/${params.slug}/kit`} className={styles.reservar}>
        Reserva tu kit
      </Link>
    </main>
  )
}
