/**
 * Catálogo estándar 360 (v2): interruptor por negocio y formatos compartidos. Sin Prisma: lo importan servidor y cliente.
 * Interruptor: settings.catalogo_v2 === true (lo cambia el dueño en Configuración › Tema Visual). Ausente o false = diseño actual.
 * Solo aplica a catalog_template='generic': premium y Carta nunca lo leen.
 */
import { fmtBsTexto } from '@/lib/format-bs'
import type { PedidoRecibidoV2 } from '@/types/catalogo-v2'

export function catalogoV2Activo(settings: unknown): boolean {
  return ((settings ?? {}) as Record<string, unknown>).catalogo_v2 === true
}

/**
 * Paso de la venta por peso en el catálogo 360 (kg) — UNA sola constante para portada, listado y ficha v2.
 * Hoy 0,5 kg (5 pasos del POS, WEIGHT_STEP = 0,1) para que el cliente no toque cinco veces el "+". DECISIÓN PENDIENTE DE CARLOS:
 * si se elige el paso del POS, cambiar solo este valor (0.1); los controles, la barra y el pedido lo leen de aquí.
 * El primer "+" agrega este paso; el servidor valida la cantidad decimal al crear el pedido.
 */
export const WEIGHT_STEP_CATALOGO_V2 = 0.5

/** Anchos (px) de las fotos de la ficha 360 (srcset). GET /api/catalog/[slug]/foto/[id] solo sirve estos. */
export const FOTO_ANCHOS = [400, 720, 1080] as const

/** Redondeo a gramos: evita 0.30000000000000004 al sumar pasos. */
export const redondearKg = (n: number): number => Math.round(n * 1000) / 1000

/** "0,5 kg", "1 kg", "1,25 kg" (coma decimal, como el resto de la pantalla). */
export const fmtKg = (n: number): string => `${redondearKg(n).toLocaleString('es-VE', { maximumFractionDigits: 3 })} kg`

export const fmtUsd = (n: number): string =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Bs con el formato único de pantalla y WhatsApp (src/lib/format-bs.ts). */
export const fmtBs = (usd: number, tasa: number): string => fmtBsTexto(usd * tasa)

/* ── Pedido recibido: tarjeta persistente tras enviar (localStorage por negocio, siempre en try/catch) ── */

const CLAVE = 'activopos:pedido-recibido:'
/** Igual que el vencimiento por defecto del pedido sin pago (pedido_vence_horas = 24). */
const VIGENCIA_MS = 24 * 3600 * 1000

export function leerPedidosRecibidos(slug: string, ahora: number = Date.now()): PedidoRecibidoV2[] {
  try {
    const raw = window.localStorage.getItem(CLAVE + slug)
    if (!raw) return []
    const lista = JSON.parse(raw) as unknown
    if (!Array.isArray(lista)) return []
    return lista.filter((p): p is PedidoRecibidoV2 =>
      !!p && typeof p === 'object' && typeof (p as PedidoRecibidoV2).numero === 'string'
      && typeof (p as PedidoRecibidoV2).totalUsd === 'number' && typeof (p as PedidoRecibidoV2).creado === 'string'
      && ahora - Date.parse((p as PedidoRecibidoV2).creado) < VIGENCIA_MS,
    )
  } catch {
    return []
  }
}

export function guardarPedidoRecibido(slug: string, pedido: PedidoRecibidoV2): void {
  try {
    const lista = [pedido, ...leerPedidosRecibidos(slug).filter(p => p.numero !== pedido.numero)].slice(0, 5)
    window.localStorage.setItem(CLAVE + slug, JSON.stringify(lista))
  } catch { /* sin localStorage: la tarjeta vive solo en esta visita */ }
}

export function descartarPedidoRecibido(slug: string, numero: string): void {
  try {
    const lista = leerPedidosRecibidos(slug).filter(p => p.numero !== numero)
    window.localStorage.setItem(CLAVE + slug, JSON.stringify(lista))
  } catch { /* nada que hacer */ }
}
