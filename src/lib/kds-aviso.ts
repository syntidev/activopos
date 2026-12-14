import { prisma } from '@/lib/prisma'
import { canUse, canUseRestaurante, loadEntitlementSource } from '@/lib/entitlements'

/**
 * Aviso "No enviado a cocina" de un pedido de la carta. Regla de Carlos: un pedido web nunca va a cocina solo por haber entrado; una
 * persona lo envía tras confirmar el pago o autorizar el crédito (POST /api/orders/[id]/enviar-cocina). Mientras no esté enviado, el
 * panel lo dice y explica por qué (derivado, sin guardar nada). null = nada que avisar (ya enviado, no es de la carta, o ya terminó).
 */

export interface PedidoParaAviso {
  id:           number
  origin:       string | null
  status:       string
  send_to_kds:  boolean
  /** Derivado de la venta enlazada (derivePago). */
  pago_estado?: string
  items:        ReadonlyArray<{ product_id: number; kds_status?: string | null }>
}

const ACTIVOS: readonly string[] = ['received']

export const MOTIVO_PENDIENTE = 'Pendiente de validación (pago o crédito)'
export const MOTIVO_FALTA_ENVIAR = 'Validado: falta enviarlo a cocina'
export const MOTIVO_SIN_KDS = 'la cocina en pantalla (KDS) no está activa en tu plan o en Configuración › Módulos'

export const yaEnCocina = (p: Pick<PedidoParaAviso, 'send_to_kds' | 'items'>): boolean => p.send_to_kds || p.items.some(i => i.kds_status != null)
export const validado = (pagoEstado: string | undefined): boolean => pagoEstado === 'cobrado' || pagoEstado === 'a_credito'

/** Mapa pedido → motivo, solo con los pedidos que merecen aviso. Una consulta de negocio por lote. */
export async function avisosNoEnviadoACocina(businessId: number, pedidos: readonly PedidoParaAviso[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const candidatos = pedidos.filter(p => p.origin === 'catalog' && ACTIVOS.includes(p.status) && !yaEnCocina(p))
  if (candidatos.length === 0) return out

  const [business, source] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId }, select: { catalog_template: true } }),
    loadEntitlementSource(businessId),
  ])
  if (business?.catalog_template !== 'carta') return out // solo la carta vende platos de cocina; una tienda no necesita cocina
  const kdsOk = !!source && (canUseRestaurante(source) || canUse(source, 'kds'))

  for (const p of candidatos) {
    out.set(p.id, !kdsOk ? MOTIVO_SIN_KDS : validado(p.pago_estado) ? MOTIVO_FALTA_ENVIAR : MOTIVO_PENDIENTE)
  }
  return out
}
