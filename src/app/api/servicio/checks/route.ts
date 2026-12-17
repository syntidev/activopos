import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import type { SessionPayload as SessionUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { momentoSchema, TEXTO_MAX } from '@/lib/servicio/momentos'
import { puedeUsarServicio } from '@/lib/servicio/server'
import type { CheckDTO } from '@/types/servicio'

/**
 * Checklist de servicio por cuenta (servicio_checks): quién marcó qué ritual, en qué cuenta y a qué hora (base de F4).
 *   GET  ?cuenta=ID[,ID…] → lo marcado en esas cuentas (máx. 60 ids).
 *   POST { cuenta_id, cuenta_etiqueta, ritual_id | null, ritual_texto, momento, estado } → marca (o actualiza) el ritual.
 * business_id y user_id SIEMPRE de la sesión. La cuenta puede haberse cobrado ya (el borrador se borra al cobrar: el ritual
 * "despedida" se marca después): si todavía existe, debe ser de este negocio.
 */

const idsSchema = z.string().regex(/^\d+(,\d+){0,59}$/).transform(v => v.split(',').map(Number))

const postSchema = z.object({
  cuenta_id:       z.number().int().positive(),
  cuenta_etiqueta: z.string().trim().min(1).max(60),
  ritual_id:       z.number().int().positive().nullable(),
  ritual_texto:    z.string().trim().min(1).max(TEXTO_MAX),
  momento:         momentoSchema,
  estado:          z.enum(['hecho', 'omitido']),
})

type Acceso = { ok: true; session: SessionUser } | { ok: false; error: NextResponse }

async function sesion(): Promise<Acceso> {
  const session = await getSession()
  if (!session) return { ok: false, error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) }
  if (!puedeUsarServicio(session.role)) return { ok: false, error: NextResponse.json({ error: 'Sin permiso' }, { status: 403 }) }
  return { ok: true, session }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const s = await sesion()
  if (!s.ok) return s.error
  const cuenta = idsSchema.safeParse(req.nextUrl.searchParams.get('cuenta'))
  if (!cuenta.success) return NextResponse.json({ error: 'Cuenta inválida', issues: cuenta.error.issues }, { status: 400 })
  const filas = await prisma.servicioCheck.findMany({
    where:   { business_id: s.session.businessId, cuenta_id: { in: cuenta.data } },
    orderBy: { created_at: 'asc' },
    include: { user: { select: { name: true } } },
  })
  const checks: CheckDTO[] = filas.map(f => ({
    cuenta_id: f.cuenta_id, ritual_id: f.ritual_id, ritual_texto: f.ritual_texto, momento: momentoSchema.catch('abrir').parse(f.momento),
    estado: f.estado === 'omitido' ? 'omitido' : 'hecho', usuario: f.user.name, created_at: f.created_at.toISOString(),
  }))
  return NextResponse.json({ checks }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const s = await sesion()
  if (!s.ok) return s.error
  const parsed = postSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })
  const d = parsed.data
  const businessId = s.session.businessId

  // La cuenta, si todavía existe, es de este negocio (un id de otro negocio no se acepta). Cobrada = ya no existe.
  const venta = await prisma.sale.findUnique({ where: { id: d.cuenta_id }, select: { business_id: true } })
  if (venta && venta.business_id !== businessId) return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 })
  if (d.ritual_id !== null) {
    const ritual = await prisma.servicioRitual.findFirst({ where: { id: d.ritual_id, business_id: businessId }, select: { id: true } })
    if (!ritual) return NextResponse.json({ error: 'Ritual no encontrado' }, { status: 404 })
  }

  const datos = {
    cuenta_etiqueta: d.cuenta_etiqueta, ritual_texto: d.ritual_texto, momento: d.momento, estado: d.estado, user_id: s.session.userId,
  }
  // "Hecho" gana sobre "Ahora no": un omitido nunca borra un hecho ya guardado (otra tableta pudo marcarlo antes).
  if (d.ritual_id !== null) {
    const previo = await prisma.servicioCheck.findUnique({ where: { cuenta_id_ritual_id: { cuenta_id: d.cuenta_id, ritual_id: d.ritual_id } } })
    if (previo && previo.business_id !== businessId) return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 })
    if (previo?.estado === 'hecho' && d.estado === 'omitido') return NextResponse.json({ ok: true, estado: 'hecho' })
    await prisma.servicioCheck.upsert({
      where:  { cuenta_id_ritual_id: { cuenta_id: d.cuenta_id, ritual_id: d.ritual_id } },
      create: { business_id: businessId, cuenta_id: d.cuenta_id, ritual_id: d.ritual_id, ...datos },
      update: datos,
    })
  } else {
    // Tip del sistema (sin ritual del dueño): una fila por marca.
    await prisma.servicioCheck.create({ data: { business_id: businessId, cuenta_id: d.cuenta_id, ritual_id: null, ...datos } })
  }
  return NextResponse.json({ ok: true, estado: d.estado }, { status: 201 })
}
