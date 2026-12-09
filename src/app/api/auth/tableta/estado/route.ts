import { NextResponse } from 'next/server'
import { clearSessionCookie, getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

// GET /api/auth/tableta/estado — la pantalla lo consulta cada rato: si la tableta se revocó, la sesión por PIN se cierra aquí mismo.
export async function GET() {
  try {
    const session = await getSession()
    if (!session?.tabletId) return NextResponse.json({ ok: false }, { status: 401 })
    const tablet = await prisma.restauranteTablet.findFirst({
      where: { id: session.tabletId, business_id: session.businessId, revoked_at: null },
      select: { idle_minutes: true },
    })
    if (!tablet) {
      clearSessionCookie()
      return NextResponse.json({ ok: false, revoked: true }, { status: 401 })
    }
    return NextResponse.json({ ok: true, idle_minutes: tablet.idle_minutes })
  } catch (err) {
    console.error('[tableta] GET estado falló:', err instanceof Error ? err.message : 'error')
    return NextResponse.json({ error: 'Algo salió mal.' }, { status: 500 })
  }
}
