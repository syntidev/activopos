import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { FranjaPatrocinantes, cargarPatrocinantes } from '@/components/evento/Patrocinantes'
import SitioEvento, { BotonEvento, TituloPagina } from '@/components/evento/SitioEvento'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { eventoMetadata, loadEvento } from '@/lib/evento'
import { whatsappUrl } from '@/lib/whatsapp-message'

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
  if (!evento) notFound()
  const [muro, pie] = await Promise.all([
    cargarPatrocinantes(evento.eventoId, params.slug, 'pagina'),
    cargarPatrocinantes(evento.eventoId, params.slug, 'pie'),
  ])
  const niveles = Array.from(new Set(muro.map(p => p.nivel)))
  // "Aliados del 200K" repetía logos que ya salen en su nivel: solo quedan los que el muro no trae.
  const enMuro = new Set(muro.map(p => p.id))
  const aliadosAparte = pie.filter(p => !enMuro.has(p.id))
  const enSubdominio = currentCustomDomain()?.kind === 'evento'
  const inicio = enSubdominio ? '/' : `/evento/${params.slug}`
  const kit = enSubdominio ? '/kit' : `/evento/${params.slug}/kit`
  // Hasta que exista el formulario (L3), el interés llega por WhatsApp. Sin teléfono válido no hay botón.
  const quiero = whatsappUrl(evento.telefono, `Hola, quiero ser patrocinante de ${evento.nombre}`)

  return (
    <SitioEvento inicioHref={inicio} kitHref={kit} organizador={evento.organizador} creditoSlug={params.slug}>
      <TituloPagina>Patrocinantes del 200K</TituloPagina>
      {niveles.map(nivel => (
        <FranjaPatrocinantes key={nivel ?? 'otros'} titulo={nivel ?? 'Patrocinantes'} lista={muro.filter(p => p.nivel === nivel)} testid="muro-nivel" />
      ))}
      <FranjaPatrocinantes titulo="Aliados del 200K" lista={aliadosAparte} testid="franja-pie" />
      {muro.length === 0 && <p>Sé el primero en patrocinar el 200K</p>}
      {quiero && <BotonEvento href={quiero} externo>Sé patrocinante</BotonEvento>}
    </SitioEvento>
  )
}
