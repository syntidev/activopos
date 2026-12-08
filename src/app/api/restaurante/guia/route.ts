import { NextResponse } from 'next/server'
import { loadGuide } from '@/lib/restaurante-guia'
import { handleRestauranteError, requireRestauranteAccess } from '@/lib/restaurante-server'

/** GET /api/restaurante/guia — qué pasos de "Para empezar a usar el salón" ya están hechos. Solo admin: es quien puede completarlos. */
export async function GET() {
  try {
    const access = await requireRestauranteAccess('admin')
    if (access instanceof NextResponse) return access
    return NextResponse.json({ ok: true, guide: await loadGuide(access.db, access.session.businessId) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return handleRestauranteError(err, 'GET /api/restaurante/guia')
  }
}
