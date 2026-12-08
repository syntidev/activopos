import type { TenantPrisma } from '@/lib/prisma-tenant'
import type { GuideDTO } from '@/types/restaurante'

/**
 * Pasos de "Para empezar a usar el salón". Todo sale de los datos reales del negocio: nada se marca a mano,
 * así que el paso se tilda solo cuando de verdad queda hecho (y se destilda si alguien lo deshace).
 */
export async function loadGuide(db: TenantPrisma, businessId: number): Promise<GuideDTO> {
  const [areas, tables, stations, routed, waiters, kitchen, sentItems] = await Promise.all([
    db.serviceArea.count({ where: { active: true } }),
    db.diningTable.count({ where: { active: true } }),
    db.prepStation.count({ where: { active: true } }),
    db.category.count({ where: { active: true, requires_preparation: true } }),
    db.user.count({ where: { role: 'waiter', is_active: true } }),
    db.user.count({ where: { role: 'kitchen', is_active: true } }),
    // OrderItem no lleva business_id: se aísla por la cuenta (origin = table) del negocio de la sesión.
    db.orderItem.count({ where: { sent_at: { not: null }, order: { business_id: businessId, origin: 'table' } } }),
  ])
  return {
    areas_tables: areas > 0 && tables > 0,
    stations:     stations > 0,
    routing:      routed > 0,
    users:        waiters > 0 && kitchen > 0,
    test_order:   sentItems > 0,
  }
}
