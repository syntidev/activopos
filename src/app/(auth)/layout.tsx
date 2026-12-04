import localFont from 'next/font/local'
import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'

// Mismo sistema tipográfico que la landing (src/app/(marketing)/layout.tsx): Fraunces
// display + DM Sans body. El login es "hijo de la landing", no un estilo aparte.
const fraunces = localFont({
  src: [
    { path: '../../fonts/fraunces-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '700', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '800', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--font-display',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-Fraunces-Fallback'],
})

const dmSans = localFont({
  src: [
    { path: '../../fonts/dm-sans-latin.woff2', weight: '300', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '400', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '500', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '600', style: 'normal' },
    { path: '../../fonts/dm-sans-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-sans',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-DM-Sans-Fallback'],
})

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Usuario ya logueado que cae en /login (link viejo, back del navegador) -> nunca queda
  // varado en un formulario que no necesita; se lo manda directo a su dashboard según rol.
  const session = await getSession()
  if (session) redirect(session.role === 'super_admin' ? '/businesses' : '/escritorio')

  // data-theme="light": el login deja de ser navy sólido dominante -- los tokens
  // --mkt-*/--brand/--sand resuelven a sus valores claros (:root), navy queda de acento.
  return (
    <div className={`${fraunces.variable} ${dmSans.variable}`} data-theme="light">
      {children}
    </div>
  )
}
