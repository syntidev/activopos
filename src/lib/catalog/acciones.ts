/**
 * Acciones de la página (abrir búsqueda, abrir Info) que el pie y la barra piden sin conocer al grid: la página que las
 * tiene las registra; si ninguna lo hizo, `ejecutarAccion` devuelve false y el llamador navega a la ruta de nav.ts.
 */
export type AccionCatalogo = 'buscar' | 'info'

const registro = new Map<AccionCatalogo, () => void>()

export function registrarAccion(accion: AccionCatalogo, fn: () => void): () => void {
  registro.set(accion, fn)
  return () => { if (registro.get(accion) === fn) registro.delete(accion) }
}

export function ejecutarAccion(accion: AccionCatalogo): boolean {
  const fn = registro.get(accion)
  if (!fn) return false
  fn()
  return true
}
