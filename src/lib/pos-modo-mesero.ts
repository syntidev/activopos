import type { Prisma } from '@prisma/client'
import { readModoCuentas } from '@/lib/pos-modo-cuentas'

/**
 * Modo mesero en tableta: interruptor por negocio en business.settings.pos_modo_mesero (Configuración › General › Punto de
 * venta). Ausente o false = apagado. Vive sobre el Modo Caja restaurante: sin él no hay cuentas en lista ni comanda, así que
 * el modo mesero solo cuenta como activo con los dos encendidos.
 *
 * Sin segundo modelo de datos: el mesero trabaja sobre las MISMAS cuentas del Modo Caja (Sale status='draft'). Con el modo
 * activo, una cuenta CON ETIQUETA (mesa o nombre) deja de ser del cajero que la abrió y pasa a ser del salón: la ven y la
 * trabajan la caja y las tabletas. Las cuentas sin etiqueta siguen siendo personales (el ticket en curso de cada cajero).
 */

export function readModoMesero(settings: unknown): boolean {
  const s = settings as Record<string, unknown> | null | undefined
  return readModoCuentas(settings) && s?.pos_modo_mesero === true
}

/** El interruptor tal como lo guardó el dueño (para pintar el control en Configuración aunque el Modo Caja esté apagado). */
export function readModoMeseroGuardado(settings: unknown): boolean {
  const s = settings as Record<string, unknown> | null | undefined
  return s?.pos_modo_mesero === true
}

/** Roles que entran a /mesero (con el modo activo). El rol `mesero` solo entra ahí (middleware.ts). */
export const ROLES_PANTALLA_MESERO = ['super_admin', 'admin', 'cashier', 'mesero'] as const

export function puedeEntrarMesero(role: string): boolean {
  return (ROLES_PANTALLA_MESERO as readonly string[]).includes(role)
}

/**
 * Alcance de las cuentas abiertas que puede ver y trabajar el usuario: las suyas y, con el modo mesero activo, todas las que
 * tienen etiqueta. Se combina SIEMPRE con business_id de la sesión y status 'draft'.
 */
export function alcanceCuentas(userId: number, compartidas: boolean): Prisma.SaleWhereInput {
  return compartidas
    ? { OR: [{ cashier_id: userId }, { draft_label: { not: null } }] }
    : { cashier_id: userId }
}
