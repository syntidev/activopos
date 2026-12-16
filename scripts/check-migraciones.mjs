#!/usr/bin/env node
// check:migraciones — falla si el historial de prisma/migrations NO reproduce prisma/schema.prisma (drift).
//
// Cómo verifica (el único método fiable en MariaDB; `migrate diff --from-migrations` da falsos positivos
// con las columnas JSON porque las lee como LONGTEXT en la base sombra):
//   1. Borra y crea una base DESECHABLE (por defecto activopos_migraciones_check en 127.0.0.1, usuario root sin clave).
//   2. `prisma migrate deploy` sobre esa base (todas las migraciones, en orden).
//   3. `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`.
//      Vacío → exit 0. Con diferencias → imprime el SQL que falta y sale con 1.
//
// Parámetro que puedes cambiar: CHECK_MIGRACIONES_URL (URL completa de la base desechable).
// Por seguridad el nombre de la base DEBE terminar en "_check": nunca apunta a una base con datos.
import { execFileSync, spawnSync } from 'node:child_process'
import mariadb from 'mariadb'

const url = new URL(process.env.CHECK_MIGRACIONES_URL ?? 'mysql://root@127.0.0.1:3306/activopos_migraciones_check')
const dbName = url.pathname.replace(/^\//, '')
if (!/^[a-zA-Z0-9_]+_check$/.test(dbName)) {
  console.error(`[check:migraciones] la base "${dbName}" no termina en _check: me niego a borrarla.`)
  process.exit(1)
}

const conn = await mariadb.createConnection({
  host: url.hostname,
  port: Number(url.port || 3306),
  user: decodeURIComponent(url.username || 'root'),
  password: decodeURIComponent(url.password || ''),
})
await conn.query(`DROP DATABASE IF EXISTS \`${dbName}\``)
await conn.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4`)
await conn.end()

const env = { ...process.env, DATABASE_URL: url.toString() }
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
execFileSync(npx, ['prisma', 'migrate', 'deploy'], { env, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32' })

const diff = spawnSync(
  npx,
  ['prisma', 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script', '--exit-code'],
  { env, encoding: 'utf8', shell: process.platform === 'win32' },
)
if (diff.status === 0) {
  console.log('[check:migraciones] OK — las migraciones reproducen schema.prisma (sin drift).')
  process.exit(0)
}
console.error('[check:migraciones] DRIFT — falta en prisma/migrations (crear una migración versionada con esto):')
console.error(diff.stdout || diff.stderr)
process.exit(1)
