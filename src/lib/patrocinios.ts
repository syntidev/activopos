/** Patrocinios con base de datos: lectura pública, cupos, activos asignados y DTO del panel. Las reglas puras están en patrocinios-reglas.ts. */
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { TenantPrisma } from '@/lib/prisma-tenant'
import { businessDateKey } from '@/lib/business-day'
import { EventoError } from '@/lib/evento-admin'
import { esVisible, estaAlDia, estadoEfectivo, fechaKey, ocupaCupo, situacionCuota, type Modalidad, type Ubicacion } from '@/lib/patrocinios-reglas'
import type { PatrocinadorPublico, PatrocinioDTO } from '@/types/patrocinios'

/** Cliente con scope de negocio, normal o dentro de una transacción. */
type Db = Pick<TenantPrisma, 'patrocinio' | 'patrocinioNivel' | 'activoPatrocinio' | 'patrocinioActivo'>

export const PATROCINIO_INCLUDE = {
  nivel:   true,
  cuotas:  { orderBy: { periodo: 'asc' } },
  activos: { include: { activo: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.PatrocinioInclude

type PatrocinioFull = Prisma.PatrocinioGetPayload<{ include: typeof PATROCINIO_INCLUDE }>

const MS_DIA = 86_400_000

/** Única fuente de lo que se muestra al público. `base` = prefijo del enlace de clic ('' en el subdominio). */
export async function patrociniosVisibles(
  eventoId: number,
  ubicacion: Ubicacion,
  hoy: string = businessDateKey(),
  base = '',
): Promise<PatrocinadorPublico[]> {
  const filas = await prisma.patrocinio.findMany({
    where: {
      evento_id: eventoId,
      estado:    'activo',
      activos:   { some: { activo: { tipo: 'web', ubicacion } } },
    },
    include: PATROCINIO_INCLUDE,
  })
  return filas
    .filter(p => esVisible(p, ubicacion, hoy))
    .sort((a, b) => (a.nivel?.orden ?? Number.MAX_SAFE_INTEGER) - (b.nivel?.orden ?? Number.MAX_SAFE_INTEGER) || a.empresa.localeCompare(b.empresa, 'es'))
    .map(p => {
      const tamano = p.nivel?.tamano ?? 'pequeno'
      return {
        id:      p.id,
        empresa: p.empresa,
        logo:    p.sin_logo ? null : p.logo_path,
        url:     p.url_destino ? `${base}/r/${p.id}?u=${ubicacion}` : null,
        frase:   tamano === 'grande' ? p.frase : null,
        nivel:   p.nivel?.nombre ?? null,
        tamano,
      }
    })
}

export function serializePatrocinio(p: PatrocinioFull, hoy: string = businessDateKey()): PatrocinioDTO {
  const hasta = p.vigente_hasta ? fechaKey(p.vigente_hasta) : null
  return {
    id:              p.id,
    nivel_id:        p.nivel_id,
    nivel:           p.nivel?.nombre ?? null,
    empresa:         p.empresa,
    contacto_nombre: p.contacto_nombre,
    telefono:        p.telefono,
    email:           p.email,
    rif:             p.rif,
    logo_path:       p.logo_path,
    sin_logo:        p.sin_logo,
    pide_diseno:     p.pide_diseno,
    url_destino:     p.url_destino,
    frase:           p.frase,
    estado:          estadoEfectivo(p, hoy),
    motivo_rechazo:  p.motivo_rechazo,
    modalidad:       p.modalidad,
    precio_usd:      Number(p.precio_usd),
    dias_gracia:     p.dias_gracia,
    vigente_desde:   p.vigente_desde ? fechaKey(p.vigente_desde) : null,
    vigente_hasta:   hasta,
    dias_restantes:  hasta ? Math.round((Date.parse(hasta) - Date.parse(hoy)) / MS_DIA) : null,
    al_dia:          estaAlDia(p, hoy),
    tiene_reporte:   p.reporte_token_hash !== null,
    created_at:      p.created_at.toISOString(),
    cuotas: p.cuotas.map(c => ({
      id:            c.id,
      periodo:       c.periodo,
      monto_usd:     Number(c.monto_usd),
      situacion:     situacionCuota(c, p.dias_gracia, hoy),
      pagado_monto:  c.pagado_monto === null ? null : Number(c.pagado_monto),
      pagado_metodo: c.pagado_metodo,
      pagado_ref:    c.pagado_ref,
      pagado_at:     c.pagado_at?.toISOString() ?? null,
    })),
    activos: p.activos.map(a => ({
      activo_id:      a.activo_id,
      nombre:         a.activo.nombre,
      tipo:           a.activo.tipo,
      ubicacion:      a.activo.ubicacion,
      suelto:         a.suelto,
      estado_entrega: a.estado_entrega,
      nota:           a.nota,
    })),
  }
}

export async function getPatrocinio(db: Db, eventoId: number, id: number): Promise<PatrocinioFull> {
  const p = await db.patrocinio.findFirst({ where: { id, evento_id: eventoId }, include: PATROCINIO_INCLUDE })
  if (!p) throw new EventoError(404, 'Patrocinante no encontrado')
  return p
}

/** Patrocinios que apartan cupo hoy, con lo que ocupan. */
export async function ocupacion(db: Db, eventoId: number, hoy: string = businessDateKey()): Promise<{ niveles: Map<number, number>; activos: Map<number, number> }> {
  const filas = await db.patrocinio.findMany({
    where:  { evento_id: eventoId, estado: { in: ['pendiente_pago', 'activo'] } },
    select: { id: true, nivel_id: true, estado: true, vigente_hasta: true, activos: { select: { activo_id: true } } },
  })
  const niveles = new Map<number, number>()
  const activos = new Map<number, number>()
  for (const p of filas.filter(f => ocupaCupo(f, hoy))) {
    if (p.nivel_id !== null) niveles.set(p.nivel_id, (niveles.get(p.nivel_id) ?? 0) + 1)
    for (const a of p.activos) activos.set(a.activo_id, (activos.get(a.activo_id) ?? 0) + 1)
  }
  return { niveles, activos }
}

/**
 * 422 si el paquete o algún activo ya no tiene cupo. Se llama ANTES de que el patrocinio empiece a ocupar.
 * ponytail: sin bloqueo de fila; dos admins aprobando a la vez podrían pasarse por uno.
 */
export async function exigirCupo(db: Db, eventoId: number, nivelId: number | null, activoIds: readonly number[]): Promise<void> {
  const usados = await ocupacion(db, eventoId)
  if (nivelId !== null) {
    const nivel = await db.patrocinioNivel.findFirst({ where: { id: nivelId, evento_id: eventoId } })
    if (!nivel) throw new EventoError(422, 'Ese paquete no existe en este evento')
    if ((usados.niveles.get(nivel.id) ?? 0) >= nivel.cupos_max) throw new EventoError(422, `No quedan cupos de ${nivel.nombre}`)
  }
  if (activoIds.length === 0) return
  const activos = await db.activoPatrocinio.findMany({ where: { id: { in: [...activoIds] }, evento_id: eventoId } })
  const lleno = activos.find(a => (usados.activos.get(a.id) ?? 0) >= a.cupos)
  if (lleno) throw new EventoError(422, `No quedan cupos de "${lleno.nombre}"`)
}

/** Todos los ids deben ser activos de ESTE evento (y por tanto de este negocio). */
export async function exigirActivos(db: Db, eventoId: number, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return
  const n = await db.activoPatrocinio.count({ where: { id: { in: [...ids] }, evento_id: eventoId } })
  if (n !== ids.length) throw new EventoError(422, 'Hay un activo que no existe en este evento')
}

/** Activos de un paquete (vacío si no hay paquete). */
export async function activosDeNivel(db: Db, eventoId: number, nivelId: number | null): Promise<number[]> {
  if (nivelId === null) return []
  const nivel = await db.patrocinioNivel.findFirst({
    where:   { id: nivelId, evento_id: eventoId },
    include: { activos: { select: { activo_id: true } } },
  })
  if (!nivel) throw new EventoError(422, 'Ese paquete no existe en este evento')
  return nivel.activos.map(a => a.activo_id)
}

/** Precio pactado: el que se indique o, si falta, el del paquete según la modalidad. */
export async function precioPactado(db: Db, nivelId: number | null, modalidad: Modalidad, indicado: number | undefined): Promise<number> {
  if (indicado !== undefined) return indicado
  const nivel = nivelId === null ? null : await db.patrocinioNivel.findFirst({ where: { id: nivelId } })
  const precio = modalidad === 'temporada' ? nivel?.precio_temporada_usd : nivel?.precio_mensual_usd
  if (precio === undefined || precio === null) throw new EventoError(422, 'Falta el precio acordado')
  return Number(precio)
}

/** Deja los activos del paquete elegido; conserva los vendidos sueltos y la entrega de los que ya estaban. */
export async function sincronizarActivos(db: Db, businessId: number, patrocinioId: number, activoIds: readonly number[]): Promise<void> {
  await db.patrocinioActivo.deleteMany({ where: { patrocinio_id: patrocinioId, suelto: false, activo_id: { notIn: [...activoIds] } } })
  const actuales = new Set((await db.patrocinioActivo.findMany({ where: { patrocinio_id: patrocinioId } })).map(a => a.activo_id))
  const nuevos = activoIds.filter(id => !actuales.has(id))
  if (nuevos.length) {
    await db.patrocinioActivo.createMany({ data: nuevos.map(activo_id => ({ business_id: businessId, patrocinio_id: patrocinioId, activo_id })) })
  }
}
