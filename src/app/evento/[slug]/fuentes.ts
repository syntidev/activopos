import localFont from 'next/font/local'

// Sistema 200K: titulos y logotipo en Rubik Doodle Shadow, acentos en Caveat 700; el texto sigue en Inter (--font-sans, global).
// Locales (sin CDN): el subdominio del evento no debe depender de Google.
const titulo = localFont({ src: '../../../fonts/rubik-doodle-shadow-latin.woff2', weight: '400', variable: '--font-v200-titulo', display: 'swap' })
// Solo "200K" (digitos y K, 16 KB): lo usan la antesala (LCP) y el logotipo; el titulo completo pesa 115 KB.
const logo = localFont({ src: '../../../fonts/rubik-doodle-shadow-200k.woff2', weight: '400', variable: '--font-v200-logo', display: 'swap' })
const acento = localFont({ src: '../../../fonts/caveat-latin-700.woff2', weight: '700', variable: '--font-v200-acento', display: 'swap' })

/** Clases que declaran --font-v200-titulo y --font-v200-acento en el elemento raiz de la antesala y de la landing. */
export const fuentesV200 = `${titulo.variable} ${logo.variable} ${acento.variable}`
/** La antesala no pinta titulos: solo el logotipo y los acentos. */
export const fuentesAntesala = `${logo.variable} ${acento.variable}`
