import { NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { readModoCuentas } from '@/lib/pos-modo-cuentas'
import { REALIZED_SALE_STATUSES, netByProduct, netSales } from '@/lib/sales-returns'
import { ORDER_PAGO_INCLUDE, derivePago } from '@/lib/order-payment'
import { canUse, canUseRestaurante, loadEntitlementSource } from '@/lib/entitlements'
import type { CuentasCajaResponse } from '@/types/pos-cuentas'

/**
 * GET /api/pos/cuentas — datos de la columna "Cuentas de hoy" del Modo Caja restaurante (lectura, sin cambios).
 * Las cuentas ABIERTAS no salen de aquí: son los borradores del POS (GET /api/pos/drafts).
 *   por_cobrar  pedidos web del catálogo en "received" sin pago (derivePago = por_cobrar): validación humana pendiente
 *   cobradas    ventas realizadas desde que abrió la caja actual, con su método; total neto con lib/sales-returns
 *   mas_vendidos ids de producto por cantidad neta vendida en 30 días (orden de la categoría "Más vendidos")
 * 404 si el negocio no tiene el modo activo. business_id siempre de la sesión.
 */
const MAX_POR_COBRAR = 30
const MAX_COBRADAS = 60
const MAX_MAS_VENDIDOS = 24
const DIAS_MAS_VENDIDOS = 30

export async function GET(): Promise<NextResponse> {
  try {
    const { session, db } = await getAuthenticatedTenant()
    const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { name: true, settings: true } })
    if (!business || !readModoCuentas(business.settings)) return NextResponse.json({ error: 'Modo Caja no activo' }, { status: 404 })

    const desde30 = new Date(Date.now() - DIAS_MAS_VENDIDOS * 24 * 60 * 60 * 1000)
    const [register, pedidos, porProducto, source] = await Promise.all([
      db.cashRegister.findFirst({ where: { closed_at: null }, select: { opened_at: true, cashier: { select: { name: true } } } }),
      db.order.findMany({
        where:   { origin: 'catalog', status: 'received' }, // business_id inyectado por el tenant layer
        include: { items: { select: { id: true } }, ...ORDER_PAGO_INCLUDE },
        orderBy: { created_at: 'asc' },
        take:    MAX_POR_COBRAR,
      }),
      netByProduct(session.businessId, desde30),
      loadEntitlementSource(session.businessId),
    ])

    const [ventas, neto] = register
      ? await Promise.all([
          db.sale.findMany({
            where:   { status: { in: [...REALIZED_SALE_STATUSES] }, sold_at: { gte: register.opened_at } },
            select:  { id: true, ticket_number: true, client_name: true, total_usd: true, total_bs: true, sold_at: true, payments: { select: { payment_method: { select: { name: true } } } } },
            orderBy: { sold_at: 'desc' },
            take:    MAX_COBRADAS,
          }),
          netSales(session.businessId, register.opened_at),
        ])
      : [[], null]

    const body: CuentasCajaResponse = {
      ok: true,
      negocio: business.name,
      kds_activo: !!source && (canUseRestaurante(source) || canUse(source, 'kds')),
      caja: register ? { abierta_desde: register.opened_at.toISOString(), usuario: register.cashier.name } : null,
      por_cobrar: pedidos
        .filter(o => derivePago(o).pago_estado === 'por_cobrar')
        .map(o => ({
          id:           o.id,
          order_number: o.order_number,
          cliente:      o.client_name,
          platos:       o.items.length,
          total_usd:    Number(o.total_usd),
          total_bs:     Number(o.total_bs),
          creado:       o.created_at.toISOString(),
          pago_declarado: o.payment_kind,
        })),
      cobradas: ventas.map(v => ({
        id:        v.id,
        ticket:    v.ticket_number,
        cliente:   v.client_name,
        total_usd: Number(v.total_usd),
        total_bs:  Number(v.total_bs),
        metodo:    Array.from(new Set(v.payments.map(p => p.payment_method.name))).join(' + ') || '—',
        cobrada:   (v.sold_at ?? new Date()).toISOString(),
      })),
      cobrado_total: neto ? { usd: neto.net.usd, bs: neto.net.bs } : { usd: 0, bs: 0 },
      mas_vendidos: Array.from(porProducto.entries())
        .filter(([, d]) => d.netQty > 0)
        .sort((a, b) => b[1].netQty - a[1].netQty)
        .slice(0, MAX_MAS_VENDIDOS)
        .map(([id]) => id),
    }
    return NextResponse.json(body)
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
