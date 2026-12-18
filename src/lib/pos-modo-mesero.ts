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

/**
 * "El mesero puede dividir y mover cuentas" (settings.pos_mesero_acciones_cuenta, Configuración › Punto de venta, bajo el Modo
 * mesero). ENCENDIDO por defecto: ausente = true; solo `false` lo apaga. Cubre separar, partes iguales (pedir la cuenta en N
 * partes), mover platos a otra cuenta y renombrar. Nunca cobro, descuento ni anular lo marchado: eso sigue siendo de la caja.
 */
export function readMeseroAccionesCuenta(settings: unknown): boolean {
  const s = settings as Record<string, unknown> | null | undefined
  return s?.pos_mesero_acciones_cuenta !== false
}

/** ¿Este rol puede usar las acciones de la cuenta (separar, partes, mover, renombrar)? Solo el rol `mesero` depende del ajuste. */
export function permiteAccionesCuenta(role: string, settings: unknown): boolean {
  return role !== 'mesero' || readMeseroAccionesCuenta(settings)
}

export const SIN_PERMISO_ACCIONES = 'El dueño no permite al mesero dividir, mover ni renombrar cuentas: pídeselo a la caja'
