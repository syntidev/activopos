import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { businessDateKey } from '@/lib/business-day'
import { avisosDelDueno } from '@/lib/servicio/avisos'
import { asistenteDe, readServicioAjustes } from '@/lib/servicio/momentos'
import { esDueno, leerAjustes } from '@/lib/servicio/server'
import { tipDelDia } from '@/lib/servicio/tips-sistema'
import type { AvisosDuenoDTO } from '@/types/servicio'

/**
 * El asistente para el dueño (F5), solo admin / super_admin (cajero y mesero: 403).
 *   GET  → los avisos del día (máx. 3, datos reales) y el consejo del día, según los ajustes de Configuración › Servicio.
 *   POST → { tips_sistema: false } apaga los consejos desde el propio consejo (el mismo ajuste de Configuración).
 * business_id siempre de la sesión.
 */

export async function GET(): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!esDueno(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  const ajustes = await leerAjustes(session.businessId)
  const dia = businessDateKey()
  const t = tipDelDia(dia)
  const asistente = asistenteDe(ajustes)
  const body: AvisosDuenoDTO = {
    dia,
    asistente,
    avisos: ajustes.avisos_dueno ? await avisosDelDueno(session.businessId, Date.now(), asistente) : [],
    // El consejo, en el trato del asistente (tú o usted).
    tip:    ajustes.tips_sistema ? { id: t.id, texto: asistente.trato === 'usted' ? t.usted : t.texto, href: t.href, accion: t.accion } : null,
  }
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
}

const postSchema = z.object({ tips_sistema: z.boolean() })

export async function POST(req: NextRequest): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!esDueno(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  const parsed = postSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Datos inválidos' }, { status: 400 })
  await prisma.$transaction(async tx => {
    const b = await tx.business.findUnique({ where: { id: session.businessId }, select: { settings: true } })
    const settings = (b?.settings ?? {}) as Record<string, unknown>
    const ajustes = readServicioAjustes(b?.settings)
    await tx.business.update({
      where: { id: session.businessId },
      data:  { settings: { ...settings, servicio_tips: { ...ajustes, tips_sistema: parsed.data.tips_sistema } } as Prisma.InputJsonValue },
    })
  })
  return NextResponse.json({ ok: true })
}
