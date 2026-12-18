import { NextResponse } from 'next/server'
import { getAuthenticatedTenant, TenantError } from '@/lib/tenant'
import { prisma } from '@/lib/prisma'
import { readCobroEffective } from '@/lib/cobro-precios'
import { puedeVenderCredito, readKredixSettings } from '@/lib/kredix/config'

export async function GET() {
  try {
    const { db, session } = await getAuthenticatedTenant()

    const methods = await db.paymentMethod.findMany({
      where: { is_active: true }, // business_id inyectado por el tenant layer
      orderBy: { sort_order: 'asc' },
      select: { id: true, name: true, type: true, currency: true, sort_order: true, is_active: true, is_financing: true, is_kredix: true },
    })

    // Configuración › Cobro y precios: Cashea apagado = ninguna financiadora en el POS.
    const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true, kredix_enabled: true } })
    const { casheaActive } = readCobroEffective(business?.settings)
    // «Crédito Kredix»: solo con el puente encendido y para admin o cajero con el permiso (Configuración › Integraciones › Kredix).
    const kredixVisible = business?.kredix_enabled === true && puedeVenderCredito(session.role, readKredixSettings(business.settings))
    return NextResponse.json({ ok: true, methods: methods.filter(m => (!m.is_financing || casheaActive) && (!m.is_kredix || kredixVisible)) })
  } catch (e) {
    if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
    throw e
  }
}
