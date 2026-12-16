import { execFileSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import path from 'path'
import type { Page } from '@playwright/test'
import { SignJWT } from 'jose'

/**
 * Ayudas compartidas de los tests de Alta rápida (servidor local en el puerto 3101).
 * Antes atadas al 87 / 86 (OnBike Margarita, cliente real); ahora al tenant propio 267 (admin 212): ver tests/d-tenant.ts.
 */
export const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3101' // nube: el servidor de la corrida
export const BUSINESS_ID = 267
export const USER_ID = 212

/** Mismo orden que Next.js: entorno del proceso → .env.local → .env (en la nube solo existe .env.local). */
export function envValue(key: string): string {
  if (process.env[key]) return process.env[key] as string
  for (const file of ['.env.local', '.env']) {
    const full = path.join(__dirname, '..', file)
    if (!existsSync(full)) continue
    const line = readFileSync(full, 'utf8').split(/\r?\n/).find(l => l.startsWith(`${key}=`))
    if (line) return line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '')
  }
  throw new Error(`${key} no está en el entorno, .env.local ni .env`)
}

/** DB de los specs. Por defecto `activopos` (como siempre); TEST_DB=activopos_kds los corre contra la copia local de una rama. */
const TEST_DB = process.env.TEST_DB ?? 'activopos'

/**
 * Sesión en hora de Caracas (-04:00, sin horario de verano): CURDATE()/NOW() de los specs = "hoy" del negocio, como en la PC
 * de Carlos. Sin esto, con el servidor en UTC (nube) pasada la medianoche UTC CURDATE() ya es mañana y los "agotado hoy" fallan.
 */
const TZ_SESION = "SET time_zone='-04:00'"

export function sql(query: string): string {
  return execFileSync('mysql', ['-uroot', '-h127.0.0.1', '--default-character-set=utf8mb4', `--init-command=${TZ_SESION}`, '-N', '-B', TEST_DB, '-e', query], { encoding: 'utf8' }).trim()
}

/** Sesión admin del tenant propio: JWT firmado con el JWT_SECRET del .env (sin tocar la clave de ningún usuario). */
export async function login(page: Page): Promise<void> {
  const tenant = sql(`SELECT name FROM businesses WHERE id=${BUSINESS_ID}`)
  if (!tenant.startsWith('ZZ D')) throw new Error(`El negocio ${BUSINESS_ID} ("${tenant}") no es el tenant de pruebas ZZ D: no se inicia sesión`)
  const token = await new SignJWT({ userId: USER_ID, businessId: BUSINESS_ID, role: 'admin', name: 'ZZ D Admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
}
