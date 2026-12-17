import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { readServicioAjustes } from '@/lib/servicio/momentos'
import { puedeUsarServicio } from '@/lib/servicio/server'

/**
 * POST /api/servicio/preferencia { activo } — el propio usuario apaga (o vuelve a encender) al asistente para sí mismo. Solo
 * toca SU id en settings.servicio_tips.usuarios_off; el resto de los ajustes es del dueño (Configuración › Servicio).
 */
const bodySchema = z.object({ activo: z.boolean() })

export async function POST(req: NextRequest): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!puedeUsarServicio(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })

  const activo = await prisma.$transaction(async tx => {
    const b = await tx.business.findUnique({ where: { id: session.businessId }, select: { settings: true } })
    const settings = (b?.settings ?? {}) as Record<string, unknown>
    const ajustes = readServicioAjustes(settings)
    const otros = ajustes.usuarios_off.filter(id => id !== session.userId)
    const usuarios_off = parsed.data.activo ? otros : [...otros, session.userId]
    const actual = (settings.servicio_tips && typeof settings.servicio_tips === 'object' ? settings.servicio_tips : {}) as Record<string, unknown>
    await tx.business.update({
      where: { id: session.businessId },
      data:  { settings: { ...settings, servicio_tips: { ...actual, usuarios_off } } as Prisma.InputJsonValue },
    })
    return ajustes.activo && parsed.data.activo
  })
  return NextResponse.json({ ok: true, activo })
}
