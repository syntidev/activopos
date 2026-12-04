import localFont from 'next/font/local'

const fraunces = localFont({
  src: [
    { path: '../../fonts/fraunces-latin.woff2', weight: '700', style: 'normal' },
    { path: '../../fonts/fraunces-latin.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--font-fraunces',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-Fraunces-Fallback'],
})

export default function CatalogoLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return <div className={fraunces.variable}>{children}</div>
}
