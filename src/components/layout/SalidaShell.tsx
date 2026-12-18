'use client'

import { createContext, useContext } from 'react'
import type { SalidaShellMesero } from '@/types/shell-mesero'

/** Lo entrega MeseroShell (variante 'mesero'); null en el panel de admin y cajero, que tienen su propia cabecera. */
export const SalidaShellContext = createContext<SalidaShellMesero | null>(null)

export function useSalidaShell(): SalidaShellMesero | null {
  return useContext(SalidaShellContext)
}
