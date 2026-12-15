import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { RESERVA_INCLUDE, handleReservaError, requireReservasAccess } from '@/lib/reservas'
import { extrasDe, precioExtra, preciosDe, reservasDelPedido } from '@/lib/reserva-pedido'
import { maxOpenTicketsFor } from '@/lib/pos-modo-cuentas'

const r2 = (n: number): number => Math.round(n * 100) / 100

// POST /api/reservas/[id]/pos — "Cobrar en POS": deja un ticket ABIERTO en el POS con los kits del pedido + sus prendas
// extra, a precios del catálogo. No cobra ni descuenta stock: eso ocurre cuando el POS confirma el pago (status paid),
// y ahí /api/sales/[id]/pay marca las reservas como pagadas con su sale_id, método y monto (regla: stock solo con venta
// pagada). Mismo patrón que /api/quotations/[id]/convert. Idempotente: si el pedido ya tiene un borrador abierto lo devuelve.
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const access = await requireReservasAccess()
    if (access instanceof NextResponse) return access
    const { session, db } = access
    // El POS es de quien cobra: el operador de reservas (rol restringido) no abre tickets.
    if (session.role !== 'admin' && session.role !== 'super_admin') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
    const row = await db.reserva.findFirst({ where: { id }, include: RESERVA_INCLUDE })
    if (!row) return NextResponse.json({ error: 'Reserva no encontrada' }, { status: 404 })

    const rows = await reservasDelPedido(session.businessId, row)
    if (rows.some(r => r.pagado)) return NextResponse.json({ error: 'Este pedido ya está pagado' }, { status: 409 })

    const saleId = rows.find(r => r.sale_id !== null)?.sale_id ?? null
    if (saleId !== null) {
      const venta = await db.sale.findFirst({ where: { id: saleId }, select: { id: true, status: true, ticket_number: true } })
      if (venta?.status === 'draft') return NextResponse.json({ ok: true, draft_id: venta.id, ticket_number: venta.ticket_number, existente: true })
      if (venta?.status === 'paid') return NextResponse.json({ error: 'Este pedido ya fue cobrado en el POS' }, { status: 409 })
    }

    const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { max_open_tickets: true, settings: true } })
    const maxOpenTickets = maxOpenTicketsFor(business)
    if (await db.sale.count({ where: { cashier_id: session.userId, status: 'draft' } }) >= maxOpenTickets) {
      return NextResponse.json({ error: `Tienes ${maxOpenTickets} tickets abiertos en el POS — cierra uno antes de cobrar la reserva` }, { status: 409 })
    }

    // Líneas: un renglón por kit (cantidad = kits del pedido) y uno por cada prenda extra con producto. La medalla y lo
    // que no tiene producto va incluido en el kit. Precios del servidor; sin precio no se arma un cobro a ciegas.
    const extras = extrasDe(rows)
    const precios = await preciosDe(session.businessId, rows.map(r => r.kit_id), extras)
    const porKit = new Map<number, number>()
    rows.forEach(r => porKit.set(r.kit_id, (porKit.get(r.kit_id) ?? 0) + 1))
    const lineas: { product_id: number; variant_id: number | null; nombre: string; cantidad: number; precio: number }[] = []
    for (const [kitId, cantidad] of Array.from(porKit.entries())) {
      const precio = precios.producto.get(kitId)
      if (precio === null || precio === undefined) return NextResponse.json({ error: `El kit "${row.kit.name}" no tiene precio` }, { status: 422 })
      lineas.push({ product_id: kitId, variant_id: null, nombre: row.kit.name, cantidad, precio })
    }
    for (const e of extras) {
      if (!e.product_id) continue
      const precio = precioExtra(e, precios)
      if (precio === null) return NextResponse.json({ error: `La prenda "${e.nombre}" no tiene precio` }, { status: 422 })
      lineas.push({ product_id: e.product_id, variant_id: e.variant_id ?? null, nombre: e.talla ? `${e.nombre} (${e.talla})` : e.nombre, cantidad: e.cantidad, precio })
    }

    const { rate } = await getActiveRate(session.businessId)
    const productos = await prisma.product.findMany({
      where:  { id: { in: Array.from(new Set(lineas.map(l => l.product_id))) }, business_id: session.businessId },
      select: { id: true, sale_mode: true, base_unit_label: true, cost_per_unit_usd: true },
    })
    const porId = new Map(productos.map(p => [p.id, p]))
    if (lineas.some(l => !porId.has(l.product_id))) return NextResponse.json({ error: 'Un producto del pedido ya no existe en el catálogo' }, { status: 422 })

    const items = lineas.map(l => {
      const p = porId.get(l.product_id)
      const subtotal = r2(l.cantidad * l.precio)
      return {
        product_id:         l.product_id,
        variant_id:         l.variant_id,
        product_name:       l.nombre,
        sale_mode:          p?.sale_mode ?? 'unit',
        unit_label:         p?.base_unit_label ?? 'und',
        quantity:           l.cantidad,
        price_per_unit_usd: l.precio,
        cost_per_unit_usd:  p?.cost_per_unit_usd != null ? Number(p.cost_per_unit_usd) : null,
        subtotal_usd:       subtotal,
        subtotal_bs:        r2(subtotal * rate),
        rate_used:          rate,
        discount_usd:       0,
      }
    })
    const total = r2(items.reduce((s, i) => s + i.subtotal_usd, 0))

    const draft = await prisma.$transaction(async tx => {
      const s = await tx.sale.create({
        data: {
          business_id:   session.businessId,
          cashier_id:    session.userId,
          ticket_number: 'DRAFT',
          status:        'draft',
          origin:        'pos',
          total_usd:     total,
          total_bs:      r2(total * rate),
          rate_used:     rate,
          client_name:   row.cliente_nombre,
          client_phone:  row.cliente_telefono,
          sold_at:       null,
          notes:         `Reserva ${rows.map(r => r.ticket_number).join(', ')}`,
          items:         { create: items },
        },
        select: { id: true },
      })
      await tx.reserva.updateMany({ where: { id: { in: rows.map(r => r.id) }, business_id: session.businessId }, data: { sale_id: s.id } })
      return tx.sale.update({ where: { id: s.id }, data: { ticket_number: `DRF-${String(s.id).padStart(5, '0')}` }, select: { id: true, ticket_number: true } })
    })

    return NextResponse.json({ ok: true, draft_id: draft.id, ticket_number: draft.ticket_number, total_usd: total, total_bs: r2(total * rate) })
  } catch (err) {
    return handleReservaError(err, 'POST /api/reservas/[id]/pos')
  }
}
