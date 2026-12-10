import { NextResponse } from 'next/server'
import { z } from 'zod'
import { loadEvento } from '@/lib/evento'
import { currentCustomDomain } from '@/lib/catalog-links-server'
import { patrociniosVisibles } from '@/lib/patrocinios'
import { UBICACIONES } from '@/lib/patrocinios-reglas'
import { catalogLimiter, getClientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const ubicacionSchema = z.enum(UBICACIONES)

export async function GET(req: Request, { params }: { params: { slug: string } }) {
  try {
    await catalogLimiter.consume(getClientIp(req))
  } catch {
    return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })
  }
  const ubicacion = ubicacionSchema.safeParse(new URL(req.url).searchParams.get('ubicacion'))
  if (!ubicacion.success) return NextResponse.json({ error: 'Ubicación inválida' }, { status: 400 })
  try {
    const evento = await loadEvento(params.slug)
    if (!evento?.eventoId) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    const base = currentCustomDomain()?.kind === 'evento' ? '' : `/evento/${params.slug}`
    return NextResponse.json({ ok: true, patrocinantes: await patrociniosVisibles(evento.eventoId, ubicacion.data, undefined, base) })
  } catch (err) {
    console.error('[evento] GET patrocinantes público falló:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}
