import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getClientIp, opinionIpLimiter } from '@/lib/rate-limit'
import { guardarOpinion } from '@/lib/opinion-server'
import { OPINION_CHIPS } from '@/types/opinion'
import { PREGUNTAS_MAX } from '@/lib/servicio/verificado'

/**
 * POST /api/public/opinion/<token> — opinión privada del cliente, sin sesión (página /opina/<token>).
 * El token es firmado, de un solo uso y caduca a los 7 días (lib/opinion.ts). Límite por IP (opinionIpLimiter).
 * Respuestas: 201 guardada · 400 datos inválidos · 404 enlace inválido · 409 ya opinó · 410 caducado · 429 límite.
 */
const schema = z.strictObject({
  rating:     z.number().int().min(1).max(5),
  comentario: z.string().trim().max(500).optional(),
  chips:      z.array(z.enum(OPINION_CHIPS)).max(OPINION_CHIPS.length).optional(),
  // Servicio verificable: respuestas sí/no a las preguntas de su mesa (opcionales; ids fuera de la venta se ignoran).
  confirmaciones: z.array(z.strictObject({ id: z.number().int().positive(), si: z.boolean() })).max(PREGUNTAS_MAX).optional(),
})

const MENSAJE = {
  invalido: { status: 404, error: 'Este enlace no es válido.' },
  apagado:  { status: 404, error: 'Este negocio no está recibiendo opiniones ahora.' },
  usado:    { status: 409, error: 'Ya recibimos tu opinión por esta compra. ¡Gracias!' },
  caducado: { status: 410, error: 'Este enlace ya venció: las opiniones se reciben hasta 7 días después de la compra.' },
} as const

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  try {
    await opinionIpLimiter.consume(getClientIp(req))
  } catch {
    return NextResponse.json({ error: 'Demasiados intentos. Prueba de nuevo en unos minutos.' }, { status: 429 })
  }

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Elige una calificación de 1 a 5.', issues: parsed.error.issues }, { status: 400 })

  const r = await guardarOpinion(params.token, {
    rating:     parsed.data.rating,
    comentario: parsed.data.comentario || null,
    chips:      Array.from(new Set(parsed.data.chips ?? [])),
    confirmaciones: parsed.data.confirmaciones ?? [],
  })
  if (!r.ok) {
    const m = MENSAJE[r.estado]
    return NextResponse.json({ error: m.error, estado: r.estado }, { status: m.status })
  }
  return NextResponse.json({ ok: true }, { status: 201 })
}
