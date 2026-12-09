import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { badRequest, handleRestauranteError, readJson, requireRestauranteAccess } from '@/lib/restaurante-server'
import { hashToken, IDLE_DEFAULT, newToken, setTabletCookie, tabletCreateSchema, TABLET_COOKIE } from '@/lib/tableta'
import { cookies } from 'next/headers'

const LIST_SELECT = { id: true, name: true, idle_minutes: true, created_at: true, last_used_at: true, token_hash: true } as const

// GET /api/restaurante/tabletas — tabletas activas del negocio (solo admin). `current` marca el equipo desde el que se mira.
export async function GET() {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const rows = await prisma.restauranteTablet.findMany({ where: { business_id: access.session.businessId, revoked_at: null }, select: LIST_SELECT, orderBy: { id: 'asc' } })
    const mine = cookies().get(TABLET_COOKIE)?.value
    const mineHash = mine ? hashToken(mine) : null
    return NextResponse.json({ ok: true, tablets: rows.map(({ token_hash, ...t }) => ({ ...t, current: token_hash === mineHash })) })
  } catch (err) {
    return handleRestauranteError(err, 'GET /api/restaurante/tabletas')
  }
}

// POST /api/restaurante/tabletas { name, idle_minutes? } — este equipo pasa a ser "Tableta del local": se guarda su cookie.
export async function POST(req: NextRequest) {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    const parsed = tabletCreateSchema.safeParse(await readJson(req))
    if (!parsed.success) return badRequest(parsed.error)
    const token = newToken()
    const created = await prisma.restauranteTablet.create({
      data: { business_id: access.session.businessId, name: parsed.data.name, token_hash: hashToken(token), idle_minutes: parsed.data.idle_minutes ?? IDLE_DEFAULT },
      select: { id: true, name: true, idle_minutes: true, created_at: true, last_used_at: true },
    })
    setTabletCookie(token)
    return NextResponse.json({ ok: true, tablet: { ...created, current: true } }, { status: 201 })
  } catch (err) {
    return handleRestauranteError(err, 'POST /api/restaurante/tabletas')
  }
}
