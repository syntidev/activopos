import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import KitReserva from '@/app/kit-200k/KitReserva'
import { FranjaPatrocinantes, cargarPatrocinantes } from '@/components/evento/Patrocinantes'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { eventoMetadata, loadEvento } from '@/lib/evento'
import styles from '../evento.module.css'

export const dynamic = 'force-dynamic'

interface Props { params: { slug: string } }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const evento = await loadEvento(params.slug)
  if (!evento) return {}
  const { nombre, config } = evento
  return eventoMetadata(params.slug, '/kit', config.seo_title || `Reserva tu kit | ${nombre}`, config.seo_description || `Reserva tu kit oficial de ${nombre}.`)
}

export default async function EventoKitPage({ params }: Props) {
  const evento = await loadEvento(params.slug)
  if (!evento) notFound()
  const [delKit, delPie] = await Promise.all([
    cargarPatrocinantes(evento.eventoId, params.slug, 'kit'),
    cargarPatrocinantes(evento.eventoId, params.slug, 'pie'),
  ])
  const franjas = (
    <>
      <FranjaPatrocinantes titulo="Patrocinan el 200K" lista={delKit} testid="franja-kit" />
      <FranjaPatrocinantes titulo="Aliados del 200K" lista={delPie} testid="franja-pie" />
    </>
  )
  if (evento.ventaKit) return <KitReserva slug={params.slug} patrocinio={franjas} />

  const inicio = currentCustomDomain()?.kind === 'evento' ? '/' : `/evento/${params.slug}`
  return (
    <main className={`${styles.sitio} ${styles.muro}`}>
      <h1 className={styles.nombre}>Reservas pausadas</h1>
      <p>La venta del kit está en pausa. Vuelve pronto.</p>
      {franjas}
      <Link href={inicio} className={styles.enlace}>Volver al inicio</Link>
    </main>
  )
}
