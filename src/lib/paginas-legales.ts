import { z } from 'zod'
import { PAGINAS_AYUDA, type PaginaAyuda } from './catalog/nav'

/**
 * Páginas de ayuda del catálogo (Formas de pago, Envíos y retiro, Cambios y garantía): business.settings.paginas_legales =
 * { pagos, envios, cambios } con Markdown que escribe el negocio. Texto vacío = la página no se publica ni aparece en el pie.
 * Ningún texto de política viene escrito en el código: los PLACEHOLDERS son solo guía dentro del editor, nunca se publican.
 */
export const PAGINA_MAX_CHARS = 8000
export type PaginasLegales = Partial<Record<PaginaAyuda, string>>

export const PAGINA_TITULO: Record<PaginaAyuda, string> = { pagos: 'Formas de pago', envios: 'Envíos y retiro', cambios: 'Cambios, devoluciones y garantía' }

const texto = z.string().trim().max(PAGINA_MAX_CHARS, `Cada página admite máximo ${PAGINA_MAX_CHARS} caracteres`)
export const paginasInputSchema = z.object({ pagos: texto, envios: texto, cambios: texto })

/** Solo las páginas con texto; lectura tolerante de settings. */
export function readPaginas(settings: unknown): PaginasLegales {
  const raw = (settings as Record<string, unknown> | null)?.paginas_legales
  const r = paginasInputSchema.partial().safeParse(raw)
  if (!r.success) return {}
  return Object.fromEntries(PAGINAS_AYUDA.flatMap(k => (r.data[k] ? [[k, r.data[k]]] : []))) as PaginasLegales
}

export const paginasPublicadas = (settings: unknown): PaginaAyuda[] => PAGINAS_AYUDA.filter(k => !!readPaginas(settings)[k])

/** Texto guía del editor (placeholder): orienta qué contar; el negocio escribe lo que de verdad aplica. */
export const PAGINA_PLACEHOLDER: Record<PaginaAyuda, string> = {
  pagos: '## Divisas\n- Efectivo en USD\n- Zelle, Binance\n\n## Bolívares\n- Pago móvil y transferencia, a la tasa oficial del BCV del día\n\n## Cashea\n- Financiamiento de Cashea, sujeto a su aprobación y condiciones',
  envios: '## Retiro en tienda\n- Dirección y horario\n\n## Delivery en la isla\n- Zonas, costo y tiempo\n\n## Envíos nacionales\n- Empresa de envío y condiciones',
  cambios: '## Plazos\n- Cuántos días hay para pedir un cambio o devolución\n\n## Condiciones\n- Estado del producto, empaque, factura\n\n## Sin cambio\n- Qué productos no tienen cambio\n\n## Garantía\n- La del fabricante o distribuidor, y cómo tramitarla',
}

export type BloqueMd =
  | { tipo: 'h2' | 'h3' | 'p'; texto: string }
  | { tipo: 'ul'; items: string[] }

/** Markdown mínimo y seguro (## títulos, - listas, párrafos; **negrita** la resuelve el render): nunca produce HTML. */
export function bloquesMarkdown(md: string): BloqueMd[] {
  const out: BloqueMd[] = []
  for (const linea of md.split(/\r?\n/).map(l => l.trim())) {
    if (!linea) continue
    const h = /^(#{2,3})\s+(.+)$/.exec(linea)
    const li = /^[-*]\s+(.+)$/.exec(linea)
    const ultimo = out[out.length - 1]
    if (h) out.push({ tipo: h[1].length === 2 ? 'h2' : 'h3', texto: h[2] })
    else if (li) { if (ultimo?.tipo === 'ul') ultimo.items.push(li[1]); else out.push({ tipo: 'ul', items: [li[1]] }) }
    else out.push({ tipo: 'p', texto: linea.replace(/^#+\s*/, '') })
  }
  return out
}
