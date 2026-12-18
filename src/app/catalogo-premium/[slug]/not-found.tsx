import type { Metadata } from 'next'
import GlobalNotFound from '@/app/not-found'
import { cargarTienda404, categoriaDeLaPeticion, metaNoEncontrada, tiendaDeLaPeticion } from '@/lib/tienda-404'
import { TiendaNoEncontrada } from './TiendaNoEncontrada'

export const generateMetadata = (): Promise<Metadata> => metaNoEncontrada('Página no encontrada', tiendaDeLaPeticion())

/** 404 con la marca de la tienda para todo lo que falle dentro de /catalogo-premium/<slug>. Sin tienda viva, la de ActivoPOS. */
export default async function TiendaNotFound() {
  const slug = tiendaDeLaPeticion()
  const t = slug ? await cargarTienda404(slug, categoriaDeLaPeticion()) : null
  return t ? <TiendaNoEncontrada t={t} conProveedores={false} /> : <GlobalNotFound />
}
