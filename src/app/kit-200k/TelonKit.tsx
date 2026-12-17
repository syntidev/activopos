import type { Metadata } from 'next'
import AntesalaTelon from '@/app/evento/[slug]/AntesalaTelon'
import { ANTESALA_DESCRIPCION, ANTESALA_TITULO, fechaRevelacion, loadEvento } from '@/lib/evento'
import { getStoreDomains } from '@/lib/custom-domains'
import { prisma } from '@/lib/prisma'
import { whatsappUrl } from '@/lib/whatsapp-message'

/**
 * Lo que ve el público en las páginas del kit mientras está apagado (Configuración › Kit 200K): el telón de la antesala, con 200 y
 * noindex. El enlace del kit se comparte a diario; un 404 parecería roto y el telón mantiene la intriga. Las APIs sí dan 404.
 */
export const TELON_KIT_META: Metadata = {
  title:       { absolute: ANTESALA_TITULO },
  description: ANTESALA_DESCRIPCION,
  robots:      { index: false, follow: false },
}

/** Inicio de la tienda del negocio: su dominio propio si lo tiene (absoluto: el telón también se ve en el subdominio del evento). */
function tiendaDe(slug: string): string {
  const dominio = getStoreDomains().find(d => d.slug === slug)
  return dominio ? `https://${dominio.host}/` : `/catalogo-premium/${slug}`
}

export default async function TelonKit({ slug }: { slug: string }) {
  const evento = await loadEvento(slug)
  const negocio = evento ? null : await prisma.business.findFirst({ where: { catalog_slug: slug, active: true }, select: { phone: true } })
  const telefono = evento?.telefono ?? negocio?.phone ?? null
  const ahora = Date.now()
  return (
    <AntesalaTelon
      avisarUrl={whatsappUrl(telefono, 'Hola, avísenme cuando revelen el maillot del 200K VDV 2027')}
      patrocinarUrl={whatsappUrl(telefono, 'Quiero ser patrocinante fundador del 200K VDV 2027')}
      tiendaHref={tiendaDe(slug)}
      revelacion={fechaRevelacion(ahora)}
      ahora={ahora}
    />
  )
}
