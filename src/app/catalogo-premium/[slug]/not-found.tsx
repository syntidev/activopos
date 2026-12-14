import type { Metadata } from 'next'
import GlobalNotFound from '@/app/not-found'
import { cargarTienda404, categoriaDeLaPeticion, nombreTienda404, tiendaDeLaPeticion } from '@/lib/tienda-404'
import { TiendaNoEncontrada } from './TiendaNoEncontrada'

/** Título termina en el negocio (absolute: sin el sufijo "| ActivoPOS" del layout raíz). Sin tienda viva, el título genérico. */
export async function generateMetadata(): Promise<Metadata> {
  const slug = tiendaDeLaPeticion()
  const nombre = slug ? await nombreTienda404(slug) : null
  return { title: nombre ? { absolute: `Producto no encontrado | ${nombre}` } : 'Producto no disponible', robots: 'noindex, follow' }
}

/** 404 con la marca de la tienda para todo lo que falle dentro de /catalogo-premium/<slug>. Sin tienda viva, la de ActivoPOS. */
export default async function TiendaNotFound() {
  const slug = tiendaDeLaPeticion()
  const t = slug ? await cargarTienda404(slug, categoriaDeLaPeticion()) : null
  return t ? <TiendaNoEncontrada t={t} conProveedores={false} /> : <GlobalNotFound />
}
