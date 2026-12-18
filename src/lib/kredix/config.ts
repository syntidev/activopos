import type { Prisma } from '@prisma/client'
import { KREDIX_METODOS, KREDIX_MODALIDADES, type KredixMetodo, type KredixSettings } from '@/types/kredix'

/**
 * Configuración del puente Kredix.
 *  - Servidor (env, NUNCA al navegador): KREDIX_BASE_URL, KREDIX_HMAC_SECRET, KREDIX_CRON_SECRET.
 *  - Dueño (business.settings.kredix): ver KredixSettings. Se cambia en Configuración › Integraciones › Kredix.
 * Sin las variables de entorno el módulo se muestra «sin conectar» y nada se rompe: las ventas se encolan igual.
 */

export const KREDIX_PREFIJO = '/api/activopos/v1'

export interface KredixEnv { baseUrl: string; secret: string }

/** null = falta configuración del servidor («sin conectar»). */
export function kredixEnv(): KredixEnv | null {
  const baseUrl = (process.env.KREDIX_BASE_URL ?? '').trim().replace(/\/+$/, '')
  const secret = (process.env.KREDIX_HMAC_SECRET ?? '').trim()
  if (!baseUrl || !secret) return null
  return { baseUrl, secret }
}

export function kredixCronSecret(): string | null {
  const s = (process.env.KREDIX_CRON_SECRET ?? '').trim()
  return s.length >= 16 ? s : null
}

const DEFAULTS: KredixSettings = { cajeros_credito: false, mapeo_metodos: {}, modalidad: 'divisa', mora_sugerida: 0 }

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function readKredixSettings(settings: Prisma.JsonValue | null | undefined): KredixSettings {
  const raw = esObjeto(settings) && esObjeto(settings.kredix) ? settings.kredix : null
  if (!raw) return { ...DEFAULTS, mapeo_metodos: {} }
  const mapeo: Record<string, KredixMetodo> = {}
  if (esObjeto(raw.mapeo_metodos)) {
    for (const [k, v] of Object.entries(raw.mapeo_metodos)) {
      if (/^\d+$/.test(k) && typeof v === 'string' && (KREDIX_METODOS as readonly string[]).includes(v)) mapeo[k] = v as KredixMetodo
    }
  }
  const modalidad = typeof raw.modalidad === 'string' && (KREDIX_MODALIDADES as readonly string[]).includes(raw.modalidad)
    ? raw.modalidad as KredixSettings['modalidad'] : DEFAULTS.modalidad
  const mora = typeof raw.mora_sugerida === 'number' && Number.isFinite(raw.mora_sugerida) ? Math.min(100, Math.max(0, raw.mora_sugerida)) : DEFAULTS.mora_sugerida
  return { cajeros_credito: raw.cajeros_credito === true, mapeo_metodos: mapeo, modalidad, mora_sugerida: mora }
}

/** Método de Kredix de un método de pago de ActivoPOS: el mapeo del dueño, si no, el que sugiere su tipo. */
export function metodoKredix(settings: KredixSettings, pm: { id: number; type: string }): KredixMetodo {
  const m = settings.mapeo_metodos[String(pm.id)]
  if (m) return m
  switch (pm.type) {
    case 'cash': return 'efectivo'
    case 'zelle': return 'zelle'
    case 'binance': return 'binance'
    case 'card': return 'punto_venta'
    default: return 'transferencia'
  }
}

export function puedeVenderCredito(role: string, settings: KredixSettings): boolean {
  return role === 'admin' || role === 'super_admin' || (role === 'cashier' && settings.cajeros_credito)
}

export const referenciaVenta = (businessId: number, saleId: number): string => `ap:${businessId}:sale:${saleId}`
export const referenciaDevolucion = (businessId: number, returnId: number): string => `ap:${businessId}:return:${returnId}`
export const referenciaAnulacion = (businessId: number, saleId: number): string => `ap:${businessId}:void:${saleId}`
