import { NextResponse } from 'next/server'
import { loadEvento } from '@/lib/evento'
import { prisma } from '@/lib/prisma'
import { PATROCINIO_INCLUDE } from '@/lib/patrocinios'
import { esPublicable } from '@/lib/patrocinios-reglas'
import { businessDateKey } from '@/lib/business-day'

export const dynamic = 'force-dynamic'

/**
 * Enlace propio del cuadro. Redirige SOLO al destino guardado en DB (sin open redirect) y solo si el patrocinante
 * está al día. El conteo de clics llega en L4.
 */
export async function GET(_req: Request, { params }: { params: { slug: string; id: string } }) {
  const noEsta = () => new NextResponse('No encontrado', { status: 404 })
  const evento = await loadEvento(params.slug)
  if (!evento?.eventoId || !/^\d{1,9}$/.test(params.id)) return noEsta()
  const p = await prisma.patrocinio.findFirst({
    where:   { id: Number(params.id), evento_id: evento.eventoId },
    include: PATROCINIO_INCLUDE,
  })
  if (!p?.url_destino || !esPublicable(p, businessDateKey())) return noEsta()
  return NextResponse.redirect(p.url_destino, 302)
}
