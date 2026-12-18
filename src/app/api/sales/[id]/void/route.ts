import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { stockRestoreTargets } from '@/lib/stock-restore'
import { KREDIX_AVISO_EVENTO, encolarEventoKredixTx } from '@/lib/kredix/cobro'
import { referenciaAnulacion } from '@/lib/kredix/config'
import { enviarEnvio } from '@/lib/kredix/outbox'

const voidSchema = z.object({
  reason: z.string().min(10, 'El motivo debe tener al menos 10 caracteres'),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const saleId = parseInt(params.id, 10)
  if (isNaN(saleId)) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })

  try {
    const { session, db } = await getAuthenticatedTenant()

    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return NextResponse.json(
        { error: 'Solo administradores pueden anular ventas' },
        { status: 403 }
      )
    }

    const body = voidSchema.parse(await req.json())

    // Lectura de validación (fuera del $transaction) → tenant layer
    const sale = await db.sale.findFirst({
      where: { id: saleId }, // business_id inyectado por el tenant layer
      include: { items: true },
    })

    if (!sale) {
      return NextResponse.json({ error: 'Venta no encontrada' }, { status: 404 })
    }
    if (sale.status === 'cancelled') {
      return NextResponse.json({ error: 'La venta ya está anulada' }, { status: 409 })
    }

    // Ventas que descontaron stock al cerrarse: pagada y a crédito (POST /api/sales descuenta en ambas). Sin 'credit',
    // anular un crédito dejaba ese stock perdido. partial_return queda fuera: sus devoluciones ya repusieron una parte.
    const wasPaid = sale.status === 'paid' || sale.status === 'credit'

    // $transaction en prisma base: business_id manual adentro (la extension no se propaga al tx)
    const kredixEnvioId = await prisma.$transaction(async (tx) => {
      await tx.sale.update({
        where: { id: saleId },
        data: { status: 'cancelled' },
      })

      if (wasPaid) {
        const variantItems = sale.items.filter(i => i.variant_id != null)

        // Restaura variant.stock por cada item con variante.
        for (const item of variantItems) {
          await tx.productVariant.update({
            where: { id: item.variant_id! },
            data:  { stock: { increment: Number(item.quantity) } },
          })
        }

        // Reversal de net_inventory para TODOS los items (variante y simples).
        // Dual-mechanism: mantiene net_inventory (que lee el dashboard) sincronizado
        // con variant.stock. Simétrico al registro de venta en pay/route.ts.
        // Combo / fabricable: vuelven sus componentes (lo que la venta descontó), no el combo (lib/stock-restore.ts).
        if (sale.items.length > 0) {
          const data = []
          for (const item of sale.items) {
            const targets = item.variant_id != null
              ? [{ product_id: item.product_id, quantity: Number(item.quantity), component: false }]
              : await stockRestoreTargets(tx, session.businessId, [{ product_id: item.product_id, qty: Number(item.quantity), recipe_snapshot: item.recipe_snapshot }])
            for (const t of targets) {
              data.push({
                business_id: session.businessId,
                product_id: t.product_id,
                quantity: t.quantity,
                waste: 0,
                entry_type: item.variant_id != null ? 'return' : 'void_reversal',
                notes: item.variant_id != null
                  ? `Anulación variante ${item.variant_id}`
                  : t.component ? `ANULACION #${sale.ticket_number} (componente)` : `ANULACION #${sale.ticket_number}`,
                created_by: session.userId,
              })
            }
          }
          await tx.inventoryEntry.createMany({ data })
        }
      }

      await tx.activityLog.create({
        data: {
          business_id: session.businessId,
          user_id: session.userId,
          action: 'sale_void',
          model_type: 'Sale',
          model_id: saleId,
          reason: body.reason,
          old_values: {
            status: sale.status,
            total_bs: Number(sale.total_bs),
            ticket_number: sale.ticket_number,
          },
          new_values: { status: 'cancelled' },
        },
      })

      // Puente Kredix: anular una venta enviada a Kredix encola el evento (todas sus líneas) para que un admin lo aplique allá.
      return encolarEventoKredixTx(tx, session.businessId, {
        saleId, eventoId: referenciaAnulacion(session.businessId, saleId), tipo: 'anulacion',
        lineas: sale.items.map(i => ({ linea_ap: i.id, cantidad: Number(i.quantity) })), motivo: body.reason, cajero: session.name,
      })
    })
    if (kredixEnvioId !== null) await enviarEnvio(kredixEnvioId)

    return NextResponse.json({ ok: true, message: 'Venta anulada correctamente', ...(kredixEnvioId !== null ? { kredix_aviso: KREDIX_AVISO_EVENTO } : {}) })
  } catch (err) {
    if (err instanceof TenantError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Datos inválidos', details: err.issues },
        { status: 400 }
      )
    }
    console.error(`sales/${saleId}/void error:`, err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
