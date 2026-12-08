import { NextRequest, NextResponse } from 'next/server'
import { clearSessionCookie, getSession } from '@/lib/auth'

// GET /api/auth/tableta/salir — el dashboard manda aquí a quien tiene una sesión por PIN de una tableta ya revocada:
// se cierra esa sesión y se vuelve al inicio. Solo actúa sobre sesiones por PIN (no cierra sesiones con correo).
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (session?.tabletId) clearSessionCookie()
  return NextResponse.redirect(new URL('/login', req.url), 303)
}
