import { prisma } from '@/lib/prisma'
import { canUse, loadEntitlementSource } from '@/lib/entitlements'

/**
 * Pedido de la carta que NO llegó a la pantalla de cocina. send_to_kds se decide al crear el pedido (algún plato en una categoría con
 * "requiere preparación" Y derecho/módulo KDS) y falla en silencio: el pedido se acepta, la cocina nunca lo ve. Este aviso lo hace visible
 * en el panel SIN guardar nada (se deriva de los platos del pedido y de la configuración actual) y sin rechazar la compra.
 * null = no hay nada que avisar (el pedido sí fue a cocina, no es de la carta, ya terminó, o ningún plato lleva preparación).
 */

export interface PedidoParaAviso {
  id:          number
  origin:      string | null
  status:      string
  send_to_kds: boolean
  items:       ReadonlyArray<{ product_id: number }>
}

const ACTIVOS: readonly string[] = ['received', 'preparing', 'ready']

export const MOTIVO_SIN_PREPARACION = 'ningún plato está en una categoría con "Requiere preparación" (Productos › Categorías)'
export const MOTIVO_SIN_KDS = 'la cocina en pantalla (KDS) no está activa en tu plan o en Configuración › Módulos'
export const MOTIVO_ANTES_DE_ACTIVAR = 'el pedido entró antes de activar la cocina para estos platos'

/** Mapa pedido → motivo, solo con los pedidos que merecen aviso. Una consulta de negocio + una de platos, por lote. */
export async function avisosNoEnviadoACocina(businessId: number, pedidos: readonly PedidoParaAviso[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const candidatos = pedidos.filter(p => p.origin === 'catalog' && !p.send_to_kds && ACTIVOS.includes(p.status))
  if (candidatos.length === 0) return out

  const [business, source] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId }, select: { catalog_template: true } }),
    loadEntitlementSource(businessId),
  ])
  if (business?.catalog_template !== 'carta') return out // solo la carta vende platos de cocina; una tienda no necesita cocina

  const productIds = Array.from(new Set(candidatos.flatMap(p => p.items.map(i => i.product_id))))
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, business_id: businessId },
    select: { id: true, category: { select: { requires_preparation: true } } },
  })
  const prep = new Map(products.map(p => [p.id, p.category?.requires_preparation === true]))
  const kdsOk = !!source && canUse(source, 'kds')

  for (const p of candidatos) {
    const llevaPreparacion = p.items.some(i => prep.get(i.product_id) === true)
    // Un pedido de bebidas o de platos que no se cocinan no necesita cocina (no se avisa); sí uno donde ningún plato tiene la marca:
    // en una carta eso casi siempre es la configuración que falta.
    out.set(p.id, !llevaPreparacion ? MOTIVO_SIN_PREPARACION : !kdsOk ? MOTIVO_SIN_KDS : MOTIVO_ANTES_DE_ACTIVAR)
  }
  return out
}
