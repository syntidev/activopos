import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { parseKitConfig } from '@/lib/kit-config'
import KitReserva from './KitReserva'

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

export async function generateMetadata(): Promise<Metadata> {
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: SLUG, active: true },
    select: { kit200k_config: true },
  })
  const config = parseKitConfig(business?.kit200k_config ?? null)
  return {
    title:       config.seo_title || FALLBACK_TITLE,
    description: config.seo_description || FALLBACK_DESCRIPTION,
    robots:      { index: true, follow: true },
  }
}

export default function Kit200KPage() {
  return <KitReserva slug={SLUG} />
}
