import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { setSessionCookie, signToken } from '@/lib/auth'
import { checkPin, currentTablet, enterSchema, HOME_BY_ROLE, isPinRole, PIN_ROLES, tabletSessionPayload } from '@/lib/tableta'

// POST /api/auth/tableta/entrar { user_id, pin } — abre la sesión de un usuario en una tableta del local.
// Mismo JWT que el login con correo: el middleware de roles de siempre decide a dónde puede ir. El PIN nunca se registra ni se devuelve.
export async function POST(req: NextRequest) {
  try {
    const tablet = await currentTablet()
    if (!tablet) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

    const body: unknown = await req.json().catch(() => null)
    const parsed = enterSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'Escribe los 4 números del PIN' }, { status: 400 })
    const { user_id, pin } = parsed.data

    const user = await prisma.user.findFirst({
      where: { id: user_id, business_id: tablet.business_id, is_active: true, role: { in: [...PIN_ROLES] } },
      select: { id: true, business_id: true, name: true, role: true, business: { select: { onboarding_completed: true, modules_enabled: true } } },
    })
    if (!user || !isPinRole(user.role)) return NextResponse.json({ error: 'PIN incorrecto' }, { status: 401 })

    const check = await checkPin(tablet.id, user.id, tablet.business_id, pin)
    if (!check.ok) {
      if (check.reason === 'blocked') {
        return NextResponse.json({ error: 'Este usuario quedó bloqueado. Pídele al encargado que te dé un PIN nuevo.', blocked: true }, { status: 423 })
      }
      if (check.reason === 'locked') {
        return NextResponse.json({ error: `Demasiados intentos. Prueba de nuevo en ${check.minutes} min.`, locked_minutes: check.minutes }, { status: 429 })
      }
      return NextResponse.json({ error: 'PIN incorrecto' }, { status: 401 })
    }

    setSessionCookie(await signToken(tabletSessionPayload({ id: user.id, business_id: user.business_id, role: user.role, name: user.name }, tablet.id, user.business)))
    await prisma.restauranteTablet.updateMany({ where: { id: tablet.id, business_id: tablet.business_id }, data: { last_used_at: new Date() } })
    return NextResponse.json({ ok: true, home: HOME_BY_ROLE[user.role], user: { id: user.id, name: user.name, role: user.role } })
  } catch (err) {
    console.error('[tableta] POST entrar falló:', err instanceof Error ? err.message : 'error')
    return NextResponse.json({ error: 'Algo salió mal. Intenta de nuevo.' }, { status: 500 })
  }
}
