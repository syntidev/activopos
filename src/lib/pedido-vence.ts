import { prisma } from '@/lib/prisma'
import { releaseCancelledOrder } from '@/lib/order-cancel'
import { derivePago, ORDER_PAGO_INCLUDE } from '@/lib/order-payment'

/**
 * Un pedido del catálogo/carta que nadie cobra ni cancela suelta su reserva de inventario a las N horas: pasa a 'cancelled' con motivo
 * "Vencido sin pago" y queda en la bitácora. N sale de business.settings.pedido_vence_horas (24 por defecto; 0 = nunca vence). Sin schema.
 *
 * No hay cron ni proceso aparte en el proyecto (PM2 solo corre la app): el vencimiento se revisa de forma perezosa — al leer Pedidos
 * (GET /api/orders) y al crear un pedido del catálogo (POST /api/catalog/[slug]/order). Si nadie entra, la reserva espera hasta la próxima visita.
 */

export const VENCE_HORAS_DEFAULT = 24
export const VENCE_HORAS_MAX = 24 * 30
export const MOTIVO_VENCIDO = 'Vencido sin pago'
const LOTE = 50

/** Horas configuradas (0 = desactivado). Tolera JSON viejo o malformado: cae al default. */
export function horasParaVencer(settings: unknown): number {
  const raw = (settings as Record<string, unknown> | null)?.pedido_vence_horas
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return VENCE_HORAS_DEFAULT
  return Math.min(Math.floor(raw), VENCE_HORAS_MAX)
}

/** Vence los pedidos sin pago del negocio. Devuelve cuántos venció. Nunca lanza: un fallo aquí no debe tumbar la lectura/creación. */
export async function vencerPedidosSinPago(businessId: number, ahora: Date = new Date()): Promise<number> {
  try {
    const negocio = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true } })
    const horas = horasParaVencer(negocio?.settings)
    if (horas === 0) return 0
    const limite = new Date(ahora.getTime() - horas * 3_600_000)

    // Solo pedidos que nunca avanzaron (received) y siguen por cobrar: con venta/crédito/pago ya hay una persona detrás.
    const candidatos = await prisma.order.findMany({
      where:   { business_id: businessId, origin: 'catalog', status: 'received', created_at: { lt: limite }, sale_id: null },
      include: ORDER_PAGO_INCLUDE,
      orderBy: { created_at: 'asc' },
      take:    LOTE,
    })
    const vencibles = candidatos.filter(o => derivePago(o).pago_estado === 'por_cobrar')
    if (vencibles.length === 0) return 0

    // La bitácora exige un usuario: el admin del negocio (la acción es del sistema; new_values.automatico lo deja claro).
    const admin = await prisma.user.findFirst({ where: { business_id: businessId, role: 'admin' }, orderBy: { id: 'asc' }, select: { id: true } })
    if (!admin) return 0

    let vencidos = 0
    for (const o of vencibles) {
      const hecho = await prisma.$transaction(async (tx) => {
        // Condicional: si entre la lectura y aquí alguien lo cobró/canceló, no se pisa.
        const { count } = await tx.order.updateMany({ where: { id: o.id, business_id: businessId, status: 'received', sale_id: null }, data: { status: 'cancelled' } })
        if (count === 0) return false
        await releaseCancelledOrder(tx, { businessId, userId: admin.id }, o)
        await tx.activityLog.create({
          data: {
            business_id: businessId, user_id: admin.id, action: 'order_expired', model_type: 'Order', model_id: o.id, reason: MOTIVO_VENCIDO,
            old_values: { status: 'received' }, new_values: { status: 'cancelled', automatico: true, horas, order_number: o.order_number },
          },
        })
        return true
      })
      if (hecho) vencidos++
    }
    return vencidos
  } catch (err) {
    console.error('vencerPedidosSinPago error:', err)
    return 0
  }
}
