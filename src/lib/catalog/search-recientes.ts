/**
 * Búsquedas recientes del visitante, por catálogo, SOLO en su navegador (localStorage). Sin datos personales:
 * textos que parecen teléfono, cédula o correo no se guardan. Todo va en try/catch: sin storage no hay recientes.
 */
const KEY = 'activopos:buscar:'
export const RECIENTES_MAX = 6
const SENSITIVE_RE = /\d{6,}|@/

export function leerRecientes(slug: string): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY + slug) ?? '[]')
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, RECIENTES_MAX) : []
  } catch { return [] }
}

export function recordarBusqueda(slug: string, q: string): void {
  const term = q.trim().slice(0, 60)
  if (term.length < 2 || SENSITIVE_RE.test(term)) return
  try { localStorage.setItem(KEY + slug, JSON.stringify([term, ...leerRecientes(slug).filter(r => r !== term)].slice(0, RECIENTES_MAX))) } catch { /* sin recientes */ }
}

export function borrarRecientes(slug: string): void {
  try { localStorage.removeItem(KEY + slug) } catch { /* nada que borrar */ }
}
