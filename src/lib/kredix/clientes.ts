import { prisma } from '@/lib/prisma'
import { normalizeCedula } from '@/lib/cedula'
import { kredixFetch } from './http'
import type { KredixCliente, KredixClienteLocal, KredixReglaPlazo, KredixReglas } from '@/types/kredix'
import { KREDIX_FRECUENCIAS, KREDIX_METODOS, KREDIX_MODALIDADES } from '@/types/kredix'
import { cuotasMax } from './plan'

/**
 * Identidad del cliente de crédito: Kredix es el maestro (contrato, decisión 3). ActivoPOS guarda el vínculo kredix_cliente_id y
 * refresca su copia local (nombre, cédula, teléfono) con lo que Kredix responde. La cédula decide; teléfono/correo solo sugieren.
 */

function obj(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {}
}
const str = (v: unknown): string | null => typeof v === 'string' && v.trim() !== '' ? v.trim() : null
const n = (v: unknown, d = 0): number => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d

export function parseKredixCliente(v: unknown): KredixCliente | null {
  const o = obj(v)
  const id = n(o.id, NaN)
  if (!Number.isInteger(id) || id <= 0) return null
  return {
    id,
    nombre: str(o.nombre) ?? `Cliente ${id}`,
    cedula: str(o.cedula), telefono: str(o.telefono),
    saldo_usd: n(o.saldo_usd), en_mora: o.en_mora === true,
    dias_sin_pagar: o.dias_sin_pagar === null || o.dias_sin_pagar === undefined ? null : n(o.dias_sin_pagar),
    creditos_activos: n(o.creditos_activos), ficha_completa: o.ficha_completa !== false,
    ...(o.fusionado_desde !== undefined && o.fusionado_desde !== null ? { fusionado_desde: n(o.fusionado_desde) } : {}),
    ...(o.ya_existia === true ? { ya_existia: true } : {}),
  }
}

/** Lista de clientes de una respuesta de búsqueda (array directo o { clientes: [...] } / { data: [...] }). */
export function parseListaClientes(v: unknown): KredixCliente[] {
  const lista = Array.isArray(v) ? v : Array.isArray(obj(v).clientes) ? obj(v).clientes as unknown[] : Array.isArray(obj(v).data) ? obj(v).data as unknown[] : []
  return lista.map(parseKredixCliente).filter((c): c is KredixCliente => c !== null).slice(0, 20)
}

export const mismaCedula = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const x = normalizeCedula(a), y = normalizeCedula(b)
  return x !== null && x === y
}

const LOCAL_SELECT = { id: true, name: true, cedula: true, phone: true, kredix_cliente_id: true } as const

/**
 * Vincula un cliente de Kredix con uno local y refresca la copia local. Con `clientId` vincula ESE cliente; si no, busca el ya vinculado,
 * luego uno con la MISMA cédula, y si no hay, crea el cliente local. Nunca enlaza por teléfono solo.
 */
export async function vincularClienteLocal(businessId: number, kc: KredixCliente, clientId?: number | null): Promise<KredixClienteLocal | null> {
  const datos = {
    name: kc.nombre.slice(0, 120),
    ...(kc.cedula ? { cedula: (normalizeCedula(kc.cedula) ?? kc.cedula).slice(0, 15) } : {}),
    ...(kc.telefono ? { phone: kc.telefono.slice(0, 20) } : {}),
    kredix_cliente_id: kc.id,
  }
  let destino: { id: number } | null = null
  if (clientId) {
    destino = await prisma.client.findFirst({ where: { id: clientId, business_id: businessId }, select: { id: true } })
    if (!destino) return null
  }
  // Fusión en Kredix: los clientes locales vinculados al id viejo pasan al sobreviviente.
  if (kc.fusionado_desde) {
    await prisma.client.updateMany({ where: { business_id: businessId, kredix_cliente_id: kc.fusionado_desde }, data: { kredix_cliente_id: kc.id } })
  }
  destino ??= await prisma.client.findFirst({ where: { business_id: businessId, kredix_cliente_id: kc.id }, select: { id: true }, orderBy: { id: 'asc' } })
  if (!destino && kc.cedula) {
    const cand = await prisma.client.findMany({ where: { business_id: businessId, cedula: { not: null }, kredix_cliente_id: null }, select: { id: true, cedula: true }, take: 2000 })
    destino = cand.find(c => mismaCedula(c.cedula, kc.cedula)) ?? null
  }
  if (destino) {
    return prisma.client.update({ where: { id: destino.id }, data: datos, select: LOCAL_SELECT })
  }
  return prisma.client.create({ data: { business_id: businessId, origin: 'pos', ...datos }, select: LOCAL_SELECT })
}

/** Busca en Kredix. null = Kredix no respondió (la UI lo dice y permite seguir con el cliente local). */
export async function buscarEnKredix(businessId: number, q: string): Promise<KredixCliente[] | null> {
  const r = await kredixFetch(businessId, 'GET', `/clientes/buscar?q=${encodeURIComponent(q)}`)
  return r.ok ? parseListaClientes(r.data) : null
}

/** GET /clientes/{id}. Si Kredix lo fusionó, devuelve el sobreviviente con fusionado_desde. */
export async function obtenerDeKredix(businessId: number, id: number): Promise<{ cliente: KredixCliente } | { error: string; status: number }> {
  const r = await kredixFetch(businessId, 'GET', `/clientes/${id}`)
  if (!r.ok) return { error: r.mensaje, status: r.red ? 503 : r.status }
  const c = parseKredixCliente(r.data)
  return c ? { cliente: c } : { error: 'Respuesta de Kredix inválida.', status: 502 }
}

/* ── Reglas de crédito: caché 10 min por negocio (contrato) ── */

const CACHE_MS = 10 * 60_000
const cacheReglas = new Map<number, { at: number; reglas: KredixReglas }>()

/**
 * GET /reglas-credito real de Kredix: { frecuencias, modalidades, metodos_inicial, plazos_por_monto: [{ monto_min, monto_max,
 * plazo_min_meses, plazo_max_meses, requiere_abono }], plan: { cuotas_max } }. Sin respuesta: frecuencias/modalidades/métodos del contrato y sin tramos.
 */
export function parseReglas(v: unknown): KredixReglas {
  const o = obj(v)
  const de = <T extends string>(lista: unknown, validos: readonly T[]): T[] => {
    const r = Array.isArray(lista) ? lista.filter((x): x is T => typeof x === 'string' && (validos as readonly string[]).includes(x)) : []
    return r.length ? r : [...validos]
  }
  const plazos_por_monto = (Array.isArray(o.plazos_por_monto) ? o.plazos_por_monto : []).map(p => {
    const x = obj(p)
    const min = Math.max(1, Math.round(n(x.plazo_min_meses, 1)))
    return {
      monto_min: n(x.monto_min), monto_max: n(x.monto_max, Number.MAX_SAFE_INTEGER),
      plazo_min_meses: min, plazo_max_meses: Math.max(min, Math.round(n(x.plazo_max_meses, min))),
      requiere_abono: x.requiere_abono === true,
    }
  })
  return {
    frecuencias: de(o.frecuencias, KREDIX_FRECUENCIAS),
    modalidades: de(o.modalidades, KREDIX_MODALIDADES),
    metodos_inicial: de(o.metodos_inicial, KREDIX_METODOS),
    plazos_por_monto,
    // Adenda v1.2: tope de cuotas del plan. Un Kredix anterior a la adenda no lo manda → 36 (el de su formulario web).
    plan: { cuotas_max: cuotasMax(obj(o.plan).cuotas_max) },
  }
}

/** Tramo de Kredix para el monto financiado (monto_min ≤ monto ≤ monto_max). null = sin regla (plazo libre 1-24). */
export function tramoPara(reglas: KredixReglas, montoUsd: number): KredixReglaPlazo | null {
  return reglas.plazos_por_monto.find(p => montoUsd >= p.monto_min - 0.005 && montoUsd <= p.monto_max + 0.005) ?? null
}

export async function reglasCredito(businessId: number, forzar = false): Promise<{ reglas: KredixReglas; conectado: boolean; mensaje?: string }> {
  const hit = cacheReglas.get(businessId)
  if (!forzar && hit && Date.now() - hit.at < CACHE_MS) return { reglas: hit.reglas, conectado: true }
  const r = await kredixFetch(businessId, 'GET', '/reglas-credito')
  if (!r.ok) return { reglas: hit?.reglas ?? parseReglas(null), conectado: false, mensaje: r.mensaje }
  const reglas = parseReglas(r.data)
  cacheReglas.set(businessId, { at: Date.now(), reglas })
  return { reglas, conectado: true }
}
