import { z } from 'zod'
import type { EventoPunto, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { TenantPrisma } from '@/lib/prisma-tenant'
import { EventoError } from '@/lib/evento-admin'
import { PATROCINIO_INCLUDE, aPublico, type PatrocinioFull } from '@/lib/patrocinios'
import { businessDateKey } from '@/lib/business-day'
import { esPublicable } from '@/lib/patrocinios-reglas'
import type { MarcaPuntoDTO, PuntoDTO, PuntoPublico, ServicioPunto } from '@/types/evento-puntos'

/** Puntos de hidratación del recorrido: informativos. Sus marcas son patrocinios del organizador (evento_punto_marcas). */
export const ORIGEN_CLIC_PUNTO = 'punto_hidratacion'
export const MAX_PUNTOS = 20
export const MAX_MARCAS = 30
/** Si el evento no declara `cifras.kilometros`, el Gran Fondo mide 200 km. */
export const DISTANCIA_POR_DEFECTO_KM = 200
export const SERVICIOS = ['agua', 'isotonico', 'fruta', 'gel', 'mecanica', 'medico', 'bano'] as const

const texto = (max: number) => z.string().trim().min(1).max(max)
const opcional = (max: number) => z.string().trim().max(max).transform(v => v || null).nullable().optional()

export const puntoSchema = z.object({
  numero:     z.number().int().min(1).max(99).optional(),
  nombre:     texto(60),
  km:         z.number().min(0).max(9999.9).refine(v => Math.round(v * 10) / 10 === v, 'Máximo un decimal'),
  lugar:      texto(120),
  referencia: opcional(200),
  servicios:  z.array(z.enum(SERVICIOS)).max(SERVICIOS.length).transform(s => Array.from(new Set(s))),
  lat:        z.number().min(-90).max(90).nullable().optional(),
  lng:        z.number().min(-180).max(180).nullable().optional(),
  visible:    z.boolean().optional(),
  orden:      z.number().int().min(0).max(1000).optional(),
}).strict()
export const puntoPatchSchema = puntoSchema.partial()
/** Reemplaza las marcas del punto: el orden del arreglo es el orden en pantalla; `principal_id` debe estar en la lista. */
export const marcasSchema = z.object({
  patrocinio_ids: z.array(z.number().int().positive()).max(MAX_MARCAS).refine(a => new Set(a).size === a.length, 'Marcas repetidas'),
  principal_id:   z.number().int().positive().nullable().optional(),
}).strict().refine(d => d.principal_id == null || d.patrocinio_ids.includes(d.principal_id), { message: 'La principal debe estar entre las marcas', path: ['principal_id'] })
export const puntoOrdenSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(MAX_PUNTOS) }).strict()

export interface DatosPunto {
  numero?:     number
  nombre:      string
  km:          number
  /** '' solo lo usa la siembra (punto vacío); la API exige texto. */
  lugar:       string
  referencia?: string | null
  servicios:   ServicioPunto[]
  lat?:        number | null
  lng?:        number | null
  visible?:    boolean
  orden?:      number
}

type Tx = Parameters<Parameters<TenantPrisma['$transaction']>[0]>[0]

/** Kilómetros del evento: cifras.kilometros (número o texto numérico) o los 200 del Gran Fondo. */
export function distanciaEventoKm(cifras: unknown): number {
  const bruto = (cifras as Record<string, unknown> | null)?.kilometros
  const km = typeof bruto === 'number' ? bruto : typeof bruto === 'string' ? Number(bruto.replace(',', '.')) : NaN
  return Number.isFinite(km) && km > 0 ? km : DISTANCIA_POR_DEFECTO_KM
}

export const PUNTO_INCLUDE = {
  marcas: {
    include: { patrocinio: { include: PATROCINIO_INCLUDE } },
    orderBy: [{ principal: 'desc' }, { orden: 'asc' }, { patrocinio_id: 'asc' }],
  },
} satisfies Prisma.EventoPuntoInclude
type PuntoConMarcas = Prisma.EventoPuntoGetPayload<{ include: typeof PUNTO_INCLUDE }>

/** Crea un punto informativo. Nace oculto salvo que se pida lo contrario. Va dentro de una transacción. */
export async function crearPunto(tx: Tx, businessId: number, eventoId: number, d: DatosPunto): Promise<EventoPunto> {
  // ponytail: el tope se cuenta sin bloqueo; dos admins creando a la vez podrían pasar de 20. Admin único por evento.
  if (await tx.eventoPunto.count({ where: { evento_id: eventoId } }) >= MAX_PUNTOS) {
    throw new EventoError(422, `Máximo ${MAX_PUNTOS} puntos`)
  }
  const numero = d.numero ?? ((await tx.eventoPunto.aggregate({ where: { evento_id: eventoId }, _max: { numero: true } }))._max.numero ?? 0) + 1
  return tx.eventoPunto.create({
    data: {
      business_id: businessId, evento_id: eventoId, numero, nombre: d.nombre, km: d.km, lugar: d.lugar,
      referencia: d.referencia ?? null, servicios: d.servicios, lat: d.lat ?? null, lng: d.lng ?? null,
      visible: d.visible ?? false, orden: d.orden ?? numero,
    },
  })
}

const serviciosDe = (json: Prisma.JsonValue): ServicioPunto[] =>
  Array.isArray(json) ? json.filter((s): s is ServicioPunto => (SERVICIOS as readonly unknown[]).includes(s)) : []
const numeroONull = (v: Prisma.Decimal | null): number | null => (v === null ? null : Number(v))

const marcaDTO = (m: PuntoConMarcas['marcas'][number], hoy: string): MarcaPuntoDTO => ({
  patrocinio_id: m.patrocinio_id, empresa: m.patrocinio.empresa, logo_path: m.patrocinio.sin_logo ? null : m.patrocinio.logo_path,
  principal: m.principal, orden: m.orden, visible: esPublicable(m.patrocinio, hoy),
})

export const serializePunto = (p: EventoPunto & Partial<Pick<PuntoConMarcas, 'marcas'>>, hoy: string = businessDateKey()): PuntoDTO => ({
  id: p.id, numero: p.numero, nombre: p.nombre, km: Number(p.km), lugar: p.lugar, referencia: p.referencia,
  servicios: serviciosDe(p.servicios), lat: numeroONull(p.lat), lng: numeroONull(p.lng),
  visible: p.visible, orden: p.orden, marcas: (p.marcas ?? []).map(m => marcaDTO(m, hoy)),
})

/** Reemplaza las marcas del punto (ya validado que el punto es del evento). Todas deben ser patrocinios del mismo evento. */
export async function asignarMarcas(
  tx: Tx, businessId: number, eventoId: number, puntoId: number, patrocinioIds: number[], principalId: number | null,
): Promise<void> {
  const validos = await tx.patrocinio.count({ where: { id: { in: patrocinioIds }, evento_id: eventoId } })
  if (validos !== patrocinioIds.length) throw new EventoError(404, 'Algún patrocinante no existe en este evento')
  await tx.eventoPuntoMarca.deleteMany({ where: { punto_id: puntoId } })
  if (patrocinioIds.length === 0) return
  await tx.eventoPuntoMarca.createMany({
    data: patrocinioIds.map((patrocinio_id, orden) => ({
      punto_id: puntoId, patrocinio_id, business_id: businessId, orden, principal: patrocinio_id === principalId,
    })),
  })
}

/** Solo puntos visibles, por km, y solo las marcas que se pueden mostrar hoy (pago al día o publicadas por el organizador). */
export async function puntosPublicos(eventoId: number, base = ''): Promise<PuntoPublico[]> {
  const hoy = businessDateKey()
  const puntos = await prisma.eventoPunto.findMany({
    where:   { evento_id: eventoId, visible: true },
    include: PUNTO_INCLUDE,
    orderBy: [{ km: 'asc' }, { numero: 'asc' }],
  })
  return puntos.map(p => {
    const visibles = p.marcas.filter(m => esPublicable(m.patrocinio, hoy))
    const publico = (m: PuntoConMarcas['marcas'][number]) => {
      const { empresa, logo, url } = aPublico(m.patrocinio as PatrocinioFull, ORIGEN_CLIC_PUNTO, base)
      return { empresa, logo, url }
    }
    const principal = visibles.find(m => m.principal)
    return {
      numero: p.numero, nombre: p.nombre, km: Number(p.km), lugar: p.lugar, referencia: p.referencia,
      servicios: serviciosDe(p.servicios), lat: numeroONull(p.lat), lng: numeroONull(p.lng),
      principal: principal ? publico(principal) : null, marcas: visibles.map(publico),
    }
  })
}
