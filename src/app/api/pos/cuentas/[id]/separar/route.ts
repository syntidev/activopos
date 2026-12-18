import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { redactSaleForRole } from '@/lib/redact'
import { maxOpenTicketsFor, readModoCuentas } from '@/lib/pos-modo-cuentas'
import { SIN_PERMISO_ACCIONES, alcanceCuentas, permiteAccionesCuenta, readModoMesero } from '@/lib/pos-modo-mesero'
import { ACCION_MARCHADO_AJUSTE, ACCIONES_MARCHADO, claveLinea, parseMarchado } from '@/lib/comanda'
import { ACCION_SEPARADA, SepararError, moverMarchado, repartir, subtotalLinea } from '@/lib/separar-cuenta'
import type { Marchado } from '@/types/comanda'

/**
 * POST /api/pos/cuentas/[id]/separar — Modo Caja: saca parte de una cuenta abierta (borrador del POS) hacia una cuenta nueva
 * o hacia otra cuenta abierta del mismo cajero.
 *   { lineas: [{ item_id, quantity }], destino: 'nueva' | { draft_id }, etiqueta? }
 * Reglas: business_id y cajero de la sesión; los dos borradores del mismo negocio y cajero (otro → 404); transacción con
 * FOR UPDATE sobre ambos; el precio por unidad (manual y modo de precio incluidos) se CONSERVA, nunca se recalcula; queda +
 * sale = original (tolerancia 0,0005); línea en 0 se borra. Lo marchado viaja con la cantidad (bitácora
 * 'pos_comanda_ajustada') y la separación queda en la bitácora ('pos_cuenta_separada'). Los borradores no tocan stock.
 */

const bodySchema = z.object({
  lineas: z.array(z.object({
    item_id:  z.number().int().positive(),
    quantity: z.number().positive().max(100_000),
  })).min(1).max(300),
  destino:  z.union([z.literal('nueva'), z.object({ draft_id: z.number().int().positive() })]),
  etiqueta: z.string().trim().min(1).max(20).optional(),
})

type Ctx = { params: { id: string } }
type Tx = Prisma.TransactionClient

const r2 = (n: number): number => Math.round(n * 100) / 100
const n = (d: Prisma.Decimal | number | null): number => Number(d ?? 0)

async function marchadoDe(tx: Tx, businessId: number, draftId: number): Promise<Marchado> {
  const fila = await tx.activityLog.findFirst({
    where:   { business_id: businessId, model_type: 'sale', model_id: draftId, action: { in: [...ACCIONES_MARCHADO] } },
    orderBy: { id: 'desc' },
    select:  { new_values: true },
  })
  return parseMarchado(fila?.new_values ?? null)
}

/** Recalcula los totales del borrador desde sus líneas, con la tasa activa (igual que PATCH /api/pos/drafts/[id]). */
async function retotalizar(tx: Tx, saleId: number, rate: number): Promise<void> {
  const items = await tx.saleItem.findMany({ where: { sale_id: saleId }, select: { subtotal_usd: true } })
  const total_usd = r2(items.reduce((a, i) => a + n(i.subtotal_usd), 0))
  await tx.sale.update({ where: { id: saleId }, data: { total_usd, total_bs: r2(total_usd * rate), rate_used: rate } })
}

export async function POST(req: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  const origenId = Number.parseInt(params.id, 10)
  if (!Number.isInteger(origenId) || origenId <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })
  const body = parsed.data
  const { businessId, userId } = session

  const business = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true, max_open_tickets: true } })
  if (!business || !readModoCuentas(business.settings)) return NextResponse.json({ error: 'Modo Caja no activo' }, { status: 404 })
  // Mesero: solo con el Modo mesero y con «El mesero puede dividir y mover cuentas» encendido (default). Reparte líneas, no cobra.
  if (session.role === 'mesero') {
    if (!readModoMesero(business.settings)) return NextResponse.json({ error: 'Modo mesero no activo' }, { status: 404 })
    if (!permiteAccionesCuenta(session.role, business.settings)) return NextResponse.json({ error: SIN_PERMISO_ACCIONES }, { status: 403 })
    // Sin etiqueta la cuenta nueva no se compartiría con la caja (igual que POST /api/pos/drafts del mesero).
    if (body.destino === 'nueva' && !body.etiqueta) return NextResponse.json({ error: 'Ponle mesa o nombre a la cuenta nueva' }, { status: 400 })
  }
  const destinoId = body.destino === 'nueva' ? null : body.destino.draft_id
  if (destinoId === origenId) return NextResponse.json({ error: 'Elige otra cuenta de destino' }, { status: 422 })

  // Tasa antes de la transacción (no retener la conexión durante una llamada de red).
  const { rate } = await getActiveRate(businessId)

  try {
    const resultado = await prisma.$transaction(async tx => {
      // Cerrojos en orden de id: dos separaciones cruzadas entre las mismas cuentas no se bloquean entre sí.
      for (const id of [origenId, destinoId].filter((x): x is number => x !== null).sort((a, b) => a - b)) {
        await tx.$queryRaw`SELECT id FROM sales WHERE id = ${id} AND business_id = ${businessId} FOR UPDATE`
      }
      const delCajero = { business_id: businessId, cashier_id: userId, status: 'draft' as const }
      // Con el Modo mesero se separa también una cuenta del salón (abierta por un mesero) hacia otra del salón.
      const alcance = { business_id: businessId, status: 'draft' as const, ...alcanceCuentas(userId, readModoMesero(business.settings)) }
      const origen = await tx.sale.findFirst({ where: { id: origenId, ...alcance }, include: { items: { orderBy: { id: 'asc' } } } })
      if (!origen) throw new SepararError(404, 'Cuenta no encontrada')
      const destino = destinoId === null ? null : await tx.sale.findFirst({ where: { id: destinoId, ...alcance }, include: { items: { orderBy: { id: 'asc' } } } })
      if (destinoId !== null && !destino) throw new SepararError(404, 'Cuenta de destino no encontrada')
      if (origen.financing_status || destino?.financing_status) throw new SepararError(409, 'La cuenta tiene Cashea: quita el financiamiento antes de separarla')

      const cortes = repartir(origen.items.map(i => ({
        id: i.id, product_name: i.product_name, sale_mode: i.sale_mode, quantity: n(i.quantity),
        price_per_unit_usd: n(i.price_per_unit_usd), discount_usd: n(i.discount_usd),
      })), body.lineas)
      const porId = new Map(origen.items.map(i => [i.id, i]))

      // Cuenta destino: nueva (con el tope de cuentas abiertas del cajero) o la elegida.
      let destId: number
      if (destino) destId = destino.id
      else {
        const abiertas = await tx.sale.count({ where: delCajero })
        const max = maxOpenTicketsFor(business)
        if (abiertas >= max) throw new SepararError(400, `Máximo ${max} cuentas abiertas por cajero`)
        const creada = await tx.sale.create({
          data: {
            business_id: businessId, cashier_id: userId, ticket_number: 'DRAFT', status: 'draft', origin: 'pos',
            price_mode: origen.price_mode, total_usd: 0, total_bs: 0, rate_used: rate,
            // Sin nota por plato en el modelo: la nota de la cuenta viaja también a la nueva para que cocina no la pierda.
            notes: origen.notes, draft_label: body.etiqueta ?? null,
          },
          select: { id: true },
        })
        await tx.sale.update({ where: { id: creada.id }, data: { ticket_number: `DRF-${String(creada.id).padStart(5, '0')}` } })
        destId = creada.id
      }

      // Lo que sale entra en el orden de la cuenta original (los extras quedan detrás de su plato).
      const existentes = new Map((destino?.items ?? []).map(i => [claveLinea(i.product_id, i.variant_id), i]))
      for (const c of [...cortes].sort((a, b) => a.id - b.id)) {
        const it = porId.get(c.id)!
        const precio = n(it.price_per_unit_usd)
        // Origen: baja la cantidad (o se borra la línea). El precio por unidad no se toca.
        if (c.queda === 0) await tx.saleItem.delete({ where: { id: it.id } })
        else {
          const sub = subtotalLinea(c.queda, precio, c.desc_queda)
          await tx.saleItem.update({ where: { id: it.id }, data: { quantity: c.queda, discount_usd: c.desc_queda, subtotal_usd: sub, subtotal_bs: r2(sub * rate), rate_used: rate } })
        }
        // Destino: suma a la misma línea si existe con el mismo precio; si el precio difiere no se mezclan.
        const ya = existentes.get(claveLinea(it.product_id, it.variant_id))
        if (ya) {
          if (n(ya.price_per_unit_usd) !== precio || n(ya.unit_price_override) !== n(it.unit_price_override)) {
            throw new SepararError(409, `«${it.product_name}» ya está en esa cuenta con otro precio: pásalo a una cuenta nueva`)
          }
          const q = Math.round((n(ya.quantity) + c.sale) * 1000) / 1000
          const d = r2(n(ya.discount_usd) + c.desc_sale)
          const sub = subtotalLinea(q, precio, d)
          await tx.saleItem.update({ where: { id: ya.id }, data: { quantity: q, discount_usd: d, subtotal_usd: sub, subtotal_bs: r2(sub * rate), rate_used: rate } })
        } else {
          const sub = subtotalLinea(c.sale, precio, c.desc_sale)
          await tx.saleItem.create({
            data: {
              sale_id: destId, product_id: it.product_id, product_name: it.product_name, sale_mode: it.sale_mode, unit_label: it.unit_label,
              quantity: c.sale, price_per_unit_usd: it.price_per_unit_usd, cost_per_unit_usd: it.cost_per_unit_usd,
              subtotal_usd: sub, subtotal_bs: r2(sub * rate), rate_used: rate, discount_usd: c.desc_sale,
              recipe_snapshot: it.recipe_snapshot, variant_id: it.variant_id, unit_price_override: it.unit_price_override,
              override_reason: it.override_reason, price_source: it.price_source, nota: it.nota,
            },
          })
        }
      }
      await retotalizar(tx, origen.id, rate)
      await retotalizar(tx, destId, rate)

      // Lo marchado viaja con la cantidad.
      const [mOrigen, mDestino] = await Promise.all([marchadoDe(tx, businessId, origen.id), destino ? marchadoDe(tx, businessId, destId) : Promise.resolve({})])
      const traslado = moverMarchado(mOrigen, mDestino, cortes.map(c => {
        const it = porId.get(c.id)!
        return { clave: claveLinea(it.product_id, it.variant_id), original: n(it.quantity), sale: c.sale }
      }))
      if (traslado.cambio) {
        const ajuste = (modelId: number, marchado: Marchado, hacia: number | null, desde: number | null) => ({
          business_id: businessId, user_id: userId, action: ACCION_MARCHADO_AJUSTE, model_type: 'sale', model_id: modelId,
          new_values: { marchado, motivo: 'separar', desde, hacia } as unknown as Prisma.InputJsonValue,
        })
        await tx.activityLog.createMany({ data: [ajuste(origen.id, traslado.origen, destId, null), ajuste(destId, traslado.destino, null, origen.id)] })
      }

      await tx.activityLog.create({
        data: {
          business_id: businessId, user_id: userId, action: ACCION_SEPARADA, model_type: 'sale', model_id: origen.id,
          new_values: {
            desde: origen.id, hacia: destId, cuenta_nueva: destino === null, etiqueta: body.etiqueta ?? null,
            lineas: cortes.map(c => {
              const it = porId.get(c.id)!
              return { product_id: it.product_id, variant_id: it.variant_id, nombre: it.product_name, sale: c.sale, queda: c.queda }
            }),
          } as unknown as Prisma.InputJsonValue,
        },
      })

      const incluir = { items: { orderBy: { id: 'asc' as const } } }
      const [o, d] = await Promise.all([
        tx.sale.findUniqueOrThrow({ where: { id: origen.id }, include: incluir }),
        tx.sale.findUniqueOrThrow({ where: { id: destId }, include: incluir }),
      ])
      return { origen: o, destino: d }
    })
    return NextResponse.json({
      ok: true,
      origen:  redactSaleForRole(resultado.origen, session.role),
      destino: redactSaleForRole(resultado.destino, session.role),
    })
  } catch (err) {
    if (err instanceof SepararError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('POST /api/pos/cuentas/[id]/separar:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
