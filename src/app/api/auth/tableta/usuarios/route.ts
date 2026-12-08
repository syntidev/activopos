import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { currentTablet, PIN_ROLES } from '@/lib/tableta'

const notFound = (): NextResponse => NextResponse.json({ error: 'No encontrado' }, { status: 404 })

// GET /api/auth/tableta/usuarios — nombres para la pantalla de inicio de la tableta. Fuera de una tableta registrada
// (sin cookie, token falso o revocado) responde 404: así nadie puede listar los usuarios de un negocio.
export async function GET() {
  try {
    const tablet = await currentTablet()
    if (!tablet) return notFound()
    const pins = await prisma.restauranteUserPin.findMany({ where: { business_id: tablet.business_id }, select: { user_id: true } })
    const users = await prisma.user.findMany({
      where: { business_id: tablet.business_id, is_active: true, role: { in: [...PIN_ROLES] }, id: { in: pins.map(p => p.user_id) } },
      select: { id: true, name: true, role: true },
      orderBy: [{ name: 'asc' }],
    })
    return NextResponse.json({ ok: true, tablet: { name: tablet.name, idle_minutes: tablet.idle_minutes }, users })
  } catch (err) {
    console.error('[tableta] GET usuarios falló:', err)
    return NextResponse.json({ error: 'Algo salió mal. Intenta de nuevo.' }, { status: 500 })
  }
}
