import { createHash, randomBytes } from 'crypto'
import { cookies } from 'next/headers'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import type { SessionPayload } from '@/lib/auth'

/**
 * Tableta compartida con PIN (Lote 4). El token del equipo vive en una cookie httpOnly; en la base solo queda su huella sha256.
 * Todo se consulta con business_id explícito (la tableta fija el negocio). El bloqueo por intentos fallidos también está en la base.
 */

export const TABLET_COOKIE = 'activopos_tablet'
const TABLET_COOKIE_MAX_AGE_S = 60 * 60 * 24 * 365
const TOKEN_BYTES = 32
const TOKEN_MAX_LEN = 128
const PIN_BCRYPT_ROUNDS = 10
export const MAX_PIN_FAILS = 5
export const LOCK_MINUTES = 5
/** Bloqueos seguidos tras los cuales el usuario queda bloqueado en esa tableta hasta que el administrador le reinicie el PIN. */
export const MAX_LOCKS = 3
const MS_PER_MIN = 60_000
export const IDLE_MIN = 1
export const IDLE_MAX = 60
export const IDLE_DEFAULT = 5

/** Roles que pueden entrar con PIN: salón (mesonero), cocina, caja y el mesero del Modo mesero. Nunca el administrador. */
export const PIN_ROLES = ['waiter', 'kitchen', 'cashier', 'mesero'] as const
export type PinRole = (typeof PIN_ROLES)[number]
export const isPinRole = (role: string): role is PinRole => (PIN_ROLES as readonly string[]).includes(role)

/** Pantalla a la que llega cada rol al entrar (la lista blanca del middleware decide el resto). */
export const HOME_BY_ROLE: Record<PinRole, string> = { waiter: '/restaurante/mesas', kitchen: '/kds', cashier: '/pos', mesero: '/mesero' }

export const pinSchema = z.string().regex(/^\d{4}$/, 'El PIN son 4 números')
export const tabletCreateSchema = z.object({
  name: z.string().trim().min(1, 'Ponle un nombre a la tableta').max(80),
  idle_minutes: z.number().int().min(IDLE_MIN).max(IDLE_MAX).optional(),
})
export const tabletPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  idle_minutes: z.number().int().min(IDLE_MIN).max(IDLE_MAX).optional(),
})
export const enterSchema = z.object({ user_id: z.number().int().positive(), pin: pinSchema })
export const pinSetSchema = z.object({ user_id: z.number().int().positive(), pin: pinSchema })
export const pinClearSchema = z.object({ user_id: z.number().int().positive() })

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')
export const newToken = (): string => randomBytes(TOKEN_BYTES).toString('base64url')
export const hashPin = (pin: string): Promise<string> => bcrypt.hash(pin, PIN_BCRYPT_ROUNDS)

export function setTabletCookie(token: string): void {
  cookies().set(TABLET_COOKIE, token, {
    httpOnly: true,
    secure: true, // Chrome también lo acepta en localhost; en el local real siempre es https
    sameSite: 'lax',
    maxAge: TABLET_COOKIE_MAX_AGE_S,
    path: '/',
  })
}

export interface TabletContext { id: number; business_id: number; name: string; idle_minutes: number }

/**
 * La tableta de esta petición, o null. Null cubre cookie ausente, huella desconocida, tableta revocada y negocio
 * suspendido o sin el módulo: quien llama responde 404 para no revelar que la ruta existe.
 */
export async function currentTablet(): Promise<TabletContext | null> {
  const token = cookies().get(TABLET_COOKIE)?.value
  if (!token || token.length > TOKEN_MAX_LEN) return null
  const row = await prisma.restauranteTablet.findFirst({
    where: { token_hash: hashToken(token), revoked_at: null },
    select: { id: true, business_id: true, name: true, idle_minutes: true },
  })
  if (!row) return null
  const business = await prisma.business.findUnique({
    where: { id: row.business_id },
    select: { active: true, subscription_active: true, restaurante_enabled: true },
  })
  if (!business || !business.active || !business.subscription_active || !business.restaurante_enabled) return null
  return { id: row.id, business_id: row.business_id, name: row.name, idle_minutes: row.idle_minutes }
}

export type PinCheck =
  | { ok: true }
  | { ok: false; reason: 'locked'; minutes: number }
  | { ok: false; reason: 'blocked' }
  | { ok: false; reason: 'wrong' }

/**
 * Comprueba el PIN con bloqueo en la base. El contador sube ANTES de comparar (una sola instrucción atómica): aunque
 * lleguen intentos en paralelo desde varios procesos, solo se comparan MAX_PIN_FAILS PIN por ventana de bloqueo.
 * El reinicio de un bloqueo vencido y el propio bloqueo son operaciones condicionales únicas (updateMany): en una ráfaga
 * justo al vencer, un solo intento reinicia el contador y un solo intento cuenta el bloqueo.
 * Al MAX_LOCKS-ésimo bloqueo seguido el usuario queda bloqueado ('blocked') hasta que el administrador reinicie su PIN
 * (eso borra la fila de intentos). Un PIN correcto pone los bloqueos seguidos en cero.
 */
export async function checkPin(tabletId: number, userId: number, businessId: number, pin: string): Promise<PinCheck> {
  const now = new Date()
  const pair = { tablet_id: tabletId, user_id: userId }
  const key = { tablet_id_user_id: pair }
  const existing = await prisma.restauranteTabletAttempt.findUnique({ where: key })
  if (existing && existing.lock_count >= MAX_LOCKS) return { ok: false, reason: 'blocked' }
  if (existing?.locked_until) {
    if (existing.locked_until > now) {
      return { ok: false, reason: 'locked', minutes: Math.max(1, Math.ceil((existing.locked_until.getTime() - now.getTime()) / MS_PER_MIN)) }
    }
    await prisma.restauranteTabletAttempt.updateMany({ where: { ...pair, locked_until: { lte: now } }, data: { failed_count: 0, locked_until: null } })
  }
  await prisma.restauranteTabletAttempt.upsert({ where: key, create: { ...pair, failed_count: 0 }, update: {} })
  const bumped = await prisma.restauranteTabletAttempt.update({ where: key, data: { failed_count: { increment: 1 } } })
  const lock = async (): Promise<PinCheck> => {
    const locks = await prisma.restauranteTabletAttempt.updateMany({
      where: { ...pair, locked_until: null },
      data: { locked_until: new Date(Date.now() + LOCK_MINUTES * MS_PER_MIN), lock_count: { increment: 1 } },
    })
    if (locks.count > 0 && bumped.lock_count + 1 >= MAX_LOCKS) return { ok: false, reason: 'blocked' }
    return { ok: false, reason: 'locked', minutes: LOCK_MINUTES }
  }
  if (bumped.failed_count > MAX_PIN_FAILS) return lock()

  const stored = await prisma.restauranteUserPin.findFirst({ where: { user_id: userId, business_id: businessId }, select: { pin_hash: true } })
  const valid = stored ? await bcrypt.compare(pin, stored.pin_hash) : false
  if (valid) {
    await prisma.restauranteTabletAttempt.update({ where: key, data: { failed_count: 0, locked_until: null, lock_count: 0 } })
    return { ok: true }
  }
  return bumped.failed_count >= MAX_PIN_FAILS ? lock() : { ok: false, reason: 'wrong' }
}

/** Contenido del JWT de una sesión por PIN: el mismo que el del correo, más la tableta (para el cierre por inactividad). */
export function tabletSessionPayload(
  user: { id: number; business_id: number; role: SessionPayload['role']; name: string },
  tabletId: number,
  business: { onboarding_completed: boolean; modules_enabled: string },
): SessionPayload {
  return {
    userId: user.id,
    businessId: user.business_id,
    role: user.role,
    name: user.name,
    onboardingCompleted: business.onboarding_completed,
    modulesEnabled: business.modules_enabled,
    tabletId,
  }
}
