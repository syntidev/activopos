import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { reglasCredito } from '@/lib/kredix/clientes'
import { requireKredixAccess, respuestaError } from '@/lib/kredix/acceso'
import { kredixEnv } from '@/lib/kredix/config'
import { KREDIX_METODOS, KREDIX_MODALIDADES } from '@/types/kredix'

/** Configuración › Integraciones › Kredix (solo admin): ajustes del dueño en business.settings.kredix. */
export async function GET() {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const metodos = await prisma.paymentMethod.findMany({
      where: { business_id: a.session.businessId, is_active: true, is_kredix: false, is_financing: false },
      orderBy: { sort_order: 'asc' }, select: { id: true, name: true, type: true },
    })
    return NextResponse.json({ ok: true, configurado: kredixEnv() !== null, settings: a.settings, metodos })
  } catch (e) { return respuestaError(e) }
}

const PatchSchema = z.strictObject({
  cajeros_credito: z.boolean().optional(),
  modalidad: z.enum(KREDIX_MODALIDADES).optional(),
  mapeo_metodos: z.record(z.string().regex(/^\d+$/), z.enum(KREDIX_METODOS)).optional(),
  // % de mora que se precarga al encender «Financiar con plan» en el cobro (adenda v1.2).
  mora_sugerida: z.number().min(0).max(100).optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    const a = await requireKredixAccess()
    if (a instanceof NextResponse) return a
    const body = PatchSchema.parse(await req.json())
    if (body.mapeo_metodos) {
      const ids = Object.keys(body.mapeo_metodos).map(Number)
      const propios = await prisma.paymentMethod.count({ where: { id: { in: ids }, business_id: a.session.businessId } })
      if (propios !== ids.length) return NextResponse.json({ error: 'Método de pago no válido' }, { status: 422 })
      // Kredix dice con qué métodos acepta la inicial (GET /reglas-credito → metodos_inicial). Sin conexión: los del contrato.
      const { reglas } = await reglasCredito(a.session.businessId)
      const fuera = Object.values(body.mapeo_metodos).find(m => !reglas.metodos_inicial.includes(m))
      if (fuera) return NextResponse.json({ error: `Kredix no acepta «${fuera}» como método de la inicial.` }, { status: 422 })
    }
    const kredix = { ...a.settings, ...body }
    const base = typeof a.rawSettings === 'object' && a.rawSettings !== null && !Array.isArray(a.rawSettings) ? a.rawSettings : {}
    await prisma.business.update({
      where: { id: a.session.businessId },
      data: { settings: { ...base, kredix } as unknown as Prisma.InputJsonValue },
    })
    return NextResponse.json({ ok: true, settings: kredix })
  } catch (e) { return respuestaError(e) }
}
