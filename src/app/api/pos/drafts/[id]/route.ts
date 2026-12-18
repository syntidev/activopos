import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { draftItemSchema } from '@/lib/draft-schema'
import { checkAndIncrementPinAttempts, clearPinAttempts, verifyPin } from '@/lib/pin-rate-limit'
import { redactSaleForRole } from '@/lib/redact'
import { resolveLinePrice, VARIANT_PRICING_SELECT } from '@/lib/pricing'
import { priceModeSchema } from '@/lib/price-mode'
import { FinancingError, reconcileFinancingAfterItemsChangeTx } from '@/lib/ticket-financing'
import { ACCION_PRECIO_MANUAL, overridesYaAutorizados } from '@/lib/precio-manual'
import { SIN_PERMISO_ACCIONES, alcanceCuentas, permiteAccionesCuenta, readModoMesero } from '@/lib/pos-modo-mesero'
import { ACCIONES_MARCHADO, claveLinea, parseMarchado } from '@/lib/comanda'

const patchItemSchema = draftItemSchema.extend({
  unit_price_override: z.number().positive().optional(),
  override_reason:     z.string().max(255).optional(),
})

const patchSchema = z.object({
  items:             z.array(patchItemSchema).min(0),
  notes:             z.string().max(500).optional(),
  label:             z.string().trim().max(20).optional(),
  override_auth_pin: z.string().min(1).max(20).optional(),
  // Si falta se conserva el modo que ya tiene la venta (cambiarlo sin tocar líneas: PATCH /api/sales/[id]/price-mode).
  price_mode:        priceModeSchema.optional(),
  // Cliente del ticket: se guarda en el borrador para que el cobro (PATCH /pay) conserve client_id. Omitido = no se toca;
  // null = quita al cliente. Se valida contra el negocio de la sesión.
  client_id:         z.number().int().positive().nullable().optional(),
})

type Context = { params: { id: string } }

/** Con el Modo mesero las cuentas con etiqueta son del salón: la caja y las tabletas trabajan la misma (lib/pos-modo-mesero). */
async function cuentasCompartidas(businessId: number): Promise<boolean> {
  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true } })
  return readModoMesero(b?.settings)
}

/* ── PATCH /api/pos/drafts/[id] — replace items in a draft ── */

export async function PATCH(req: NextRequest, { params }: Context) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const draftId = parseInt(params.id, 10)
  if (isNaN(draftId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  try {
    const body = patchSchema.parse(await req.json())

    // Mesero: solo líneas, cantidades y notas. Nada de dinero (precio manual, modo de precio, cliente) ni quitar la etiqueta
    // (sin etiqueta la cuenta dejaría de verse en la caja).
    if (session.role === 'mesero') {
      if (body.items.some(i => i.unit_price_override != null || (i.discount_usd ?? 0) > 0) || body.client_id !== undefined || body.price_mode !== undefined || body.override_auth_pin) {
        return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
      }
      if (body.label !== undefined && !body.label) return NextResponse.json({ error: 'Ponle mesa o nombre a la cuenta' }, { status: 400 })
    }
    const compartidas = await cuentasCompartidas(session.businessId)
    // Renombrar la cuenta (mesa o nombre) es una de las acciones de la cuenta: el mesero la tiene si el dueño no la apagó.
    const meseroRenombra = session.role === 'mesero' && body.label !== undefined
    const puedeRenombrar = !meseroRenombra || permiteAccionesCuenta(session.role,
      (await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true } }))?.settings)

    // Validate price override authorization before the transaction.
    // Un precio manual que ya estaba autorizado en este borrador (misma línea, mismo precio) no vuelve a pedir PIN, y con
    // "Permitir a cajeros modificar precios sin PIN" no se pide (igual que POST /api/sales). Ver lib/precio-manual.ts.
    const hasOverride = body.items.some(i => i.unit_price_override != null)
    let autorizadoPor: { id: number; role: string } | null = null
    const pidePin = hasOverride && session.role === 'cashier'
      && !(await prisma.business.findUnique({ where: { id: session.businessId }, select: { allow_cashier_price_override: true } }))?.allow_cashier_price_override
      && !(await overridesYaAutorizados(prisma, { businessId: session.businessId, cashierId: session.userId }, draftId, body.items))
    if (pidePin) {
      if (!body.override_auth_pin) {
        return NextResponse.json(
          { error: 'Se requiere PIN de administrador para modificar precios' },
          { status: 403 }
        )
      }
      // Rate limit keyed on userId — draftId would allow bypass by rotating drafts
      const limited = await checkAndIncrementPinAttempts(session.businessId, session.userId)
      if (limited) {
        return NextResponse.json(
          { error: 'Demasiados intentos. Espere 5 minutos.' },
          { status: 429 }
        )
      }
      const authorizer = await verifyPin(session.businessId, body.override_auth_pin)
      if (!authorizer) {
        return NextResponse.json({ error: 'PIN incorrecto' }, { status: 401 })
      }
      if (authorizer.role === 'cashier') {
        return NextResponse.json(
          { error: 'El PIN ingresado no corresponde a un administrador' },
          { status: 403 }
        )
      }
      await clearPinAttempts(session.businessId, session.userId)
      autorizadoPor = authorizer
    }

    // FIX 3: active rate fetched before transaction — avoids holding pool connection during network call
    const { rate } = await getActiveRate(session.businessId)

    const draft = await prisma.$transaction(async (tx) => {
      // Cerrojo de la fila del borrador (con business_id): serializa contra el financiamiento, el modo de precio y el cobro.
      await tx.$queryRaw`SELECT id FROM sales WHERE id = ${draftId} AND business_id = ${session.businessId} FOR UPDATE`
      const existing = await tx.sale.findFirst({
        where: { id: draftId, business_id: session.businessId, status: 'draft', ...alcanceCuentas(session.userId, compartidas) },
      })
      if (!existing) throw new Error('NOT_FOUND')
      if (!puedeRenombrar && body.label !== existing.draft_label) throw new Error('SIN_ACCIONES')

      // Mesero: no baja una línea por debajo de lo ya marchado a cocina (anular lo marchado es de la caja, con merma).
      if (session.role === 'mesero') {
        const ultima = await tx.activityLog.findFirst({
          where:   { business_id: session.businessId, model_type: 'sale', model_id: draftId, action: { in: [...ACCIONES_MARCHADO] } },
          orderBy: { id: 'desc' },
          select:  { new_values: true },
        })
        const marchado = parseMarchado(ultima?.new_values ?? null)
        const cantidades = new Map<string, number>()
        for (const i of body.items) {
          const k = claveLinea(i.product_id, i.variant_id ?? null)
          cantidades.set(k, (cantidades.get(k) ?? 0) + i.quantity)
        }
        if (Object.entries(marchado).some(([k, m]) => (cantidades.get(k) ?? 0) + 1e-9 < m.q)) throw new Error('MARCHADO')
      }

      // Fetch prices from DB (anti-tampering)
      let saleItemsData: {
        product_id: number; product_name: string; sale_mode: string; unit_label: string
        quantity: number; price_per_unit_usd: number; cost_per_unit_usd: number | null; subtotal_usd: number
        subtotal_bs: number; rate_used: number; discount_usd: number; variant_id?: number
        unit_price_override?: number | null; override_reason?: string | null; price_source: string; nota: string | null
      }[] = []
      let clientData: { client_id: number | null; client_name: string | null } | undefined
      if (body.client_id !== undefined) {
        if (body.client_id === null) clientData = { client_id: null, client_name: null }
        else {
          const c = await tx.client.findFirst({ where: { id: body.client_id, business_id: session.businessId }, select: { id: true, name: true } })
          if (!c) throw new Error('CLIENT_NOT_FOUND')
          clientData = { client_id: c.id, client_name: c.name }
        }
      }
      const priceMode = body.price_mode ?? priceModeSchema.catch('bcv').parse(existing.price_mode)
      // Con financiamiento vivo: el borrador sigue en BCV, los productos nuevos deben ser elegibles y un 'approved' vuelve a 'requested'.
      await reconcileFinancingAfterItemsChangeTx(
        tx, { businessId: session.businessId, userId: session.userId }, 'sale', draftId,
        { financing_status: existing.financing_status, price_mode: priceMode },
        Array.from(new Set(body.items.map(i => i.product_id))),
      )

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
          const { price: priceUsd, source: priceSource } = resolveLinePrice(p, variant, {
            mode:        priceMode,
            saleMode:    p.sale_mode,
            manualPrice: item.unit_price_override,
          })
          if (priceUsd <= 0) throw new Error('PRICE_MISSING')
          const subtotal_usd = Math.max(0, item.quantity * priceUsd - item.discount_usd)
          return {
            product_id:          item.product_id,
            product_name:        p.name,
            sale_mode:           p.sale_mode,
            unit_label:          p.unit_label,
            quantity:            item.quantity,
            price_per_unit_usd:  priceUsd,
            // costo desconocido = NULL (igual que POST /api/sales); con 0 se contaría como ganancia ficticia.
            cost_per_unit_usd:   p.cost_per_unit_usd != null ? Number(p.cost_per_unit_usd) : null,
            subtotal_usd:        Math.round(subtotal_usd * 100) / 100,
            subtotal_bs:         Math.round(subtotal_usd * rate * 100) / 100,
            rate_used:           rate,
            discount_usd:        item.discount_usd,
            unit_price_override: item.unit_price_override ?? null,
            override_reason:     item.override_reason ?? null,
            price_source:        priceSource,
            nota:                item.nota || null,
            ...(item.variant_id != null && { variant_id: item.variant_id }),
          }
        })
      }

      const total_usd = saleItemsData.reduce((acc, i) => acc + i.subtotal_usd, 0)
      const total_bs  = Math.round(total_usd * rate * 100) / 100

      // Replace items atomically
      await tx.saleItem.deleteMany({ where: { sale_id: draftId } })

      // Bitácora: quién autorizó el precio manual que el cajero guardó en su borrador.
      if (autorizadoPor) {
        await tx.activityLog.create({
          data: {
            business_id: session.businessId, user_id: session.userId, action: ACCION_PRECIO_MANUAL, model_type: 'sale', model_id: draftId,
            new_values: {
              autorizo: autorizadoPor.id,
              lineas: body.items.filter(i => i.unit_price_override != null)
                .map(i => ({ product_id: i.product_id, variant_id: i.variant_id ?? null, precio: i.unit_price_override })),
            },
          },
        })
      }

      return tx.sale.update({
        where: { id: draftId },
        data:  {
          total_usd,
          total_bs,
          price_mode:  priceMode,
          ...(clientData ?? {}),
          rate_used:   rate,
          notes:       body.notes ?? existing.notes,
          draft_label: body.label !== undefined ? (body.label || null) : existing.draft_label,
          ...(saleItemsData.length > 0 && {
            items: { create: saleItemsData },
          }),
        },
        include: { items: true },
      })
    })

    return NextResponse.json({ ok: true, draft: redactSaleForRole(draft, session.role) })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
    }
    if (err instanceof FinancingError) {
      return NextResponse.json({ error: err.message, blocked_products: err.blockedProducts }, { status: err.status })
    }
    if (err instanceof Error) {
      if (err.message === 'CLIENT_NOT_FOUND')  return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 400 })
      if (err.message === 'NOT_FOUND')         return NextResponse.json({ error: 'Ticket no encontrado' }, { status: 404 })
      if (err.message === 'SIN_ACCIONES')      return NextResponse.json({ error: SIN_PERMISO_ACCIONES }, { status: 403 })
      if (err.message === 'MARCHADO')          return NextResponse.json({ error: 'Ese plato ya se marchó: anularlo lo hace la caja' }, { status: 403 })
      if (err.message === 'PRODUCT_NOT_FOUND') return NextResponse.json({ error: 'Producto no encontrado' }, { status: 400 })
      if (err.message === 'PRICE_MISSING')     return NextResponse.json({ error: 'Precio no configurado' }, { status: 400 })
      if (err.message === 'VARIANT_INVALID')   return NextResponse.json({ error: 'Variante inválida para el producto' }, { status: 400 })
    }
    console.error('drafts PATCH:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}

/* ── DELETE /api/pos/drafts/[id] — discard a draft ── */

export async function DELETE(_req: NextRequest, { params }: Context) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const draftId = parseInt(params.id, 10)
  if (isNaN(draftId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  // Anular / borrar una cuenta es de la caja (con merma si se marchó): el mesero nunca borra.
  if (session.role === 'mesero') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

  try {
    const compartidas = await cuentasCompartidas(session.businessId)
    // FIX 1: ownership check + delete are atomic in a single interactive transaction
    // The delete includes status:'draft' so a concurrent promotion to 'paid' causes
    // Prisma P2025 rather than silently destroying a completed sale.
    await prisma.$transaction(async (tx) => {
      const existing = await tx.sale.findFirst({
        where: { id: draftId, business_id: session.businessId, status: 'draft', ...alcanceCuentas(session.userId, compartidas) },
      })
      if (!existing) throw new Error('NOT_FOUND')
      await tx.saleItem.deleteMany({ where: { sale_id: draftId } })
      await tx.sale.delete({ where: { id: draftId, status: 'draft' } })
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Ticket no encontrado' }, { status: 404 })
    }
    console.error('drafts DELETE:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
