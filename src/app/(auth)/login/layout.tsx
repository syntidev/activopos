import type { ReactNode } from 'react'
import type { Viewport } from 'next'

/**
 * /login y la entrada por PIN de la tableta del local. En la tableta real (Android + Chrome, vertical) el teclado tapaba
 * "Ingresar": con `resizes-content` el alto útil de la página se achica con el teclado y el formulario hace scroll; nada
 * queda debajo. (page.tsx es de cliente y no puede exportar `viewport`; por eso vive en este layout.)
 */
export const viewport: Viewport = { interactiveWidget: 'resizes-content' }

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children
}
