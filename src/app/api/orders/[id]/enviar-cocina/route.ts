import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { enviarACocina } from '@/lib/carta-cocina'
import { AccountError } from '@/lib/restaurante-server'
import { logError } from '@/lib/safe-log'

type Context = { params: { id: string } }

// PERMISOS — INTENCIONAL: sin guard de rol, igual que cobrar y cancelar: quien atiende el mostrador valida el pedido (pago o crédito) y lo envía.

/* ── POST /api/orders/[id]/enviar-cocina — validación humana: un pedido de la carta va a cocina SOLO tras pago confirmado o crédito autorizado ── */

export async function POST(_req: NextRequest, { params }: Context) {
  const orderId = Number(params.id)
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'ID inválido' }, { status: 400 })
  try {
    const { session, db } = await getAuthenticatedTenant()
    const envio = await enviarACocina(db, { businessId: session.businessId, userId: session.userId }, orderId)
    return NextResponse.json({ ok: true, ...envio })
  } catch (err) {
    if (err instanceof TenantError) return NextResponse.json({ error: err.message }, { status: err.status })
    if (err instanceof AccountError) return NextResponse.json({ error: err.message, ...(err.extra ?? {}) }, { status: err.status })
    logError('orders enviar-cocina error', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
