import type { Metadata } from 'next'
import { metaNoEncontrada } from '@/lib/tienda-404'
import { LegalPage, legalMetadata } from '@/components/catalog/LegalPage'

interface PageProps { params: { slug: string; doc: string } }

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const m = await legalMetadata('premium', params.doc, params.slug)
  return m.title === 'Página no encontrada' ? metaNoEncontrada('Página no encontrada', params.slug) : m
}

/** /catalogo-premium/<slug>/privacidad y /terminos (cualquier otro segmento → 404). */
export default function PremiumLegalPage({ params }: PageProps) {
  return <LegalPage template="premium" doc={params.doc} slug={params.slug} />
}
