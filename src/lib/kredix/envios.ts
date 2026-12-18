import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { urlKredix } from './outbox'
import { cuotasDeRespuesta, planDelPayload } from './plan'
import { KREDIX_ESTADOS, type KredixEnvioFila, type KredixEstadoEnvio } from '@/types/kredix'

const SELECT = {
  id: true, sale_id: true, tipo: true, referencia_externa: true, estado: true, intentos: true, proximo_intento: true,
  ultimo_error: true, respuesta: true, payload: true, created_at: true,
  sale: { select: { ticket_number: true, total_usd: true, client_name: true, client: { select: { name: true } } } },
} satisfies Prisma.KredixEnvioSelect

type Row = Prisma.KredixEnvioGetPayload<{ select: typeof SELECT }>

function subtipo(r: Row): string {
  const p = typeof r.payload === 'object' && r.payload !== null && !Array.isArray(r.payload) ? r.payload as Record<string, unknown> : {}
  return typeof p.tipo === 'string' ? p.tipo : r.tipo
}

/** Plan de cuotas de la venta (adenda v1.2): lo pedido en el payload y, si Kredix ya respondió, sus cuotas. */
function planFila(r: Row): KredixEnvioFila['plan'] {
  if (r.tipo !== 'venta') return null
  const p = planDelPayload(r.payload)
  return p ? { ...p, cuotas: cuotasDeRespuesta(r.respuesta) } : null
}

function fila(r: Row): KredixEnvioFila {
  return {
    id: r.id, sale_id: r.sale_id, ticket_number: r.sale.ticket_number, tipo: r.tipo === 'evento' ? 'evento' : 'venta', subtipo: subtipo(r),
    referencia_externa: r.referencia_externa,
    // 'enviando' es un candado de segundos: para la persona sigue pendiente.
    estado: ((KREDIX_ESTADOS as readonly string[]).includes(r.estado) ? r.estado : 'pendiente') as KredixEstadoEnvio,
    intentos: r.intentos, proximo_intento: r.proximo_intento?.toISOString() ?? null, ultimo_error: r.ultimo_error,
    cliente: r.sale.client?.name ?? r.sale.client_name ?? null, total_usd: Number(r.sale.total_usd),
    url: urlKredix(r.respuesta), created_at: r.created_at.toISOString(),
    plan: planFila(r),
  }
}

/** Bandeja de envíos (búsqueda híbrida: ticket, cliente o referencia; varias palabras = AND). */
export async function listarEnvios(businessId: number, opts: { estado?: string | null; q?: string | null; limite?: number }): Promise<KredixEnvioFila[]> {
  const tokens = (opts.q ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 60).split(/\s+/).filter(Boolean).slice(0, 5)
  const estado = opts.estado && (KREDIX_ESTADOS as readonly string[]).includes(opts.estado) ? opts.estado : null
  const rows = await prisma.kredixEnvio.findMany({
    where: {
      business_id: businessId,
      ...(estado ? { estado: estado === 'pendiente' ? { in: ['pendiente', 'enviando'] } : estado } : {}),
      AND: tokens.map(t => ({
        OR: [
          { referencia_externa: { contains: t } },
          { sale: { ticket_number: { contains: t } } },
          { sale: { client_name: { contains: t } } },
          { sale: { client: { name: { contains: t } } } },
        ],
      })),
    },
    orderBy: { id: 'desc' }, take: Math.min(opts.limite ?? 100, 200), select: SELECT,
  })
  return rows.map(fila)
}

export async function enviosDeVenta(businessId: number, saleId: number): Promise<KredixEnvioFila[]> {
  const rows = await prisma.kredixEnvio.findMany({ where: { business_id: businessId, sale_id: saleId }, orderBy: { id: 'asc' }, select: SELECT })
  return rows.map(fila)
}

export async function contarProblemas(businessId: number): Promise<{ error: number; rechazado: number }> {
  const g = await prisma.kredixEnvio.groupBy({ by: ['estado'], where: { business_id: businessId, estado: { in: ['error', 'rechazado'] } }, _count: { _all: true } })
  return { error: g.find(x => x.estado === 'error')?._count._all ?? 0, rechazado: g.find(x => x.estado === 'rechazado')?._count._all ?? 0 }
}
