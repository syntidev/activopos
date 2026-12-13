import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import KitReserva from '@/app/kit-200k/KitReserva'
import { FranjaPatrocinantes, cargarPatrocinantes } from '@/components/evento/Patrocinantes'
import SitioEvento, { EncabezadoEvento, PieEvento, TituloPagina } from '@/components/evento/SitioEvento'
import { currentCustomDomain } from '@/lib/catalog-links-server'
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
  const enSubdominio = currentCustomDomain()?.kind === 'evento'
  const inicio = enSubdominio ? '/' : `/evento/${params.slug}`
  const kit = enSubdominio ? '/kit' : `/evento/${params.slug}/kit`
  const muro = enSubdominio ? '/patrocinantes' : `/evento/${params.slug}/patrocinantes`
  // Mismo encabezado y pie que el resto del sitio 200K; la reserva (tallas, pedido, pago) no cambia.
  if (evento.ventaKit) {
    return (
      <KitReserva
        slug={params.slug}
        patrocinio={franjas}
        marco={{
          encabezado: <EncabezadoEvento inicioHref={inicio} kitHref={kit} />,
          pie: <PieEvento organizador={evento.organizador} muroHref={muro} creditoSlug={params.slug} />,
        }}
      />
    )
  }

  return (
    <SitioEvento inicioHref={inicio} kitHref={kit} organizador={evento.organizador} muroHref={muro} creditoSlug={params.slug}>
      <TituloPagina>Reservas pausadas</TituloPagina>
      <p>La venta del kit está en pausa. Vuelve pronto.</p>
      {franjas}
    </SitioEvento>
  )
}
