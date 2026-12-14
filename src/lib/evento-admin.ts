/** Puerta, validación y errores de TODOS los endpoints /api/evento. */
import { NextResponse } from 'next/server'
import { Prisma, type Evento } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import type { SessionPayload } from '@/lib/auth'
import type { TenantPrisma } from '@/lib/prisma-tenant'
import { TenantError, getAuthenticatedTenant } from '@/lib/tenant'
import { UBICACIONES, fechaKey, keyFecha } from '@/lib/patrocinios-reglas'

export class EventoError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 422, message: string) {
    super(message)
    this.name = 'EventoError'
  }
}

export interface EventoAccess {
  session: SessionPayload
  db: TenantPrisma
}

/** Solo admin de un negocio con el módulo encendido (Business.evento_enabled). business_id sale de la sesión. */
export async function requireEventoAccess(): Promise<EventoAccess> {
  const { session, db } = await getAuthenticatedTenant()
  if (session.role !== 'admin' && session.role !== 'super_admin') throw new TenantError('FORBIDDEN')
  const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { evento_enabled: true } })
  if (!business?.evento_enabled) throw new TenantError('FORBIDDEN')
  return { session, db }
}

export function parseId(raw: string): number {
  const id = /^\d{1,9}$/.test(raw) ? Number(raw) : 0
  if (id <= 0) throw new EventoError(404, 'No encontrado')
  return id
}

/** Acceso + evento del negocio de la sesión (404 si es de otro). */
export async function requireEvento(eventoId: string): Promise<EventoAccess & { evento: Evento }> {
  const access = await requireEventoAccess()
  const evento = await access.db.evento.findFirst({ where: { id: parseId(eventoId) } })
  if (!evento) throw new EventoError(404, 'Evento no encontrado')
  return { ...access, evento }
}

export function handleEventoError(err: unknown, context: string): NextResponse {
  if (err instanceof TenantError || err instanceof EventoError) {
    return NextResponse.json({ error: err.message }, { status: err.status })
  }
  if (err instanceof z.ZodError) return NextResponse.json({ error: 'Datos inválidos', issues: err.issues }, { status: 400 })
  if (err instanceof SyntaxError) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    return NextResponse.json({ error: 'Ya existe' }, { status: 409 })
  }
  console.error(`[evento] ${context} falló:`, err)
  return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
}

/* ── Schemas ── */

const texto = (max: number) => z.string().trim().min(1).max(max)
const opcional = (max: number) => z.string().trim().max(max).transform(v => v || null).nullable().optional()
const usd = z.number().min(0).max(99_999_999.99).multipleOf(0.01)
const cupos = z.number().int().min(1).max(1000)
const orden = z.number().int().min(0).max(1000)
export const fechaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD')
  .refine(v => !Number.isNaN(keyFecha(v).getTime()) && fechaKey(keyFecha(v)) === v, 'Fecha inválida')
const telefono = z.string().trim().max(30).transform(v => v.replace(/[^\d+]/g, '')).refine(v => v.length >= 7, 'Teléfono inválido')
/** Solo http/https: el enlace de clic redirige aquí (nunca javascript: ni data:). */
const urlWeb = z.string().trim().max(500).url('Enlace inválido').refine(v => /^https?:\/\//i.test(v), 'El enlace debe empezar con http')
const ids = z.array(z.number().int().positive()).max(50).transform(a => Array.from(new Set(a)))

/* Formas de pago por método. `detalle` entra opcional (el panel reenvía lo que leyó) y se vuelve a armar aquí. */
const cuenta = texto(80)
const detalle = z.string().max(300).optional()
const formaDePago = z.union([
  z.object({ metodo: z.literal('zelle'), correo: cuenta, titular: cuenta, detalle }).strict(),
  z.object({ metodo: z.literal('binance'), cuenta, titular: cuenta.optional(), detalle }).strict(),
  z.object({ metodo: z.literal('pago_movil'), banco: cuenta, cedula: cuenta, telefono: cuenta, detalle }).strict(),
  z.object({ metodo: z.literal('efectivo'), instrucciones: texto(200), detalle }).strict(),
  // ponytail: texto libre del panel L2-B; se quita cuando L3-B mande los campos por método.
  z.object({ metodo: texto(40), detalle: texto(300) }).strict(),
]).transform(forma => {
  const { metodo, detalle: escrito, ...campos } = forma as Record<string, string | undefined>
  const partes = Object.values(campos).filter(Boolean)
  return { metodo: metodo ?? '', ...campos, detalle: partes.length ? partes.join(' · ') : escrito ?? '' }
})

export const eventoPatchSchema = z.object({
  nombre:            texto(120),
  fecha_evento:      fechaSchema,
  tema:              z.enum(['clasico', 'vdv2027']),
  cifras:            z.record(texto(40), z.union([texto(40), z.number()])).refine(o => Object.keys(o).length <= 20, 'Máximo 20 cifras').nullable(),
  datos_pago:        z.array(formaDePago).max(10).nullable(),
  whatsapp_contacto: telefono.nullable(),
  salida_nombre:     texto(60).nullable(),
  meta_nombre:       texto(60).nullable(),
}).strict().partial()

export const activoSchema = z.object({
  tipo:       z.enum(['web', 'fisico']),
  nombre:     texto(120),
  ubicacion:  z.enum(UBICACIONES).nullable().optional(),
  precio_usd: usd,
  cupos,
  orden:      orden.optional(),
  activo:     z.boolean().optional(),
}).strict()
export const activoPatchSchema = activoSchema.partial()

/** Web exige ubicación; físico no puede tenerla (así nunca enciende un cuadro). */
export function exigirUbicacion(tipo: 'web' | 'fisico', ubicacion: string | null | undefined): void {
  if ((tipo === 'web') !== Boolean(ubicacion)) throw new EventoError(422, 'Un activo web lleva ubicación; uno físico no')
}

export const nivelSchema = z.object({
  nombre:               texto(80),
  precio_temporada_usd: usd,
  precio_mensual_usd:   usd.nullable().optional(),
  cupos_max:            cupos,
  orden:                orden.optional(),
  tamano:               z.enum(['grande', 'mediano', 'pequeno']),
  activo_ids:           ids,
}).strict()
export const nivelPatchSchema = nivelSchema.partial()

const datosPatrocinante = {
  empresa:         texto(120),
  contacto_nombre: texto(120),
  telefono,
  email:           z.string().trim().toLowerCase().max(160).email('Correo inválido').nullable().optional(),
  rif:             opcional(20),
  url_destino:     urlWeb.nullable().optional(),
  frase:           opcional(80),
  sin_logo:        z.boolean().optional(),
  pide_diseno:     z.boolean().optional(),
  dias_gracia:     z.number().int().min(0).max(27).optional(),
}
const venta = {
  nivel_id:   z.number().int().positive().nullable().optional(),
  modalidad:  z.enum(['temporada', 'mensual']),
  /** Precio pactado; si falta, el del paquete. */
  precio_usd: usd.optional(),
}

/** Alta manual del admin: entra directo en pendiente_pago. */
export const altaSchema = z.object({ ...datosPatrocinante, ...venta, activo_ids: ids.optional() }).strict()
export const patrocinioPatchSchema = z.object({ ...datosPatrocinante, ...venta }).strict().partial()

/** "@marca" → su Instagram. */
const instagram = z.string().trim().regex(/^@[A-Za-z0-9._]{1,30}$/).transform(v => `https://instagram.com/${v.slice(1)}`)
const casilla = z.enum(['true', 'false']).transform(v => v === 'true').optional()

/** Formulario público "Sé patrocinante" (multipart: todo llega como texto). El precio lo pone el servidor. */
export const solicitudSchema = z.object({
  empresa:     texto(120),
  contacto:    texto(120),
  whatsapp:    telefono,
  correo:      z.string().trim().toLowerCase().max(160).email('Correo inválido'),
  rif:         texto(20).optional(),
  nivel_id:    z.coerce.number().int().positive(),
  modalidad:   z.enum(['temporada', 'mensual']),
  url_destino: z.union([instagram, urlWeb]).optional(),
  frase:       texto(80).optional(),
  sin_logo:    casilla,
  pide_diseno: casilla,
}).strict()

export const estadoSchema = z.discriminatedUnion('accion', [
  z.object({ accion: z.literal('aprobar') }).strict(),
  z.object({ accion: z.literal('rechazar'), motivo: texto(300) }).strict(),
  z.object({ accion: z.literal('retirar') }).strict(),
])

export const pagoSchema = z.object({
  /** Cuota que se cobra; si falta, la más vieja sin pagar. */
  periodo:    z.string().regex(/^(temporada|\d{4}-\d{2})$/).optional(),
  monto:      usd.refine(v => v > 0, 'Monto requerido'),
  metodo:     texto(30),
  referencia: opcional(80),
  fecha:      fechaSchema,
  /** Solo al activar: por defecto, desde la fecha del pago hasta 15 días después del evento. */
  vigente_desde: fechaSchema.optional(),
  vigente_hasta: fechaSchema.optional(),
}).strict()

export const anulacionSchema = z.object({ motivo: texto(300) }).strict()

export const sueltoSchema = z.object({ activo_id: z.number().int().positive() }).strict()
export const entregaSchema = z.object({ estado_entrega: z.enum(['pendiente', 'entregado']), nota: opcional(300) }).strict()
