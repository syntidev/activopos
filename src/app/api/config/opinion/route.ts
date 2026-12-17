import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { normalizarGoogle, readOpinionSettings } from '@/lib/opinion'

/**
 * Configuración › Opinión del cliente (settings.opinion). Solo admin; business_id SIEMPRE de la sesión.
 *   GET   → { config: OpinionSettings }
 *   PATCH { activo?, qr_ticket?, google?: string } → google vacío borra el enlace; si no es de Google ni un Place ID → 422.
 */
async function requireAdmin(): Promise<{ businessId: number; userId: number } | NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (session.role !== 'admin' && session.role !== 'super_admin') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  return { businessId: session.businessId, userId: session.userId }
}

const patchSchema = z.strictObject({
  activo:    z.boolean().optional(),
  qr_ticket: z.boolean().optional(),
  google:    z.string().max(500).optional(),
})

export async function GET() {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth
  const business = await prisma.business.findUnique({ where: { id: auth.businessId }, select: { settings: true } })
  return NextResponse.json({ ok: true, config: readOpinionSettings(business?.settings) })
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin()
  if (auth instanceof NextResponse) return auth

  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })
  const patch = parsed.data

  let google: string | null | undefined
  if (patch.google !== undefined) {
    google = patch.google.trim() === '' ? null : normalizarGoogle(patch.google)
    if (google === null && patch.google.trim() !== '') {
      return NextResponse.json({ error: 'Pega el enlace de Google para reseñar (g.page, maps.app.goo.gl o search.google.com) o el Place ID.', field: 'google' }, { status: 422 })
    }
  }

  const business = await prisma.business.findUnique({ where: { id: auth.businessId }, select: { settings: true } })
  if (!business) return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })
  const before = readOpinionSettings(business.settings)
  const after = {
    activo:     patch.activo ?? before.activo,
    qr_ticket:  patch.qr_ticket ?? before.qr_ticket,
    google_url: google !== undefined ? google : before.google_url,
  }
  const existing = (business.settings ?? {}) as Record<string, unknown>

  await prisma.$transaction([
    prisma.business.update({ where: { id: auth.businessId }, data: { settings: { ...existing, opinion: after } } }),
    prisma.activityLog.create({
      data: {
        business_id: auth.businessId, user_id: auth.userId, action: 'opinion_config_updated',
        model_type: 'Business', model_id: auth.businessId, old_values: { ...before }, new_values: { ...after },
      },
    }),
  ])
  return NextResponse.json({ ok: true, config: after })
}
