import type { Metadata } from 'next'
import { prisma } from '@/lib/prisma'
import { TiendaPagina, type PageProps } from '../TiendaPagina'

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const biz = await prisma.business.findFirst({
    where:  { catalog_slug: params.slug, active: true },
    select: { name: true, catalog_title: true },
  })
  if (!biz) return { title: 'Catálogo no encontrado' }
  const title = biz.catalog_title ?? biz.name
  return {
    title:       `${title} — Todos los productos`,
    description: `Catálogo completo de ${title}`,
    robots:      'index, follow',
  }
}

export default function CatalogoProductosPage(props: PageProps) {
  return <TiendaPagina {...props} modo="productos" />
}
