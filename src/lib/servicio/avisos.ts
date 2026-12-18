import { prisma } from '@/lib/prisma'
import { REALIZED_SALE_STATUSES } from '@/lib/sales-returns'
import { esOpinionBaja } from '@/lib/opinion'
import { ASISTENTE_DEFECTO, deQuien, v } from './asistente'
import type { Asistente } from './asistente'
import { textoEnTrato } from './momentos'
import { cobradoDeSugerencias } from './generado'

/**
 * El asistente para el dueño (F5): hasta 3 avisos accionables del día, sacados SOLO de datos reales del negocio. Sin datos que lo
 * justifiquen, el aviso no existe (nunca un relleno). Cada aviso lleva a la pantalla donde se resuelve. Solo lectura; quien
 * llama pasa el business_id de la sesión y ya verificó que es el dueño. Los textos van en el trato del asistente elegido
 * (tú o usted).
 *
 * Reglas (umbrales fijos y explicados en el texto del aviso):
 *  - opiniones: opiniones privadas de 1 o 2 estrellas de los últimos 7 días (esOpinionBaja).
 *  - cuentas:   cuentas (borradores con productos) abiertas hace más de 3 horas.
 *  - stock:     de los 10 productos más vendidos en 30 días, los que quedan en su umbral de alerta o por debajo
 *               (stock_alert_threshold, el mismo de la alerta del cobro; neto = entradas − merma, como el POS). Sin servicios
 *               ni combos (no llevan existencia propia).
 *  - ritual:    un ritual del dueño que los CLIENTES no notan: 5 o más respuestas en /opina en 7 días y "sí" en menos de la mitad
 *               (servicio_checks.cliente_confirma). El «Hecho» del mesero no cuenta: es su lista personal, no se puede verificar.
 *  - sugerida:  10 o más sugerencias con producto en 7 días y menos del 10 % COBRADAS (el producto está en la venta pagada;
 *               servicio_sugerencias + lib/servicio/generado.ts). El toque "agregar" solo no cuenta.
 */

export type TipoAviso = 'opiniones' | 'cuentas' | 'stock' | 'ritual' | 'sugerida'

export interface AvisoDueno {
  /** Estable mientras el motivo no cambie (el descarte del día se guarda por id). */
  id:     string
  tipo:   TipoAviso
  titulo: string
  detalle: string
  href:   string
  accion: string
}

export const AVISOS_MAX = 3
const DIA_MS = 86_400_000
export const UMBRALES = {
  opinionesDias: 7,
  cuentaHoras: 3,
  stockTop: 10,
  stockDias: 30,
  ritualDias: 7, ritualMinRespuestas: 5, ritualTasaMax: 0.5,
  sugeridaDias: 7, sugeridaMinMostradas: 10, sugeridaTasaMax: 0.1,
} as const

/** Orden de importancia: lo que afecta a un cliente ahora va primero. */
const PRIORIDAD: Record<TipoAviso, number> = { opiniones: 5, cuentas: 4, stock: 3, ritual: 2, sugerida: 1 }

const cantidad = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2))
const lista = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`)

async function avisoOpiniones(businessId: number, ahora: number, a: Asistente): Promise<AvisoDueno | null> {
  const bajas = await prisma.customerFeedback.findMany({
    where:   { business_id: businessId, rating: { lte: 2 }, created_at: { gte: new Date(ahora - UMBRALES.opinionesDias * DIA_MS) } },
    orderBy: { id: 'desc' },
    select:  { id: true, rating: true },
  })
  const n = bajas.filter(b => esOpinionBaja(b.rating)).length
  if (n === 0) return null
  return {
    id: `opiniones:${bajas[0].id}`, tipo: 'opiniones',
    titulo: n === 1 ? '1 opinión baja esta semana' : `${n} opiniones bajas esta semana`,
    detalle: `Clientes que calificaron con 1 o 2 estrellas en los últimos 7 días. ${v(a, 'Léelas y contáctalos', 'Léalas y contáctelos')} si dejaron su número.`,
    href: '/reportes/opiniones', accion: 'Ver opiniones',
  }
}

async function avisoCuentas(businessId: number, ahora: number, a: Asistente): Promise<AvisoDueno | null> {
  const viejas = await prisma.sale.findMany({
    where:   { business_id: businessId, status: 'draft', created_at: { lt: new Date(ahora - UMBRALES.cuentaHoras * 3_600_000) }, items: { some: {} } },
    orderBy: { created_at: 'asc' },
    select:  { id: true, draft_label: true, created_at: true },
    take:    50,
  })
  if (viejas.length === 0) return null
  const horas = Math.floor((ahora - viejas[0].created_at.getTime()) / 3_600_000)
  const nombre = viejas[0].draft_label ? `«${viejas[0].draft_label}»` : 'La más vieja'
  return {
    id: 'cuentas', tipo: 'cuentas',
    titulo: viejas.length === 1 ? '1 cuenta abierta hace más de 3 horas' : `${viejas.length} cuentas abiertas hace más de 3 horas`,
    detalle: `${nombre} lleva ${horas} h abierta con productos. ${v(a, 'Cóbrala o ciérrala', 'Cóbrela o ciérrela')} para que no se quede colgada.`,
    href: '/pos', accion: 'Ir al POS',
  }
}

async function avisoStock(businessId: number, ahora: number, a: Asistente): Promise<AvisoDueno | null> {
  const top = await prisma.saleItem.groupBy({
    by:      ['product_id'],
    where:   { sale: { business_id: businessId, status: { in: [...REALIZED_SALE_STATUSES] }, created_at: { gte: new Date(ahora - UMBRALES.stockDias * DIA_MS) } } },
    _sum:    { quantity: true },
    orderBy: { _sum: { quantity: 'desc' } },
    take:    UMBRALES.stockTop,
  })
  if (top.length === 0) return null
  const ids = top.map(t => t.product_id)
  const [productos, stock] = await Promise.all([
    prisma.product.findMany({
      where:  { business_id: businessId, id: { in: ids }, active: true, sale_mode: { not: 'service' }, stock_alert_threshold: { gt: 0 }, components: { none: {} } },
      select: { id: true, name: true, stock_alert_threshold: true },
    }),
    prisma.inventoryEntry.groupBy({ by: ['product_id'], where: { business_id: businessId, product_id: { in: ids } }, _sum: { quantity: true, waste: true } }),
  ])
  const neto = new Map(stock.map(s => [s.product_id, Number(s._sum.quantity ?? 0) - Number(s._sum.waste ?? 0)]))
  const vendido = new Map(top.map(t => [t.product_id, Number(t._sum.quantity ?? 0)]))
  const bajos = productos
    .map(p => ({ ...p, neto: neto.get(p.id) ?? 0 }))
    .filter(p => p.neto <= p.stock_alert_threshold)
    .sort((a, b) => (vendido.get(b.id) ?? 0) - (vendido.get(a.id) ?? 0) || a.id - b.id)
  if (bajos.length === 0) return null
  const nombres = bajos.slice(0, 3).map(p => `${p.name} (quedan ${cantidad(Math.max(0, p.neto))})`)
  return {
    id: `stock:${bajos.map(b => b.id).join('-').slice(0, 80)}`, tipo: 'stock',
    titulo: bajos.length === 1 ? `Lo que más ${v(a, 'vendes', 'vende')} se está acabando` : `${bajos.length} de lo que más ${v(a, 'vendes', 'vende')} se están acabando`,
    detalle: `${lista(nombres)}${bajos.length > 3 ? ' y más' : ''}. Están entre ${v(a, 'tus', 'sus')} 10 más vendidos del mes y en su umbral de alerta.`,
    href: '/inventario', accion: 'Ver inventario',
  }
}

async function avisoRitual(businessId: number, ahora: number, a: Asistente): Promise<AvisoDueno | null> {
  const respuestas = await prisma.servicioCheck.groupBy({
    by:    ['ritual_id', 'cliente_confirma'],
    where: { business_id: businessId, ritual_id: { not: null }, cliente_confirma: { not: null }, created_at: { gte: new Date(ahora - UMBRALES.ritualDias * DIA_MS) } },
    _count: { _all: true },
  })
  const porRitual = new Map<number, { si: number; total: number }>()
  for (const m of respuestas) {
    if (m.ritual_id === null) continue
    const x = porRitual.get(m.ritual_id) ?? { si: 0, total: 0 }
    x.total += m._count._all
    if (m.cliente_confirma === true) x.si += m._count._all
    porRitual.set(m.ritual_id, x)
  }
  const flojos = Array.from(porRitual.entries())
    .filter(([, x]) => x.total >= UMBRALES.ritualMinRespuestas && x.si / x.total < UMBRALES.ritualTasaMax)
    .sort((a, b) => a[1].si / a[1].total - b[1].si / b[1].total || b[1].total - a[1].total)
  if (flojos.length === 0) return null
  const [ritualId, x] = flojos[0]
  const ritual = await prisma.servicioRitual.findFirst({ where: { id: ritualId, business_id: businessId }, select: { texto: true, momento: true } })
  if (!ritual) return null
  return {
    id: `ritual:${ritualId}`, tipo: 'ritual',
    titulo: 'Un ritual que los clientes no notan',
    detalle: `Sobre «${textoEnTrato(ritual.texto, a.trato, ritual.momento)}», los clientes dijeron que sí en ${x.si} de ${x.total} respuestas esta semana. ${v(a, 'Recuérdalo', 'Recuérdelo')} en el turno o ${v(a, 'revisa', 'revise')} si sigue teniendo sentido.`,
    href: '/reportes/equipo', accion: 'Ver desempeño',
  }
}

async function avisoSugerida(businessId: number, ahora: number, a: Asistente): Promise<AvisoDueno | null> {
  const filas = await prisma.servicioSugerencia.findMany({
    where:  { business_id: businessId, created_at: { gte: new Date(ahora - UMBRALES.sugeridaDias * DIA_MS) } },
    select: { cuenta_id: true, producto_id: true, resultado: true },
    take:   20_000,
  })
  const mostradas = filas.length
  if (mostradas < UMBRALES.sugeridaMinMostradas) return null
  const agregadas = filas.filter(f => f.resultado === 'agregada')
  const cobrado = await cobradoDeSugerencias(businessId, agregadas.map(f => f.cuenta_id))
  const cobradas = agregadas.filter(f => cobrado.has(`${f.cuenta_id}:${f.producto_id}`)).length
  if (cobradas / mostradas >= UMBRALES.sugeridaTasaMax) return null
  return {
    id: 'sugerida', tipo: 'sugerida',
    titulo: 'La venta sugerida casi no se cobra',
    detalle: `De ${mostradas} sugerencias ${deQuien(a)} esta semana, ${cobradas} terminaron en la venta cobrada. ${v(a, 'Mira', 'Mire')} qué pares sugiere y ${v(a, 'sube', 'suba')} el mínimo de confianza si no convencen.`,
    href: '/reportes/venta-sugerida', accion: 'Ver venta sugerida',
  }
}

/** Los avisos del día (máx. 3), de más a menos importante. Las consultas van en paralelo, sin N+1. */
export async function avisosDelDueno(businessId: number, ahora: number = Date.now(), a: Asistente = ASISTENTE_DEFECTO): Promise<AvisoDueno[]> {
  const todos = await Promise.all([
    avisoOpiniones(businessId, ahora, a), avisoCuentas(businessId, ahora, a), avisoStock(businessId, ahora, a),
    avisoRitual(businessId, ahora, a), avisoSugerida(businessId, ahora, a),
  ])
  return todos
    .filter((a): a is AvisoDueno => a !== null)
    .sort((a, b) => PRIORIDAD[b.tipo] - PRIORIDAD[a.tipo])
    .slice(0, AVISOS_MAX)
}
