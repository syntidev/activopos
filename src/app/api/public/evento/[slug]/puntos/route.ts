import { NextResponse } from 'next/server'
import { loadEvento } from '@/lib/evento'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { puntosPublicos } from '@/lib/evento-puntos'
import { catalogLimiter, getClientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

/**
 * Puntos de hidratación visibles, por km, con el patrocinante vigente de cada Vitrina Punto.
 * `hidrataciones` = cantidad de puntos visibles (la cifra del sitio). Caché corto en el borde: 60 s.
 */
export async function GET(req: Request, { params }: { params: { slug: string } }) {
  try {
    await catalogLimiter.consume(getClientIp(req))
  } catch {
    return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
  }
  try {
    const evento = await loadEvento(params.slug)
    if (!evento?.eventoId) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    const base = currentCustomDomain()?.kind === 'evento' ? '' : `/evento/${params.slug}`
    const puntos = await puntosPublicos(evento.eventoId, base)
    return NextResponse.json(
      { ok: true, hidrataciones: puntos.length, puntos },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=30' } },
    )
  } catch (err) {
    console.error('[evento] GET puntos público falló:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
