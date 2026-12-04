import { notFound } from 'next/navigation'
import localFont from 'next/font/local'
import { getSession, type SessionPayload } from '@/lib/auth'
import { canUseRestaurante, loadEntitlementSource } from '@/lib/entitlements'

/**
 * Pieza común de las páginas del módulo Restaurante (plano y configuración):
 * las dos tipografías del módulo (dirección "el color es atención") y la puerta
 * de servidor. Los tokens viven en tokens.css bajo [data-restaurante].
 */

const ui = localFont({
  src: [
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '500', style: 'normal' },
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../../fonts/instrument-sans-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-rs-ui',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-Instrument-Sans-Fallback'],
})
const mono = localFont({
  src: [
    { path: '../../../fonts/ibm-plex-mono-latin-500.woff2', weight: '500', style: 'normal' },
    { path: '../../../fonts/ibm-plex-mono-latin-600.woff2', weight: '600', style: 'normal' },
    { path: '../../../fonts/ibm-plex-mono-latin-700.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-rs-mono',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-IBM-Plex-Mono-Fallback'],
})

/** Clases que cargan ambas fuentes; van en el mismo elemento que data-restaurante. */
export const rsFontClasses = `${ui.variable} ${mono.variable}`

/** Sin el flag del negocio o sin el derecho del plan, la ruta no existe (404). Esconder el link no basta: alguien puede escribir la URL. */
export async function gateRestaurante(): Promise<SessionPayload> {
  const session = await getSession()
  const business = session ? await loadEntitlementSource(session.businessId) : null
  if (!session || !business || !canUseRestaurante(business)) notFound()
  return session
}
