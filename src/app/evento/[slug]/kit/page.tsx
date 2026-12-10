import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import KitReserva from '@/app/kit-200k/KitReserva'
import { eventoMetadata, loadEvento } from '@/lib/evento'

export const dynamic = 'force-dynamic'

interface Props { params: { slug: string } }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const evento = await loadEvento(params.slug)
  if (!evento) return {}
  const { nombre, config } = evento
  return eventoMetadata(params.slug, '/kit', config.seo_title || `Reserva tu kit | ${nombre}`, config.seo_description || `Reserva tu kit oficial de ${nombre}.`)
}

export default async function EventoKitPage({ params }: Props) {
  if (!(await loadEvento(params.slug))) notFound()
  return <KitReserva slug={params.slug} />
}
