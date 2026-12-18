import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { metaNoEncontrada } from '@/lib/tienda-404'

// El título va aquí (no en el not-found raíz): en el cliente el not-found raíz pierde su metadata y vuelve a "ActivoPOS".
export const generateMetadata = (): Promise<Metadata> => {
  const dominio = currentCustomDomain()
  return metaNoEncontrada('Página no encontrada', dominio?.kind === 'premium' ? dominio.slug : null)
}

export default function DominioNoEncontrado(): never { notFound() }
