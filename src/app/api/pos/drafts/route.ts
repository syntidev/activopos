import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { draftItemSchema } from '@/lib/draft-schema'
import { redactSaleForRole } from '@/lib/redact'
import { resolveLinePrice, VARIANT_PRICING_SELECT } from '@/lib/pricing'
import { priceModeSchema } from '@/lib/price-mode'
import { maxOpenTicketsFor } from '@/lib/pos-modo-cuentas'
import { alcanceCuentas, readModoMesero } from '@/lib/pos-modo-mesero'

const createDraftSchema = z.object({
  items: z.array(draftItemSchema).min(0).default([]),
  notes: z.string().max(500).optional(),
  price_mode: priceModeSchema.default('bcv'),
  // Cliente del ticket: se guarda en el borrador para que el cobro conserve client_id (se valida contra el negocio de la sesión).
  client_id: z.number().int().positive().nullable().optional(),
  // Modo Caja "+ Nueva": la cuenta nace ya con su etiqueta (mesa o nombre), sin esperar al primer plato. Mismo tope que el PATCH.
  label: z.string().trim().max(20).optional(),
})

// Tope configurable por negocio (Configuración > General) -- reemplaza el
// MAX_DRAFTS=5 fijo. Default 5 en DB, así que un negocio sin configurar
// se comporta igual que antes. Con el Modo Caja restaurante sube a 50 (lib/pos-modo-cuentas).
async function getTopes(businessId: number): Promise<{ maxOpenTickets: number; compartidas: boolean }> {
  const business = await prisma.business.findUnique({
    where:  { id: businessId },
    select: { max_open_tickets: true, settings: true },
  })
  return { maxOpenTickets: maxOpenTicketsFor(business), compartidas: readModoMesero(business?.settings) }
}

/** Con el modo mesero, el salón entero cabe en la lista: cuentas con etiqueta de todos, más las propias. */
const MAX_CUENTAS_SALON = 200

/* ── GET /api/pos/drafts — borradores del cajero; con el Modo mesero, además las cuentas con etiqueta del salón ── */

export async function GET() {
  try {
    const { session, db } = await getAuthenticatedTenant()
    const { maxOpenTickets, compartidas } = await getTopes(session.businessId)

    const drafts = await db.sale.findMany({
      // business_id inyectado por el tenant layer
      where:   { status: 'draft', ...alcanceCuentas(session.userId, compartidas) },
      include: { items: true, cashier: { select: { id: true, name: true, role: true } } },
      orderBy: { created_at: 'desc' },
      take:    compartidas ? MAX_CUENTAS_SALON : maxOpenTickets,
    })

    // El POS lo llama al montar con el usuario en sesion: sin redactar, el
    // cajero (y el mesero) recibiria el costo de cada item en cada carga de pantalla.
    return NextResponse.json({
      ok: true,
      drafts: drafts.map(({ cashier, ...d }) => redactSaleForRole({
        ...d,
        // Quién abrió la cuenta: la caja la marca con un ícono de tableta si fue un mesero.
        abierta_por: { id: cashier.id, nombre: cashier.name, rol: cashier.role },
      }, session.role)),
    })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}

/* ── POST /api/pos/drafts — create new empty draft ── */

export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  try {
    const body = createDraftSchema.parse(await req.json())
    // El mesero abre SIEMPRE con mesa o nombre (sin etiqueta la cuenta no se compartiría con la caja) y no asigna clientes.
    if (session.role === 'mesero') {
      if (!body.label) return NextResponse.json({ error: 'Ponle mesa o nombre a la cuenta' }, { status: 400 })
      if (body.client_id != null) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
    }

    // FIX 3: active rate fetched before transaction — avoids holding pool connection during network call
    const { rate } = await getActiveRate(session.businessId)

    const { maxOpenTickets } = await getTopes(session.businessId)

    const draft = await prisma.$transaction(async (tx) => {
      const count = await tx.sale.count({
        where: { business_id: session.businessId, cashier_id: session.userId, status: 'draft' },
      })
      if (count >= maxOpenTickets) {
        throw new Error(`MAX_DRAFTS:${maxOpenTickets}`)
      }

      let clientData: { client_id: number; client_name: string } | undefined
      if (body.client_id != null) {
        const c = await tx.client.findFirst({ where: { id: body.client_id, business_id: session.businessId }, select: { id: true, name: true } })
        if (!c) throw new Error('CLIENT_NOT_FOUND')
        clientData = { client_id: c.id, client_name: c.name }
      }

      // Fetch prices from DB if items provided
      let saleItemsData: {
        product_id: number; product_name: string; sale_mode: string; unit_label: string
        quantity: number; price_per_unit_usd: number; cost_per_unit_usd: number | null; subtotal_usd: number
        subtotal_bs: number; rate_used: number; discount_usd: number; variant_id?: number; price_source: string; nota: string | null
      }[] = []

      if (body.items.length > 0) {
        const productIds = Array.from(new Set(body.items.map(i => i.product_id)))
        const products   = await tx.product.findMany({
          where:  { id: { in: productIds }, business_id: session.businessId, active: true },
          select: {
            id: true, name: true, sale_mode: true, unit_label: true, price_per_unit_usd: true, price_per_kg_usd: true, cost_per_unit_usd: true,
            wholesale_price_usd: true, wholesale_price_per_kg_usd: true,
          },
        })
        if (products.length !== productIds.length) throw new Error('PRODUCT_NOT_FOUND')
        const productMap = new Map(products.map(p => [p.id, p]))

        // DT-15: el precio ignoraba la variante. Regla única en lib/pricing.ts.
        const variantIds = body.items
          .map(i => i.variant_id)
          .filter((v): v is number => v != null)
        const variants = variantIds.length > 0
          ? await tx.productVariant.findMany({
              where:  { id: { in: variantIds }, is_active: true },
              select: { id: true, product_id: true, ...VARIANT_PRICING_SELECT },
            })
          : []
        const variantMap = new Map(variants.map(v => [v.id, v]))

        saleItemsData = body.items.map(item => {
          const p        = productMap.get(item.product_id)!
          const variant  = item.variant_id != null ? variantMap.get(item.variant_id) : undefined
          if (item.variant_id != null && variant?.product_id !== p.id) throw new Error('VARIANT_INVALID')
          const { price: priceUsd, source: priceSource } = resolveLinePrice(p, variant, { mode: body.price_mode, saleMode: p.sale_mode })
          if (priceUsd <= 0) throw new Error('PRICE_MISSING')
          const subtotal_usd = Math.max(0, item.quantity * priceUsd - item.discount_usd)
          return {
            product_id:         item.product_id,
            product_name:       p.name,
            sale_mode:          p.sale_mode,
            unit_label:         p.unit_label,
            quantity:           item.quantity,
            price_per_unit_usd: priceUsd,
            // costo desconocido = NULL (igual que POST /api/sales); con 0 se contaría como ganancia ficticia.
            cost_per_unit_usd:  p.cost_per_unit_usd != null ? Number(p.cost_per_unit_usd) : null,
            subtotal_usd:       Math.round(subtotal_usd * 100) / 100,
            subtotal_bs:        Math.round(subtotal_usd * rate * 100) / 100,
            rate_used:          rate,
            discount_usd:       item.discount_usd,
            price_source:       priceSource,
            nota:               item.nota || null,
            ...(item.variant_id != null && { variant_id: item.variant_id }),
          }
        })
      }

      const total_usd = saleItemsData.reduce((acc, i) => acc + i.subtotal_usd, 0)
      const total_bs  = Math.round(total_usd * rate * 100) / 100

      // Create with placeholder ticket, then update to DRF-{id}
      const s = await tx.sale.create({
        data: {
          business_id:   session.businessId,
          cashier_id:    session.userId,
          ticket_number: 'DRAFT',
          status:        'draft',
          origin:        'pos',
          price_mode:    body.price_mode,
          ...(clientData ?? {}),
          total_usd,
          total_bs,
          rate_used:     rate,
          notes:         body.notes ?? null,
          draft_label:   body.label || null,
          ...(saleItemsData.length > 0 && {
            items: { create: saleItemsData },
          }),
        },
        include: { items: true },
      })

      return tx.sale.update({
        where:   { id: s.id },
        data:    { ticket_number: `DRF-${String(s.id).padStart(5, '0')}` },
        include: { items: true },
      })
    })

    // Mismo dato que el GET: quién abrió la cuenta (el Modo mesero filtra "Mis cuentas" con él desde el primer momento).
    return NextResponse.json({
      ok: true,
      draft: redactSaleForRole({ ...draft, abierta_por: { id: session.userId, nombre: session.name, rol: session.role } }, session.role),
    }, { status: 201 })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
    }
    if (err instanceof Error) {
      // FIX 8: 409 → 400 — quota rejection is a client error, not a conflict
      if (err.message.startsWith('MAX_DRAFTS')) {
        const max = err.message.split(':')[1] ?? '5'
        return NextResponse.json({ error: `Máximo ${max} tickets abiertos por cajero` }, { status: 400 })
      }
      if (err.message === 'CLIENT_NOT_FOUND')  return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 400 })
      if (err.message === 'PRODUCT_NOT_FOUND') return NextResponse.json({ error: 'Producto no encontrado' }, { status: 400 })
      if (err.message === 'PRICE_MISSING')     return NextResponse.json({ error: 'Precio no configurado' }, { status: 400 })
      if (err.message === 'VARIANT_INVALID')   return NextResponse.json({ error: 'Variante inválida para el producto' }, { status: 400 })
    }
    console.error('drafts POST:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
