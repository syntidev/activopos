import { getSession } from '@/lib/auth'
import { canUseRestaurante, loadEntitlementSource } from '@/lib/entitlements'
import localFont from 'next/font/local'
import KdsLegacy from './KdsLegacy'
import { EstacionKds } from './EstacionKds'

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

/**
 * /kds: con el módulo Restaurante, el KDS por estación (la cocina siempre; el admin también, con enlace a los pedidos normales
 * en ?vista=pedidos). Sin el módulo, el KDS de siempre, intacto.
 */
export default async function KdsPage({ searchParams }: { searchParams: { vista?: string } }) {
  const session = await getSession()
  const business = session ? await loadEntitlementSource(session.businessId) : null
  const restaurante = session !== null && business !== null && canUseRestaurante(business)
  const porEstacion = restaurante && (session.role === 'kitchen' || searchParams.vista !== 'pedidos')
  if (!porEstacion) return <KdsLegacy />
  // Caja entra directo al Despacho (todas las comandas, con "Listo" y "Entregado"); el administrador lo abre desde la barra.
  const isAdmin = session.role === 'admin' || session.role === 'super_admin'
  const dispatch = session.role === 'cashier' || (isAdmin && searchParams.vista === 'despacho')
  return (
    <div data-restaurante="" className={`${ui.variable} ${mono.variable}`}>
      <EstacionKds isAdmin={isAdmin} dispatch={dispatch} />
    </div>
  )
}
