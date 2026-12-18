import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { getSession } from '@/lib/auth'
import type { SessionPayload as SessionUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  CHEQUEO_MIN, CONFIANZA_MIN, MIN_OPINIONES, QUIETA_MIN, RITUALES_MAX, SOPORTE_MIN, TEXTO_MAX, TIPOS_CATEGORIA, TOPE_CUENTA, momentoSchema,
  asistenteDe, readServicioAjustes, textoEnTrato,
} from '@/lib/servicio/momentos'
import { VERSIONES_ASISTENTE, nombrePropioSchema } from '@/lib/servicio/asistente'
import { esDueno, invalidarPares, leerRituales, tiposDeCategoria } from '@/lib/servicio/server'
import type { ServicioConfigDTO } from '@/types/servicio'

/**
 * Configuración › Servicio (solo el dueño: admin / super_admin).
 *   GET → ajustes (settings.servicio_tips), rituales (todos, activos o no), categorías con su tipo y usuarios del equipo.
 *   PUT → guarda todo junto en una transacción: los ajustes y la lista de rituales (el orden es el del arreglo; los que
 *         faltan se borran, sus marcas ya hechas quedan con el texto copiado).
 * business_id siempre de la sesión; un ritual o una categoría de otro negocio se rechaza.
 */

const rango = (r: { min: number; max: number }) => z.number().int().min(r.min).max(r.max)

const putSchema = z.object({
  ajustes: z.object({
    activo:          z.boolean(),
    chequeo_min:     rango(CHEQUEO_MIN),
    quieta_min:      rango(QUIETA_MIN),
    max_por_cuenta:  rango(TOPE_CUENTA),
    usuarios_off:    z.array(z.number().int().positive()).max(500),
    tipos_categoria: z.record(z.string().regex(/^\d+$/), z.enum(TIPOS_CATEGORIA)),
    combina_activo:  z.boolean(),
    soporte_min:     rango(SOPORTE_MIN),
    confianza_min:   rango(CONFIANZA_MIN),
    // Estímulo al equipo (F4). Opcionales: un cliente que no los manda conserva lo guardado.
    equipo_reconocimientos: z.boolean().optional(),
    equipo_min_opiniones:   rango(MIN_OPINIONES).optional(),
    equipo_resumen:         z.boolean().optional(),
    // F5: avisos del día y consejos del sistema para el dueño. Opcionales igual que los del equipo.
    avisos_dueno:           z.boolean().optional(),
    tips_sistema:           z.boolean().optional(),
    // Versión del asistente y nombre propio opcional (máx. 20). Opcionales: sin ellos se conserva lo guardado.
    asistente_version:      z.enum(VERSIONES_ASISTENTE).optional(),
    asistente_nombre:       nombrePropioSchema.optional(),
  }),
  rituales: z.array(z.object({
    id:      z.number().int().positive().optional(),
    texto:   z.string().trim().min(1, 'Escribe el ritual').max(TEXTO_MAX),
    momento: momentoSchema,
    activo:  z.boolean(),
  })).max(RITUALES_MAX),
})

type Acceso = { ok: true; session: SessionUser } | { ok: false; error: NextResponse }

async function dueno(): Promise<Acceso> {
  const session = await getSession()
  if (!session) return { ok: false, error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) }
  if (!esDueno(session.role)) return { ok: false, error: NextResponse.json({ error: 'Sin permiso' }, { status: 403 }) }
  return { ok: true, session }
}

async function leer(businessId: number): Promise<ServicioConfigDTO> {
  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true } })
  const ajustes = readServicioAjustes(b?.settings)
  const [rituales, categorias, usuarios] = await Promise.all([
    // Los rituales de plantilla se ven en el trato del asistente elegido (lo mismo que ve el equipo); los escritos a mano, tal cual.
    leerRituales(businessId, false).then(rs => rs.map(r => ({ ...r, texto: textoEnTrato(r.texto, asistenteDe(ajustes).trato, r.momento) }))),
    tiposDeCategoria(businessId, ajustes),
    prisma.user.findMany({
      where:   { business_id: businessId, is_active: true, role: { in: ['admin', 'cashier', 'mesero'] } },
      orderBy: { name: 'asc' },
      select:  { id: true, name: true, role: true },
    }),
  ])
  return { ajustes, rituales, categorias, usuarios: usuarios.map(u => ({ id: u.id, nombre: u.name, rol: u.role })) }
}

export async function GET(): Promise<NextResponse> {
  const d = await dueno()
  if (!d.ok) return d.error
  return NextResponse.json(await leer(d.session.businessId), { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const d = await dueno()
  if (!d.ok) return d.error
  const parsed = putSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })
  const { ajustes, rituales } = parsed.data
  const businessId = d.session.businessId

  // Categorías y usuarios nombrados deben ser de este negocio (los ajenos se descartan, nunca se guardan).
  const [cats, users] = await Promise.all([
    prisma.category.findMany({ where: { business_id: businessId, id: { in: Object.keys(ajustes.tipos_categoria).map(Number) } }, select: { id: true } }),
    prisma.user.findMany({ where: { business_id: businessId, id: { in: ajustes.usuarios_off } }, select: { id: true } }),
  ])
  const catsOk = new Set(cats.map(c => String(c.id)))
  const tipos_categoria = Object.fromEntries(Object.entries(ajustes.tipos_categoria).filter(([id]) => catsOk.has(id)))
  const usuarios_off = users.map(u => u.id)

  const existentes = await prisma.servicioRitual.findMany({ where: { business_id: businessId }, select: { id: true } })
  const propios = new Set(existentes.map(r => r.id))
  if (rituales.some(r => r.id !== undefined && !propios.has(r.id))) return NextResponse.json({ error: 'Ritual no encontrado' }, { status: 404 })
  const quedan = new Set(rituales.flatMap(r => (r.id !== undefined ? [r.id] : [])))

  await prisma.$transaction(async tx => {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { settings: true } })
    const settings = (b?.settings ?? {}) as Record<string, unknown>
    const previo = readServicioAjustes(b?.settings)
    const equipo = {
      equipo_reconocimientos: ajustes.equipo_reconocimientos ?? previo.equipo_reconocimientos,
      equipo_min_opiniones:   ajustes.equipo_min_opiniones ?? previo.equipo_min_opiniones,
      equipo_resumen:         ajustes.equipo_resumen ?? previo.equipo_resumen,
      avisos_dueno:           ajustes.avisos_dueno ?? previo.avisos_dueno,
      tips_sistema:           ajustes.tips_sistema ?? previo.tips_sistema,
      asistente_version:      ajustes.asistente_version ?? previo.asistente_version,
      asistente_nombre:       ajustes.asistente_nombre ?? previo.asistente_nombre,
    }
    await tx.business.update({
      where: { id: businessId },
      data:  { settings: { ...settings, servicio_tips: { ...ajustes, ...equipo, tipos_categoria, usuarios_off } } as Prisma.InputJsonValue },
    })
    const borrar = existentes.filter(r => !quedan.has(r.id)).map(r => r.id)
    if (borrar.length > 0) await tx.servicioRitual.deleteMany({ where: { business_id: businessId, id: { in: borrar } } })
    for (let orden = 0; orden < rituales.length; orden++) {
      const r = rituales[orden]
      const data = { texto: r.texto, momento: r.momento, activo: r.activo, orden }
      if (r.id !== undefined) await tx.servicioRitual.update({ where: { id: r.id }, data })
      else await tx.servicioRitual.create({ data: { business_id: businessId, ...data } })
    }
  })
  invalidarPares(businessId) // umbrales nuevos: "Combina con…" se recalcula en el próximo contexto
  return NextResponse.json(await leer(businessId))
}
