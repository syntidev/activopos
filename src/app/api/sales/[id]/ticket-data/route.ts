import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { parsePrintSettings, instagramHandle } from '@/lib/print-settings'
import type { ThermalTicketData } from '@/types/thermal'
import { readDescuentoDivisaVenta } from '@/lib/descuento-divisa-venta'
import { marcaTicket } from '@/lib/marca-ticket'
import { ticketQtyUnit } from '@/lib/printing/qty-unit'
import { readOpinionSettings, rutaOpinionTicket } from '@/lib/opinion'
import { planDelTicket, serialesDelTicket } from '@/lib/kredix/ticket'

type RouteContext = { params: { id: string } }

// Datos de una venta para la impresión térmica (QZ Tray + ESC/POS), como JSON:
// la plantilla vive en el cliente (lib/thermal-ticket.ts) y necesita números,
// no HTML. Mismo scope de tenant y mismos flags ticket_show_* que la ruta HTML
// /api/sales/[id]/ticket, que se deja intacta.
export async function GET(_req: NextRequest, { params }: RouteContext) {
  try {
    const { session, db } = await getAuthenticatedTenant()

    const id = parseInt(params.id, 10)
    if (isNaN(id)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

    const [sale, business] = await Promise.all([
      db.sale.findFirst({
        where: { id }, // business_id inyectado por el tenant layer
        include: {
          items: {
            select: {
              id:                 true,
              product_name:       true,
              quantity:           true,
              price_per_unit_usd: true,
              subtotal_usd:       true,
              subtotal_bs:        true,
              discount_usd:       true,
              variant:            { select: { valor: true } },
              // Descripción viva del producto (SaleItem no la persiste).
              product:            { select: { description: true, sale_mode: true, unit_label: true } },
            },
            orderBy: { id: 'asc' },
          },
          payments: { include: { payment_method: { select: { name: true, is_kredix: true } } } },
          cashier:  { select: { name: true } },
          // Restaurante (R4): mesa, mesonero y propinas de una venta de cuenta de mesa.
          table_order: { select: { table: { select: { label: true } }, waiter: { select: { name: true } } } },
          tips:        { select: { amount_usd: true, amount_bs: true, payment_method_id: true } },
          // Cliente elegido del listado: guarda client_id pero deja
          // client_name/client_phone en null en la venta.
          client:   { select: { name: true, phone: true } },
          // Opinión del cliente: si ya opinó, el QR no se vuelve a imprimir.
          opinion:  { select: { id: true } },
        },
      }),
      // Business es la raíz del tenant (no tiene business_id) → no se filtra.
      db.business.findUnique({
        where:  { id: session.businessId },
        select: {
          name: true, address: true, phone: true, rif: true, ticket_footer: true,
          settings: true, logo_path: true, catalog_slug: true, catalog_active: true, ticket_format: true, catalog_instagram: true,
          ticket_show_description:    true,
          ticket_show_bs:             true,
          ticket_show_foreign:        true,
          ticket_foreign_format:      true,
          ticket_show_address:        true,
          ticket_show_phone:          true,
          ticket_show_customer_data:  true,
          ticket_show_rif:            true,
          ticket_show_cashier_name:   true,
          ticket_show_bcv_rate:       true,
          ticket_show_payment_method: true,
        },
      }),
    ])

    if (!sale)     return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 })
    const tipMethods = sale.tips.length > 0 ? await db.paymentMethod.findMany({ where: { id: { in: sale.tips.map(t => t.payment_method_id) } }, select: { id: true, name: true } }) : []
    const methodName = new Map(tipMethods.map(m => [m.id, m.name]))
    if (!business) return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })

    const dd = await readDescuentoDivisaVenta(session.businessId, sale.id)
    // Puente Kredix: estado del serial por línea (mismo dato que el ticket HTML; ActivoPOS no guarda el serial).
    const kredixSerial = await serialesDelTicket(session.businessId, sale.id)
    const kredixPlan = await planDelTicket(session.businessId, sale.id)
    // Marca del negocio (lib/marca-ticket): la misma para la térmica, la imagen PNG y el ticket HTML.
    const marca = marcaTicket(business, session.businessId)
    const ticket: ThermalTicketData = {
      business: {
        name:    business.name,
        rif:     business.rif,
        address: business.address,
        phone:   business.phone,
        footer:  business.ticket_footer,
        // logo_path solo rutas internas: /uploads/ o /storage/tenants/<id de sesión>/ (validadas en marcaTicket); catalog_slug arma el QR en el cliente.
        logo_url:     marca.logoUrl,
        catalog_slug: business.catalog_slug,
        site:         marca.sitio,
        site_custom:  marca.sitioPropio,
        instagram:    parsePrintSettings(business.settings).show_instagram ? instagramHandle(business.catalog_instagram) : null,
        paper:        business.ticket_format === '58mm' || business.ticket_format === '80mm' ? business.ticket_format : null,
      },
      print: parsePrintSettings(business.settings),
      flags: {
        show_description:    business.ticket_show_description,
        show_bs:             business.ticket_show_bs,
        show_foreign:        business.ticket_show_foreign,
        foreign_format:      business.ticket_foreign_format === 'ref' ? 'ref' : 'usd',
        show_address:        business.ticket_show_address,
        show_phone:          business.ticket_show_phone,
        show_customer_data:  business.ticket_show_customer_data,
        show_rif:            business.ticket_show_rif,
        show_cashier_name:   business.ticket_show_cashier_name,
        show_bcv_rate:       business.ticket_show_bcv_rate,
        show_payment_method: business.ticket_show_payment_method,
      },
      sale: {
        ticket_number: sale.ticket_number,
        sold_at:       sale.sold_at ? sale.sold_at.toISOString() : null,
        cashier_name:  sale.cashier.name,
        client_name:   sale.client_name  ?? sale.client?.name  ?? null,
        client_phone:  sale.client_phone ?? sale.client?.phone ?? null,
        total_usd:     Number(sale.total_usd),
        total_bs:      Number(sale.total_bs),
        rate:          Number(sale.rate_used),
        // Descuento por pago en divisa: una línea aparte; cada producto se imprime sin su parte (no se cuenta dos veces).
        descuento_divisa: dd ? { usd: dd.usd, pct: dd.pct } : null,
        items: sale.items.map(item => {
          const share = dd?.lineas.get(item.id) ?? 0
          return {
            name:               item.product_name,
            variant_label:      item.variant?.valor ?? null,
            description:        item.product.description,
            quantity:           Number(item.quantity),
            // Misma regla que el ticket HTML: "0.5 kg x nombre" en lo que se mide.
            unit_label:         ticketQtyUnit(item.product.sale_mode, item.product.unit_label),
            price_per_unit_usd: Number(item.price_per_unit_usd),
            subtotal_usd:       Math.round((Number(item.subtotal_usd) + share) * 10000) / 10000,
            subtotal_bs:        Math.round((Number(item.subtotal_bs) + share * Number(sale.rate_used)) * 100) / 100,
            discount_usd:       Math.max(0, Math.round((Number(item.discount_usd) - share) * 10000) / 10000),
            ...(kredixSerial.has(item.id) ? { kredix_serial: kredixSerial.get(item.id) } : {}),
          }
        }),
        payments: sale.payments.map(p => ({ method: p.payment_method.name, amount_usd: Number(p.amount_usd), ...(p.payment_method.is_kredix ? { kredix: true } : {}) })),
        ...(kredixPlan ? { kredix_plan: kredixPlan } : {}),
        table: sale.table_order ? { label: sale.table_order.table?.label ?? '', waiter_name: sale.table_order.waiter?.name ?? null } : null,
        tips:  sale.tips.map(t => ({ method: methodName.get(t.payment_method_id) ?? '', amount_usd: Number(t.amount_usd), amount_bs: Number(t.amount_bs) })),
        // QR de opinión (opcional por ajuste): la misma ruta para la térmica y el comprobante imagen.
        opinion_path: rutaOpinionTicket(readOpinionSettings(business.settings), sale, sale.opinion !== null),
      },
    }

    return NextResponse.json({ ok: true, business_id: session.businessId, ticket })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
