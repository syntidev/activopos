import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { antesala, eventoMetadata, loadEvento } from '@/lib/evento'
import { VISTA_PREVIA_PARAM, vistaPreviaValida } from '@/lib/evento-preview'
import { puntosPublicos } from '@/lib/evento-puntos'
import RutaVdv from './RutaVdv'

// "La Ruta" (L1c): solo existe con la landing del Gran Fondo destapada (tema 'vdv2027' y sin antesala) o con un enlace de vista previa firmado.
export const dynamic = 'force-dynamic'

interface Props {
  params: { slug: string }
  searchParams: { [VISTA_PREVIA_PARAM]?: string | string[] }
}

const tokenDe = (sp: Props['searchParams']): string | undefined => (typeof sp[VISTA_PREVIA_PARAM] === 'string' ? sp[VISTA_PREVIA_PARAM] : undefined)
const SIN_INDEXAR: Metadata = { robots: { index: false, follow: false } }

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const evento = await loadEvento(params.slug)
  if (!evento) return {}
  const vistaPrevia = vistaPreviaValida(tokenDe(searchParams), evento.eventoId, evento.previewVersion)
  if (!vistaPrevia && (antesala(Date.now()) || evento.tema !== 'vdv2027')) return SIN_INDEXAR
  const { nombre, cifras } = evento
  const base = eventoMetadata(params.slug, '/ruta', `La Ruta · ${cifras.kilometros} km | ${nombre}`, `Recorre los ${cifras.kilometros} km del ${nombre} punto por punto: puntos de hidratación, servicios y quién te espera en cada uno.`)
  // Vista previa: privada. Nunca indexable.
  return vistaPrevia ? { ...base, ...SIN_INDEXAR } : base
}

export default async function EventoRutaPage({ params, searchParams }: Props) {
  const evento = await loadEvento(params.slug)
  if (!evento) notFound()
  const token = tokenDe(searchParams)
  const vistaPrevia = vistaPreviaValida(token, evento.eventoId, evento.previewVersion)
  // Misma regla que la portada: con antesala el público no ve nada del sitio.
  if (!vistaPrevia && (antesala(Date.now()) || evento.tema !== 'vdv2027')) notFound()

  const enSubdominio = currentCustomDomain()?.kind === 'evento'
  const inicio = enSubdominio ? '/' : `/evento/${params.slug}`
  const puntos = await puntosPublicos(evento.eventoId, enSubdominio ? '' : `/evento/${params.slug}`)
  return (
    <RutaVdv
      evento={evento}
      puntos={puntos}
      kitHref={enSubdominio ? '/kit' : `/evento/${params.slug}/kit`}
      inicioHref={vistaPrevia && token ? `${inicio}?${VISTA_PREVIA_PARAM}=${encodeURIComponent(token)}` : inicio}
      vistaPrevia={vistaPrevia}
      creditoSlug={params.slug}
    />
  )
}
