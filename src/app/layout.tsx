import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import { ThemeProvider } from 'next-themes'
import '@/styles/globals.css'
import '@/fonts/fallbacks.css'

const inter = localFont({
  src: [
    { path: '../fonts/inter-latin.woff2', weight: '100 900', style: 'normal' },
  ],
  variable: '--font-sans',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-Inter-Fallback'],
})

// --font-fraunces, no --font-display: ese nombre ya lo usa tokens.css como token
// de diseño, y la clase de next/font lo pisaba dentro de <body>. globals.css
// conecta los dos. Mismo nombre que ya usa catalogo/layout.tsx.
const fraunces = localFont({
  src: [
    { path: '../fonts/fraunces-latin.woff2', weight: '700', style: 'normal' },
    { path: '../fonts/fraunces-latin.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-fraunces',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['GF-Fraunces-Fallback'],
})

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#EF8E01',
}

export const metadata: Metadata = {
  title: {
    default: 'ActivoPOS',
    template: '%s | ActivoPOS',
  },
  description: 'Tu sistema de control de ventas e inventario. No reemplaza tu facturación SENIAT — la complementa.',
  manifest: '/site.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'ActivoPOS',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-96x96.png', sizes: '96x96', type: 'image/png' },
      { url: '/activopos-logo-icon.svg', type: 'image/svg+xml' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180' },
    ],
  },
  other: {
    'meta-author': 'ActivoPOS — synti.dev',
    'geo.region':    'VE',
    'geo.placename': 'Venezuela',
  },
  // NO poner 'robots' dentro de other: — other es passthrough crudo, emite un
  // <meta name="robots"> extra que NO participa del merge de Next y sobrevive a
  // los override de cada page. Rompia el noindex de /privacidad y /terminos.
  robots: {
    index:  true,
    follow: true,
    googleBot: {
      index:  true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet':       -1,
      'max-video-preview': -1,
    },
  },
  openGraph: {
    locale: 'es_VE',
    alternateLocale: ['es_ES'],
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body className={`${inter.variable} ${fraunces.variable}`}>
        <ThemeProvider
          attribute="data-theme"
          defaultTheme="light"
          enableSystem={false}
          storageKey="activopos-theme"
          themes={['light', 'dark']}
          disableTransitionOnChange={false}
        >
          {children}
        </ThemeProvider>
        <script
          dangerouslySetInnerHTML={{
            __html: `if('serviceWorker'in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{})})}`
          }}
        />
      </body>
    </html>
  )
}
