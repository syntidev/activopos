/**
 * Reglas de patrocinio SIN base de datos (ADR-4): visibilidad, cuotas, estados y cupos.
 * Fechas como clave 'AAAA-MM-DD' en hora del negocio. Imports relativos: los tests lo cargan directo.
 */
import { shiftDateKey } from './business-day'

export const UBICACIONES = ['portada_oficial', 'portada_franja', 'pagina', 'kit', 'pie', 'blog', 'galeria', 'reporte'] as const
export type Ubicacion = (typeof UBICACIONES)[number]

export type Estado = 'solicitud' | 'pendiente_pago' | 'activo' | 'vencido' | 'rechazado' | 'retirado'
export type Modalidad = 'temporada' | 'mensual'

export const PERIODO_TEMPORADA = 'temporada'
/** La temporada cubre hasta estos días después del evento (se puede cambiar al registrar el pago). */
export const DIAS_TRAS_EVENTO = 15

export interface CuotaRegla {
  periodo: string
  pagado: boolean
}

export interface PatrocinioReglas {
  estado: Estado
  modalidad: Modalidad
  dias_gracia: number
  vigente_desde: Date | null
  vigente_hasta: Date | null
  cuotas: readonly CuotaRegla[]
  /** Publicación por acuerdo del organizador (opcional: los tests de pago no la traen). */
  publicado_organizador?: boolean
  publicado_hasta?: Date | null
  activos: readonly { activo: { tipo: 'web' | 'fisico'; ubicacion: string | null } }[]
}

/** Columna @db.Date → clave del día (Prisma la entrega a medianoche UTC). */
export const fechaKey = (d: Date): string => d.toISOString().slice(0, 10)
export const keyFecha = (key: string): Date => new Date(`${key}T00:00:00.000Z`)

const mesAnterior = (mes: string): string => shiftDateKey(`${mes}-01`, -1).slice(0, 7)

export function estadoEfectivo(p: Pick<PatrocinioReglas, 'estado' | 'vigente_hasta'>, hoy: string): Estado {
  return p.estado === 'activo' && p.vigente_hasta && fechaKey(p.vigente_hasta) < hoy ? 'vencido' : p.estado
}

function alDia(p: PatrocinioReglas, hoy: string): boolean {
  const pagado = (periodo: string): boolean => p.cuotas.some(c => c.periodo === periodo && c.pagado)
  if (p.modalidad === 'temporada') return pagado(PERIODO_TEMPORADA)
  const mes = hoy.slice(0, 7)
  if (pagado(mes)) return true
  // Días de gracia: solo para quien venía pagando (mes anterior pagado).
  return p.cuotas.some(c => c.periodo === mes) && Number(hoy.slice(8)) <= 1 + p.dias_gracia && pagado(mesAnterior(mes))
}

/** Activo, vigente y pagado hoy. No mira ubicaciones. */
export function estaAlDia(p: PatrocinioReglas, hoy: string): boolean {
  if (p.estado !== 'activo' || !p.vigente_desde || !p.vigente_hasta) return false
  return fechaKey(p.vigente_desde) <= hoy && hoy <= fechaKey(p.vigente_hasta) && alDia(p, hoy)
}

/** El organizador autorizó mostrarlo, sin pago registrado, hasta `publicado_hasta` (inclusive). Rechazado o retirado nunca. */
export function estaPublicadoPorOrganizador(p: PatrocinioReglas, hoy: string): boolean {
  if (!p.publicado_organizador || !p.publicado_hasta || p.estado === 'rechazado' || p.estado === 'retirado') return false
  return hoy <= fechaKey(p.publicado_hasta)
}

/** Se puede mostrar hoy: al día en pagos (regla de L2) O publicado por el organizador. No mira ubicaciones. */
export const esPublicable = (p: PatrocinioReglas, hoy: string): boolean => estaAlDia(p, hoy) || estaPublicadoPorOrganizador(p, hoy)

/** Quien no paga ni está autorizado no aparece. Solo un activo WEB en esa ubicación enciende el cuadro. */
export function esVisible(p: PatrocinioReglas, ubicacion: Ubicacion, hoy: string): boolean {
  return p.activos.some(a => a.activo.tipo === 'web' && a.activo.ubicacion === ubicacion) && esPublicable(p, hoy)
}

/** Una cuota por mes calendario entre desde y hasta (inclusive), o una sola 'temporada'. */
export function generarCuotas(modalidad: Modalidad, desde: string, hasta: string, precio: number): { periodo: string; monto_usd: number }[] {
  if (hasta < desde) return []
  if (modalidad === 'temporada') return [{ periodo: PERIODO_TEMPORADA, monto_usd: precio }]
  const meses: string[] = []
  const ultimo = hasta.slice(0, 7)
  let [anio, mes] = desde.split('-').map(Number)
  for (;;) {
    const clave = `${anio}-${String(mes).padStart(2, '0')}`
    if (clave > ultimo) break
    meses.push(clave)
    if (mes === 12) { anio += 1; mes = 1 } else mes += 1
  }
  return meses.map(periodo => ({ periodo, monto_usd: precio }))
}

const centavos = (usd: number): number => Math.round(usd * 100)

/** Suma los abonos vigentes (en centavos, sin errores de coma flotante). La cuota está pagada solo si la cubren completa. */
export function resumenPagos(montoUsd: number, pagos: readonly { monto_usd: number; anulado: boolean }[]): { abonado: number; saldo: number; pagado: boolean } {
  const abonado = pagos.reduce((suma, p) => (p.anulado ? suma : suma + centavos(p.monto_usd)), 0)
  const saldo = Math.max(centavos(montoUsd) - abonado, 0)
  return { abonado: abonado / 100, saldo: saldo / 100, pagado: abonado >= centavos(montoUsd) }
}

export type SituacionCuota = 'cobrada' | 'abonada' | 'por_cobrar' | 'vencida'

/** Pasado el día de gracia una cuota mensual incompleta es 'vencida', tenga o no abonos. */
export function situacionCuota(c: CuotaRegla, diasGracia: number, hoy: string, abonado = 0): SituacionCuota {
  if (c.pagado) return 'cobrada'
  if (c.periodo !== PERIODO_TEMPORADA && hoy > shiftDateKey(`${c.periodo}-01`, diasGracia)) return 'vencida'
  return abonado > 0 ? 'abonada' : 'por_cobrar'
}

/** Estados que apartan un cupo. Una solicitud sin aprobar no aparta nada. */
export const ocupaCupo = (p: Pick<PatrocinioReglas, 'estado' | 'vigente_hasta'>, hoy: string): boolean => {
  const estado = estadoEfectivo(p, hoy)
  return estado === 'pendiente_pago' || estado === 'activo'
}

export type Accion = 'aprobar' | 'rechazar' | 'retirar'

/** Pasar a 'activo' no está aquí a propósito: solo lo hace el registro de un pago. */
const TRANSICIONES: Record<Accion, { desde: readonly Estado[]; a: Estado }> = {
  aprobar:  { desde: ['solicitud'], a: 'pendiente_pago' },
  rechazar: { desde: ['solicitud', 'pendiente_pago'], a: 'rechazado' },
  retirar:  { desde: ['activo'], a: 'retirado' },
}

export const siguienteEstado = (estado: Estado, accion: Accion): Estado | null =>
  TRANSICIONES[accion].desde.includes(estado) ? TRANSICIONES[accion].a : null

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** Fecha escrita a mano en la config del kit: '08/09/2027', '08·09·2027', '8 de septiembre de 2027'. null si no trae año. */
export function parseFechaEvento(texto: string): string | null {
  const t = texto.toLowerCase()
  let d = 0, m = 0, y = 0
  const num = /\b(\d{1,2})\s*[/·.-]\s*(\d{1,2})\s*[/·.-]\s*(20\d{2})\b/.exec(t)
  const largo = /\b(\d{1,2})\s+(?:de\s+)?([a-z]+)\s+(?:de\s+|del\s+)?(20\d{2})\b/.exec(t)
  if (num) [d, m, y] = [Number(num[1]), Number(num[2]), Number(num[3])]
  else if (largo) [d, m, y] = [Number(largo[1]), MESES.indexOf(largo[2]) + 1, Number(largo[3])]
  else return null
  const key = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const fecha = keyFecha(key)
  return !Number.isNaN(fecha.getTime()) && fechaKey(fecha) === key ? key : null
}

// ponytail: prefijo de este evento y número = id; si hay un segundo evento, prefijo por Evento.
export const numeroSolicitud = (id: number): string => `P200K-${String(id).padStart(4, '0')}`
