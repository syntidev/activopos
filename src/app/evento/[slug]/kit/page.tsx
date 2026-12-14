import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import KitReserva from '@/app/kit-200k/KitReserva'
import TelonKit, { TELON_KIT_META } from '@/app/kit-200k/TelonKit'
import { FranjaPatrocinantes, cargarPatrocinantes } from '@/components/evento/Patrocinantes'
import SitioEvento, { EncabezadoEvento, PieEvento, TituloPagina } from '@/components/evento/SitioEvento'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { getStoreDomains } from '@/lib/custom-domains'
import { eventoMetadata, kitAcceso, loadEvento } from '@/lib/evento'
import { VISTA_PREVIA_PARAM } from '@/lib/evento-preview'

export const dynamic = 'force-dynamic'

interface Props { params: { slug: string }; searchParams: { [VISTA_PREVIA_PARAM]?: string | string[] } }

const tokenDe = (sp: Props['searchParams']): string | undefined => (typeof sp[VISTA_PREVIA_PARAM] === 'string' ? sp[VISTA_PREVIA_PARAM] : undefined)

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const evento = await loadEvento(params.slug)
  if (!evento) return {}
  // Kit apagado: telón (noindex). Con vista previa: privada, nunca indexable.
  const acceso = await kitAcceso(params.slug, tokenDe(searchParams))
  if (acceso === 'oculto') return TELON_KIT_META
  if (acceso === 'invalida') return { robots: { index: false, follow: false } }
  const { nombre, config } = evento
  const base = eventoMetadata(params.slug, '/kit', config.seo_title || `Reserva tu kit | ${nombre}`, config.seo_description || `Reserva tu kit oficial de ${nombre}.`)
  return acceso === 'previa' ? { ...base, robots: { index: false, follow: false } } : base
}

export default async function EventoKitPage({ params, searchParams }: Props) {
  const evento = await loadEvento(params.slug)
  if (!evento) notFound()
  const token = tokenDe(searchParams)
  const acceso = await kitAcceso(params.slug, token)
  if (acceso === 'oculto') return <TelonKit slug={params.slug} />
  if (acceso === 'invalida') notFound()
  const vistaPrevia = acceso === 'previa' ? token : undefined
  // Con vista previa los enlaces internos conservan el token (si no, el siguiente clic caería en el telón).
  const conToken = (ruta: string): string => (vistaPrevia ? `${ruta}?${VISTA_PREVIA_PARAM}=${encodeURIComponent(vistaPrevia)}` : ruta)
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
  // Visto desde el dominio de la tienda (/200k), los enlaces del sitio salen absolutos al subdominio del evento.
  const dominioEvento = getStoreDomains().find(d => d.kind === 'evento' && d.slug === params.slug)
  const raiz = enSubdominio ? '' : dominioEvento ? `https://${dominioEvento.host}` : `/evento/${params.slug}`
  const inicio = conToken(raiz || '/')
  const kit = conToken(`${raiz}/kit`)
  const muro = conToken(`${raiz}/patrocinantes`)
  // Mismo encabezado y pie que el resto del sitio 200K; la reserva (tallas, pedido, pago) no cambia.
  if (evento.ventaKit || vistaPrevia) {
    return (
      <KitReserva
        slug={params.slug}
        vistaPrevia={vistaPrevia}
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
