import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { businessToday } from './business-day'

const BCV_API      = process.env.BCV_API_URL ?? 'https://ve.dolarapi.com/v1/dolares/oficial'
const BRECHA_API   = 'https://brecha-cambiaria.com/api/prices' // fuente secundaria de BCV
const PARALLEL_API = 'https://ve.dolarapi.com/v1/dolares/paralelo'
const USDT_API     = 'https://ve.dolarapi.com/v1/dolares/cripto'
// Último recurso solo cuando la DB está vacía — mantener actualizado manualmente.
const FALLBACK_RATE = parseFloat(process.env.BCV_FALLBACK_RATE ?? '617.00')
const CACHE_TTL = 60 * 60 * 1000 // 1 hora en ms

// Sanidad de tasa (patrón SYNTImeat): rechaza valores absurdos y saltos > 60%
// respecto a la última conocida. Evita que un glitch de la API corrompa la DB.
const RATE_MIN = 10
const RATE_MAX = 10_000
const MAX_VARIATION = 0.60

function isPlausibleRate(rate: number, previous: number | null): boolean {
  if (!rate || isNaN(rate) || rate <= RATE_MIN || rate >= RATE_MAX) return false
  if (previous && previous > 0 && Math.abs(rate - previous) / previous > MAX_VARIATION) return false
  return true
}

// Fetch de tasa BCV con fallback dual: ve.dolarapi.com → brecha-cambiaria.com.
// Valida rango y variación en cada fuente. Lanza si ninguna da una tasa plausible.
async function fetchBcvRate(previous: number | null): Promise<number> {
  // FUENTE 1 — ve.dolarapi.com (campo "promedio")
  try {
    const res = await fetch(BCV_API, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (res.ok) {
      const data = await res.json() as Record<string, unknown>
      const raw  = data.promedio ?? data.price ?? data.dolar
      const rate = typeof raw === 'number' ? raw : parseFloat(String(raw ?? ''))
      if (isPlausibleRate(rate, previous)) return rate
    }
  } catch (err) {
    console.error('BCV fuente 1 (dolarapi) falló:', err)
  }

  // FUENTE 2 — brecha-cambiaria.com (campo "bcv_usd")
  const res = await fetch(BRECHA_API, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`brecha API error: ${res.status}`)
  const data = await res.json() as Record<string, unknown>
  const raw  = data.bcv_usd ?? data.promedio ?? data.price
  const rate = typeof raw === 'number' ? raw : parseFloat(String(raw ?? ''))
  if (!isPlausibleRate(rate, previous)) throw new Error('brecha: tasa inválida')
  return rate
}

// Cache en DB (cluster-safe para PM2 multi-worker).
// El campo fetched_at ya existe en dollar_rates y sirve como cached_at.
export async function getBcvRate(businessId?: number): Promise<number> {
  // 1. Buscar tasa fresca en DB (< 1h de antigüedad)
  let cached: { rate: Prisma.Decimal } | null = null
  try {
    cached = await prisma.dollarRate.findFirst({
      where: {
        source: 'bcv',
        is_active: true,
        fetched_at: { gte: new Date(Date.now() - CACHE_TTL) },
      },
      orderBy: { fetched_at: 'desc' },
      select: { rate: true },
    })
  } catch (err) {
    console.error('BCV cache lookup failed:', err)
  }
  if (cached) return parseFloat(cached.rate.toString())

  // 2. Cache expirado — fetch de API con fallback dual (dolarapi → brecha).
  // cache: 'no-store' es obligatorio: Next.js data cache almacena respuestas fetch
  // independientemente del TTL de DB, causando que el "refresh" devuelva datos stale.
  let prevRow: { rate: Prisma.Decimal } | null = null
  try {
    prevRow = await prisma.dollarRate.findFirst({
      where: { source: 'bcv' },
      orderBy: { fetched_at: 'desc' },
      select: { rate: true },
    })
  } catch (err) {
    console.error('BCV previous-rate lookup failed:', err)
  }
  const previous = prevRow ? parseFloat(prevRow.rate.toString()) : null

  try {
    const rate = await fetchBcvRate(previous)

    // Transacción atómica: evita filas duplicadas con is_active=true bajo PM2 cluster
    await prisma.$transaction([
      prisma.dollarRate.updateMany({
        where: { is_active: true, source: 'bcv' },
        data: { is_active: false },
      }),
      prisma.dollarRate.create({
        data: { rate, source: 'bcv', is_active: true, business_id: businessId ?? null },
      }),
    ])

    return rate

  } catch (err) {
    console.error('BCV fetch failed:', err)
    // Fallback: última tasa conocida en DB (sin límite de edad)
    if (previous !== null) return previous
    return FALLBACK_RATE
  }
}

// Fetch + cache de tasa paralelo o usdt (1h TTL en DB, igual que BCV).
// Retorna null si no se puede obtener (nunca bloquea flujo de venta).
export async function getOtherRate(source: 'paralelo' | 'usdt'): Promise<number | null> {
  const apiUrl = source === 'paralelo' ? PARALLEL_API : USDT_API

  const cached = await prisma.dollarRate.findFirst({
    where: {
      source,
      is_active:  true,
      fetched_at: { gte: new Date(Date.now() - CACHE_TTL) },
    },
    orderBy: { fetched_at: 'desc' },
    select:  { rate: true },
  })
  if (cached) return parseFloat(cached.rate.toString())

  try {
    const res = await fetch(apiUrl, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`${source} API error: ${res.status}`)
    const data = await res.json() as Record<string, unknown>
    const raw = data.promedio ?? data.price ?? data.dolar
    const rate = typeof raw === 'number' ? raw : parseFloat(String(raw ?? ''))
    if (!rate || isNaN(rate)) throw new Error(`${source}: tasa inválida`)

    await prisma.$transaction([
      prisma.dollarRate.updateMany({ where: { is_active: true, source }, data: { is_active: false } }),
      prisma.dollarRate.create({ data: { rate, source, is_active: true, business_id: null } }),
    ])
    return rate
  } catch (err) {
    console.error(`${source} fetch failed:`, err)
    const last = await prisma.dollarRate.findFirst({
      where:   { source },
      orderBy: { fetched_at: 'desc' },
      select:  { rate: true },
    })
    return last ? parseFloat(last.rate.toString()) : null
  }
}

// Lee tasa desde DB sin hacer fetch externo ni escribir registros.
// Uso: endpoints que no tienen session.businessId disponible.
// Puede devolver una tasa de cualquier antigüedad — nunca bloquea la operación.
export async function readCachedBcvRate(): Promise<number> {
  const last = await prisma.dollarRate.findFirst({
    where: { source: 'bcv' },
    orderBy: { fetched_at: 'desc' },
    select: { rate: true },
  })
  if (last) return parseFloat(last.rate.toString())
  return FALLBACK_RATE
}

// Alias con nombre simétrico a getBcvRate() — misma fuente/caché que getOtherRate('paralelo').
export function getParallelRate(): Promise<number | null> {
  return getOtherRate('paralelo')
}

// ── Tasa manual override (patrón SYNTImeat) ──────────────────────────────────
// SEGURIDAD: la tasa manual es POR NEGOCIO — se scopea con business_id. BCV/paralelo
// son globales (tasa nacional, igual para todos), pero un override manual es una
// decisión de UN tenant y NUNCA debe afectar a otros. Por eso storeManualRate y
// releaseManualRate exigen businessId. DB es la única fuente de verdad.

// Desactiva la manual anterior del negocio y crea una nueva activa. Atómico bajo PM2.
export async function storeManualRate(rate: number, businessId: number): Promise<void> {
  await prisma.$transaction([
    prisma.dollarRate.updateMany({
      where: { source: 'manual', is_active: true, business_id: businessId },
      data:  { is_active: false },
    }),
    prisma.dollarRate.create({
      data: { rate, source: 'manual', is_active: true, business_id: businessId },
    }),
  ])
}

// Desactiva la manual del negocio. getActiveRate cae automáticamente a BCV (global)
// al no encontrar manual activo para ese business_id.
export async function releaseManualRate(businessId: number): Promise<void> {
  await prisma.dollarRate.updateMany({
    where: { source: 'manual', is_active: true, business_id: businessId },
    data:  { is_active: false },
  })
}

// ── Vigencia de la tasa manual (regla de Carlos, 2026-12-15) ─────────────────
// La tasa manual vale SOLO el día (hora de Caracas) en que se fijó. Desde las 00:00 del día siguiente se ignora y vuelve
// la BCV, sin acción de nadie ni SQL: antes una manual quedaba activa semanas (OnBike cobraba con 919,82 y la BCV era
// 939,56). La fila no se borra ni se toca (queda como historia); simplemente deja de contar.
async function findManualVigente(businessId: number, now: Date = new Date()): Promise<{ rate: number; since: Date } | null> {
  const manual = await prisma.dollarRate.findFirst({
    where: { source: 'manual', is_active: true, business_id: businessId, fetched_at: { gte: businessToday(now).start } },
    orderBy: { fetched_at: 'desc' },
    select: { rate: true, fetched_at: true },
  })
  return manual ? { rate: parseFloat(manual.rate.toString()), since: manual.fetched_at } : null
}

// Tasa efectiva del sistema: manual del negocio VIGENTE HOY tiene prioridad; si no, BCV (global, fetch con fallback dual
// + fallback a DB). Nunca lanza. Sin businessId (contexto público) no hay manual posible → BCV.
export async function getActiveRate(businessId?: number): Promise<{ rate: number; source: string }> {
  if (businessId !== undefined) {
    const manual = await findManualVigente(businessId)
    if (manual) return { rate: manual.rate, source: 'manual' }
  }

  const rate = await getBcvRate(businessId)
  return { rate, source: 'bcv' }
}

/**
 * Tasa activa SIN salir a internet ni escribir (reportes, escritorio, configuración): manual vigente hoy del negocio o la
 * última BCV guardada. 0 = de verdad no hay ninguna tasa registrada (la UI muestra "sin tasa"; nunca un número inventado).
 */
export async function readActiveRate(businessId: number): Promise<number> {
  const manual = await findManualVigente(businessId)
  if (manual) return manual.rate
  const last = await prisma.dollarRate.findFirst({
    where: { source: 'bcv' },
    orderBy: { fetched_at: 'desc' },
    select: { rate: true },
  })
  return last ? parseFloat(last.rate.toString()) : 0
}

export interface RateStatus {
  rate:   number
  source: 'manual' | 'bcv'
  /** Manual vigente hoy (null = no hay). */
  manual: { rate: number; since: Date } | null
  /** Última BCV guardada y si es de hoy (hora de Caracas). null = no hay ninguna en la DB. */
  bcv:    { rate: number; fetched_at: Date; is_today: boolean } | null
}

/** Todo lo que la píldora de tasa necesita para avisar sin inventar: manual vigente, BCV y si la BCV es de hoy. */
export async function getRateStatus(businessId?: number): Promise<RateStatus> {
  const active = await getActiveRate(businessId) // refresca la BCV si toca (misma caché de 1 h)
  const [manual, lastBcv] = await Promise.all([
    businessId !== undefined ? findManualVigente(businessId) : Promise.resolve(null),
    prisma.dollarRate.findFirst({ where: { source: 'bcv' }, orderBy: { fetched_at: 'desc' }, select: { rate: true, fetched_at: true } }),
  ])
  const bcv = lastBcv
    ? { rate: parseFloat(lastBcv.rate.toString()), fetched_at: lastBcv.fetched_at, is_today: lastBcv.fetched_at >= businessToday().start }
    : null
  // Coherente aunque la manual cambie entre las dos lecturas: la fuente y la tasa salen de la misma consulta.
  const rate = manual ? manual.rate : active.source === 'manual' ? (bcv?.rate ?? active.rate) : active.rate
  return { rate, source: manual ? 'manual' : 'bcv', manual, bcv }
}

export function formatBs(usd: number, rate: number): string {
  return (usd * rate).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function formatUsd(amount: number): string {
  return amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}
