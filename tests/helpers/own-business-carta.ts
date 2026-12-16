import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { sql } from '../alta-helpers'

/** Negocio de prueba propio de CLI-B (carpeta activopos-b): "ZZ B Pruebas", plantilla carta. Nunca se toca el 80 ni datos de otra letra. */
export const OWN_SLUG = 'zzb-pruebas'
const ROOT = path.join(__dirname, '..', '..')
const ENV_FILE = path.join(ROOT, '.env.test.local')

/** Idempotente: corre el seed (crea o actualiza solo el negocio OWN_SLUG), guarda E2E_BUSINESS_ID en .env.test.local (no versionado) y devuelve el id. */
function correrSemilla(): void {
  // La semilla escribe en DB_NAME (.env.local/.env); con TEST_DB debe escribir en la MISMA base que lee sql().
  const env = process.env.TEST_DB ? { ...process.env, DB_NAME: process.env.TEST_DB } : process.env
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js'), '--project', 'tests/tsconfig.json', 'scripts/seed-carta-demo.ts'], { cwd: ROOT, stdio: 'pipe', env })
}

export function ensureOwnBusiness(): number {
  correrSemilla()
  const id = Number(sql("SELECT id FROM businesses WHERE catalog_slug='" + OWN_SLUG + "'"))
  const prev = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf-8').split('\n').filter(l => l && !l.startsWith('E2E_BUSINESS_ID=')) : []
  fs.writeFileSync(ENV_FILE, [...prev, 'E2E_BUSINESS_ID=' + id, ''].join('\n'))
  return id
}

/** Id del negocio propio: E2E_BUSINESS_ID (de .env.test.local) o, si falta, el 80 por defecto. */
export function ownBusinessId(): number {
  if (process.env.E2E_BUSINESS_ID) return Number(process.env.E2E_BUSINESS_ID)
  if (fs.existsSync(ENV_FILE)) {
    const m = fs.readFileSync(ENV_FILE, 'utf-8').match(/^E2E_BUSINESS_ID=(\d+)/m)
    if (m) return Number(m[1])
  }
  return 80
}

let zzbCache = 0
/**
 * Id de "ZZ B Pruebas" (slug zzb-pruebas) para los specs que tenían el 217 fijo (el id de ese negocio en la PC de Carlos).
 * Lo busca por slug; si no existe (base nueva, nube) corre la semilla UNA vez. No reescribe .env.test.local.
 */
export function zzbId(): number {
  if (zzbCache) return zzbCache
  const buscar = (): number => Number(sql("SELECT COALESCE(MAX(id),0) FROM businesses WHERE catalog_slug='" + OWN_SLUG + "'"))
  let id = buscar()
  if (!id) { correrSemilla(); id = buscar() }
  if (!id) throw new Error('No se pudo sembrar el negocio ' + OWN_SLUG)
  zzbCache = id
  return id
}

/**
 * Negocio ZZ VACÍO y propio de un spec (sin productos, categorías ni pedidos), con su admin. Para los specs que exigían "el 217
 * vacío" y el admin 162 fijos de la PC de Carlos (duplicar-producto, lanzamiento-kds, lanzamiento-kds-capturas). Idempotente:
 * lo crea si falta; el spec deja sus datos como estaban (ya lo hacía con el 217). Nunca toca otro negocio.
 */
export function zzVacio(slug: string, nombre: string): { businessId: number; adminId: number } {
  if (!/^zz[a-z0-9-]+$/.test(slug) || !nombre.startsWith('ZZ ')) throw new Error('zzVacio solo crea negocios ZZ')
  const buscar = (): number => Number(sql(`SELECT COALESCE(MAX(id),0) FROM businesses WHERE catalog_slug='${slug}'`))
  let businessId = buscar()
  if (!businessId) {
    sql(`INSERT INTO businesses (name,email,catalog_slug,catalog_active,catalog_title,onboarding_completed,segment,catalog_plan,catalog_template,settings,updated_at)
         VALUES ('${nombre}','${slug}@zz.test','${slug}',1,'${nombre}',1,'pruebas','negocio_activo','generic','{}',NOW(3))`)
    businessId = buscar()
  }
  // Contraseña inválida a propósito: los specs firman su propio JWT.
  if (sql(`SELECT COUNT(*) FROM users WHERE business_id=${businessId} AND role='admin'`) === '0') {
    sql(`INSERT INTO users (business_id,name,email,password,role,updated_at) VALUES (${businessId},'${nombre} Admin','${slug}-admin@zz.test','!no-login','admin',NOW(3))`)
  }
  const adminId = Number(sql(`SELECT id FROM users WHERE business_id=${businessId} AND role='admin' ORDER BY id LIMIT 1`))
  return { businessId, adminId }
}

/** Admin de "ZZ B Pruebas" (lo crea la semilla). Reemplaza el usuario 162 fijo de la PC de Carlos. */
export function zzbAdminId(): number {
  return Number(sql(`SELECT id FROM users WHERE business_id=${zzbId()} AND role='admin' ORDER BY id LIMIT 1`))
}
