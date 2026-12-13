import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { parseKitConfig } from '@/lib/kit-config'
import { kitAcceso, loadEvento } from '@/lib/evento'
import EventoKitPage from '@/app/evento/[slug]/kit/page'
import { VISTA_PREVIA_PARAM } from '@/lib/evento-preview'
import KitReserva from './KitReserva'
import TelonKit, { TELON_KIT_META } from './TelonKit'

// Landing standalone de preventa — un solo tenant (OnBike), un solo kit visible.
// Ruta fija, sin [slug]: es el patrón "página de evento", no una feature
// multi-tenant genérica (ver nota de scope en el commit).
const SLUG = 'onbike'

// Sin esto Next la prerrenderiza estática al build (ruta fija, sin [slug]) y
// el flag reservas_enabled / kit_id quedan congelados hasta el próximo
// deploy -- esta página depende de estado de DB que cambia sin redeploy.
export const dynamic = 'force-dynamic'

// SEO previo, usado mientras la config del Kit no tenga seo_title/seo_description.
const FALLBACK_TITLE       = 'Kit Oficial 200K — Reserva | OnBike Margarita'
const FALLBACK_DESCRIPTION = 'Reserva tu Kit Oficial 200K del Gran Fondo Virgen del Valle — Maillot y Medias oficiales del evento, franela incluida.'

interface Props { searchParams: { [VISTA_PREVIA_PARAM]?: string | string[] } }

const tokenDe = (sp: Props['searchParams']): string | undefined => (typeof sp[VISTA_PREVIA_PARAM] === 'string' ? sp[VISTA_PREVIA_PARAM] : undefined)

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  // Kit apagado: telón (noindex). Vista previa: privada, nunca indexable.
  const acceso = await kitAcceso(SLUG, tokenDe(searchParams))
  if (acceso === 'oculto') return TELON_KIT_META
  if (acceso === 'invalida') return { robots: { index: false, follow: false } }
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: SLUG, active: true },
    select: { kit200k_config: true },
  })
  const config = parseKitConfig(business?.kit200k_config ?? null)
  return {
    title:       config.seo_title || FALLBACK_TITLE,
    description: config.seo_description || FALLBACK_DESCRIPTION,
    robots:      acceso === 'previa' ? { index: false, follow: false } : { index: true, follow: true },
  }
}

export default async function Kit200KPage({ searchParams }: Props) {
  const token = tokenDe(searchParams)
  const acceso = await kitAcceso(SLUG, token)
  if (acceso === 'oculto') return <TelonKit slug={SLUG} />
  if (acceso === 'invalida') notFound()
  // El kit visto desde el dominio de la tienda (/200k, /kit-200k) es el MISMO del sitio del evento: mismo encabezado 200K, fondo claro y paleta v2.
  if (await loadEvento(SLUG)) return <EventoKitPage params={{ slug: SLUG }} searchParams={searchParams} />
  return <KitReserva slug={SLUG} vistaPrevia={acceso === 'previa' ? token : undefined} />
}
