import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { metaNoEncontrada } from '@/lib/tienda-404'

interface PageProps { params: { slug: string; resto: string[] } }

/** Rutas que no existen bajo /catalogo-premium/<slug> (p. ej. /categoria/x): caen aquí para tener el not-found de la tienda y su título. */
export const generateMetadata = ({ params }: PageProps): Promise<Metadata> =>
  metaNoEncontrada(params.resto[0] === 'categoria' ? 'Categoría no encontrada' : 'Página no encontrada', params.slug)

export default function RutaInexistente(): never { notFound() }
