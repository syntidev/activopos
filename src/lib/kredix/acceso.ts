import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SessionPayload } from '@/lib/auth'
import { ZodError } from 'zod'
import { TenantError, getAuthenticatedTenant } from '@/lib/tenant'
import { readKredixSettings } from './config'
import type { KredixSettings } from '@/types/kredix'

export interface KredixAccess {
  session: SessionPayload
  settings: KredixSettings
  rawSettings: Prisma.JsonValue | null
}

/**
 * Puerta ÚNICA de los endpoints del puente Kredix (convención de módulos por negocio).
 *  1. sesión válida (TenantError → 401, lo atrapa el endpoint);
 *  2. negocio con Business.kredix_enabled — si no, 404: para ese negocio el módulo no existe;
 *  3. rol: admin/super_admin siempre; cajero solo donde `cajero` lo permite (cobro, búsqueda de clientes); el resto 403.
 */
export async function requireKredixAccess(opts: { cajero?: boolean } = {}): Promise<KredixAccess | NextResponse> {
  const { session } = await getAuthenticatedTenant()
  const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { kredix_enabled: true, settings: true } })
  if (!business?.kredix_enabled) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
  const esAdmin = session.role === 'admin' || session.role === 'super_admin'
  if (!esAdmin && !(opts.cajero && session.role === 'cashier')) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  return { session, settings: readKredixSettings(business.settings), rawSettings: business.settings }
}

/** ¿El negocio tiene el puente encendido? (para ramas dentro de flujos que no son del módulo: cobro, devolución). */
export async function kredixActivo(businessId: number): Promise<{ activo: boolean; settings: KredixSettings }> {
  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { kredix_enabled: true, settings: true } })
  return { activo: b?.kredix_enabled === true, settings: readKredixSettings(b?.settings) }
}

/** Respuesta común de los endpoints del puente para errores esperados (sesión, validación). Lo demás se relanza. */
export function respuestaError(e: unknown): NextResponse {
  if (e instanceof TenantError) return NextResponse.json({ error: e.message }, { status: e.status })
  if (e instanceof ZodError) return NextResponse.json({ error: 'Datos inválidos', issues: e.issues }, { status: 400 })
  throw e
}
