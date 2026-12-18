import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { kredixFetch } from './http'
import type { KredixEstadoEnvio, KredixResultadoCobro } from '@/types/kredix'

/**
 * Outbox del puente Kredix: envía las filas de kredix_envios y decide su estado.
 *   pendiente → enviado | error (reintenta: 1, 5, 15, 60 min y luego cada 6 h) | rechazado (4xx de validación: necesita a una persona).
 * Idempotente de punta a punta: la venta viaja con su referencia_externa y el evento con su evento_id; reenviar no duplica en Kredix.
 * 'enviando' es un candado corto entre el envío inmediato del cobro y el cron; si queda colgado > 5 min se vuelve a tomar.
 */

const ESPERAS_MIN = [1, 5, 15, 60]
const ESPERA_LARGA_MIN = 360
const CANDADO_MIN = 5

export function proximaEspera(intentos: number): Date {
  const min = ESPERAS_MIN[intentos - 1] ?? ESPERA_LARGA_MIN
  return new Date(Date.now() + min * 60_000)
}

function obj(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {}
}
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null

/** 4xx de validación → rechazado. 401/403/408/429 (firma, permiso, límite) y 5xx/red → error con reintento. */
function esRechazo(status: number): boolean {
  return status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status)
}

type Resultado = { estado: KredixEstadoEnvio; mensaje: string; respuesta?: unknown; compraId?: number | null; seriales_pendientes?: number }

/** Toma la fila (candado) para que el cobro y el cron no la manden a la vez. */
async function tomar(id: number, forzar: boolean): Promise<boolean> {
  const ahora = new Date()
  const r = await prisma.kredixEnvio.updateMany({
    where: {
      id,
      OR: [
        { estado: { in: forzar ? ['pendiente', 'error', 'rechazado'] : ['pendiente', 'error'] }, ...(forzar ? {} : { OR: [{ proximo_intento: null }, { proximo_intento: { lte: ahora } }] }) },
        { estado: 'enviando', updated_at: { lt: new Date(ahora.getTime() - CANDADO_MIN * 60_000) } },
      ],
    },
    data: { estado: 'enviando' },
  })
  return r.count === 1
}

/** Resuelve el cliente de Kredix del cliente local: el vínculo, o lo crea/encuentra por cédula/teléfono (la cédula decide). */
async function resolverCliente(businessId: number, clientId: number | null): Promise<{ id: number } | Resultado> {
  if (clientId === null) return { estado: 'rechazado', mensaje: 'La venta no tiene cliente: vincula uno y reintenta.' }
  const c = await prisma.client.findFirst({ where: { id: clientId, business_id: businessId }, select: { id: true, name: true, cedula: true, phone: true, kredix_cliente_id: true } })
  if (!c) return { estado: 'rechazado', mensaje: 'El cliente de la venta ya no existe.' }
  if (c.kredix_cliente_id !== null) return { id: c.kredix_cliente_id }
  const r = await kredixFetch(businessId, 'POST', '/clientes', { nombre: c.name, ...(c.cedula ? { cedula: c.cedula } : {}), ...(c.phone ? { telefono: c.phone } : {}) })
  if (r.ok) {
    const id = num(obj(r.data).id)
    if (id === null) return { estado: 'error', mensaje: 'Kredix no devolvió el id del cliente.' }
    await prisma.client.updateMany({ where: { id: c.id, business_id: businessId }, data: { kredix_cliente_id: id } })
    return { id }
  }
  if (r.status === 409) return { estado: 'rechazado', mensaje: 'Kredix tiene clientes parecidos: vincula el cliente correcto en el cobro o en Clientes y reintenta.', respuesta: r.data }
  return r.red || !esRechazo(r.status) ? { estado: 'error', mensaje: r.mensaje } : { estado: 'rechazado', mensaje: r.mensaje, respuesta: r.data }
}

async function enviarVenta(e: { business_id: number; client_id: number | null; payload: Prisma.JsonValue }): Promise<Resultado> {
  const cli = await resolverCliente(e.business_id, e.client_id)
  if ('estado' in cli) return cli
  const r = await kredixFetch(e.business_id, 'POST', '/ventas', { ...obj(e.payload), cliente_id: cli.id })
  if (r.ok) {
    const d = obj(r.data)
    const pendientes = num(d.seriales_pendientes) ?? 0
    return {
      estado: 'enviado', respuesta: r.data, compraId: num(d.compra_id), seriales_pendientes: pendientes,
      mensaje: pendientes > 0 ? `Registrado en Kredix (${pendientes} serial${pendientes === 1 ? '' : 'es'} pendiente${pendientes === 1 ? '' : 's'}).` : 'Registrado en Kredix.',
    }
  }
  if (r.red || !esRechazo(r.status)) return { estado: 'error', mensaje: r.mensaje }
  return { estado: 'rechazado', mensaje: r.mensaje, respuesta: r.data }
}

async function enviarEvento(e: { business_id: number; venta_referencia: string | null; payload: Prisma.JsonValue }): Promise<Resultado> {
  if (!e.venta_referencia) return { estado: 'rechazado', mensaje: 'Evento sin venta asociada.' }
  const venta = await prisma.kredixEnvio.findUnique({ where: { referencia_externa: e.venta_referencia }, select: { id: true, estado: true } })
  if (!venta) return { estado: 'rechazado', mensaje: 'Evento sin venta asociada.' }
  // El evento necesita la compra en Kredix: si la venta aún no llegó, se intenta primero y, si no pasa, se espera.
  if (venta.estado !== 'enviado') {
    const v = await enviarEnvio(venta.id)
    if (v.estado !== 'enviado') return { estado: 'error', mensaje: 'Esperando que la venta llegue a Kredix.' }
  }
  const r = await kredixFetch(e.business_id, 'POST', `/ventas/${encodeURIComponent(e.venta_referencia)}/eventos`, e.payload)
  if (r.ok) return { estado: 'enviado', mensaje: 'Kredix lo recibió como pendiente de aplicar.', respuesta: r.data }
  if (r.red || !esRechazo(r.status)) return { estado: 'error', mensaje: r.mensaje }
  return { estado: 'rechazado', mensaje: r.mensaje, respuesta: r.data }
}

/**
 * Intenta enviar UNA fila. Nunca lanza. `forzar` (botón «Reintentar» de un admin) ignora la espera y reabre un rechazado.
 * Si otra petición tiene la fila tomada, devuelve su estado actual sin enviar.
 */
export async function enviarEnvio(id: number, forzar = false): Promise<KredixResultadoCobro> {
  try {
    if (!await tomar(id, forzar)) {
      const actual = await prisma.kredixEnvio.findUnique({ where: { id }, select: { estado: true, ultimo_error: true } })
      const estado = (actual?.estado === 'enviando' ? 'pendiente' : actual?.estado ?? 'pendiente') as KredixEstadoEnvio
      return { estado, mensaje: actual?.ultimo_error ?? (estado === 'enviado' ? 'Registrado en Kredix.' : 'Se enviará a Kredix.'), seriales_pendientes: 0 }
    }
    const e = await prisma.kredixEnvio.findUniqueOrThrow({ where: { id }, select: { id: true, tipo: true, business_id: true, client_id: true, payload: true, venta_referencia: true, intentos: true } })
    const res = e.tipo === 'venta' ? await enviarVenta(e) : await enviarEvento(e)
    const intentos = e.intentos + 1
    await prisma.kredixEnvio.update({
      where: { id },
      data: {
        estado: res.estado, intentos,
        proximo_intento: res.estado === 'error' ? proximaEspera(intentos) : null,
        ultimo_error: res.estado === 'enviado' ? null : res.mensaje.slice(0, 500),
        ...(res.respuesta !== undefined ? { respuesta: res.respuesta as Prisma.InputJsonValue } : {}),
        ...(res.compraId != null ? { kredix_compra_id: res.compraId } : {}),
      },
    })
    return { estado: res.estado, mensaje: res.estado === 'error' ? `Se enviará a Kredix (${res.mensaje})` : res.mensaje, seriales_pendientes: res.seriales_pendientes ?? 0 }
  } catch (err) {
    console.error(`kredix envio ${id}:`, err)
    await prisma.kredixEnvio.updateMany({ where: { id, estado: 'enviando' }, data: { estado: 'error', proximo_intento: proximaEspera(1), ultimo_error: 'Error interno al enviar.' } }).catch(() => {})
    return { estado: 'error', mensaje: 'Se enviará a Kredix.', seriales_pendientes: 0 }
  }
}

/** Cron (scripts/kredix-reintentos.sh): todo lo vencido de los negocios con el puente encendido. Secuencial y acotado. */
export async function procesarPendientes(limite = 50): Promise<{ procesados: number; enviados: number; errores: number; rechazados: number }> {
  const ahora = new Date()
  const filas = await prisma.kredixEnvio.findMany({
    where: {
      sale: { business: { kredix_enabled: true } },
      OR: [
        { estado: { in: ['pendiente', 'error'] }, OR: [{ proximo_intento: null }, { proximo_intento: { lte: ahora } }] },
        { estado: 'enviando', updated_at: { lt: new Date(ahora.getTime() - CANDADO_MIN * 60_000) } },
      ],
    },
    // Las ventas antes que sus eventos (un evento necesita su compra en Kredix).
    orderBy: [{ tipo: 'desc' }, { id: 'asc' }],
    take: limite,
    select: { id: true },
  })
  const cuenta = { procesados: 0, enviados: 0, errores: 0, rechazados: 0 }
  for (const f of filas) {
    const r = await enviarEnvio(f.id)
    cuenta.procesados++
    if (r.estado === 'enviado') cuenta.enviados++
    else if (r.estado === 'rechazado') cuenta.rechazados++
    else cuenta.errores++
  }
  return cuenta
}

/** URL de la compra en Kredix (la devuelve Kredix al recibir la venta). */
export function urlKredix(respuesta: Prisma.JsonValue | null): string | null {
  const u = obj(respuesta).url
  return typeof u === 'string' && /^https?:\/\//.test(u) ? u : null
}
