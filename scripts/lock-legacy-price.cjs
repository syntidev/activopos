'use strict'
/**
 * Congela el precio de los clientes existentes: pone businesses.settings.legacy_price = true en una lista EXPLÍCITA de negocios.
 *
 * NODE SIMPLE, sin ts-node ni dotenv (igual que scripts/grant-addon.cjs): solo @prisma/client y @prisma/adapter-mariadb; lee los .env a mano.
 *
 *   DRY-RUN (por defecto, no escribe nada):
 *     node scripts/lock-legacy-price.cjs --ids 4,8,33,55
 *   APLICAR (solo con --apply y --by <id de un super_admin>, que queda en el ActivityLog):
 *     node scripts/lock-legacy-price.cjs --ids 4,8,33,55 --apply --by <ID_SUPER_ADMIN>
 *
 * Por id imprime: nombre, plan, suscripción y si ya tiene la marca. Reglas: sin ids sale con error y no hace NADA; sin ids fijos en el código;
 * idempotente (si ya tiene legacy_price=true no escribe ni registra); plan gratis se omite; PRESERVA el resto de claves de settings (se hace
 * merge sobre el JSON bajo FOR UPDATE, equivalente a JSON_SET pero sin depender de cómo MariaDB tipa el booleano); un ActivityLog
 * 'legacy_price_locked' por negocio en la misma transacción. Nunca lo invoca una migración ni el build: se corre a mano.
 */
const fs = require('fs')
const path = require('path')

// Debe coincidir con src/lib/plan-limits.ts (isPaidPlan).
const PAID_PLANS = ['negocio_activo', 'operacion']

/** Carga .env.production y luego .env (el primero que define una variable gana; nunca pisa lo que ya viene en el entorno). */
function loadEnv(root) {
  for (const file of ['.env.production', '.env']) {
    let text
    try { text = fs.readFileSync(path.join(root, file), 'utf8') } catch { continue }
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*#/.test(line)) continue
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
      if (!m) continue
      let v = m[2]
      if (/^(".*"|'.*')$/.test(v)) v = v.slice(1, -1)
      else v = v.replace(/\s+#.*$/, '')
      if (process.env[m[1]] === undefined) process.env[m[1]] = v
    }
  }
}

function parseArgs(argv) {
  const out = { ids: [], apply: false, by: null, invalid: [] }
  const ids = new Set()
  const addId = raw => { if (/^\d+$/.test(raw) && Number(raw) > 0) ids.add(Number(raw)); else out.invalid.push(raw) }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') out.apply = true
    else if (a === '--by') { const v = argv[++i] ?? ''; out.by = /^\d+$/.test(v) ? Number(v) : null; if (out.by === null) out.invalid.push(v || '--by') }
    else if (a === '--ids') (argv[++i] ?? '').split(',').filter(Boolean).forEach(addId)
    else if (/^\d+(,\d+)*$/.test(a)) a.split(',').forEach(addId)
    else out.invalid.push(a)
  }
  out.ids = Array.from(ids)
  return out
}

const ymd = d => (d ? d.toISOString().slice(0, 10) : null)
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)

/** settings es Json?: null se trata como {}; cualquier otra cosa que no sea objeto NO se toca. */
function settingsObject(raw) { return raw === null || raw === undefined ? {} : isPlainObject(raw) ? raw : null }
const hasMark = raw => settingsObject(raw)?.legacy_price === true

function printBusiness(id, b, now = new Date()) {
  console.log(`  #${id}  ${b.name}`)
  console.log(`      plan: ${b.catalog_plan ?? 'gratis'} | subscription_active: ${b.subscription_active ? 'sí' : 'NO'} | subscription_expires_at: ${ymd(b.subscription_expires_at) ?? 'sin vencimiento'}`)
  console.log(`      legacy_price ya marcado: ${hasMark(b.settings) ? 'sí' : 'no'}`)
  if (!b.subscription_active) console.log('      ⚠ suscripción suspendida')
  else if (b.subscription_expires_at && now > b.subscription_expires_at) console.log(`      ⚠ suscripción vencida el ${ymd(b.subscription_expires_at)}`)
  if (settingsObject(b.settings) === null) console.log('      ⚠ settings no es un objeto JSON: no se toca')
}

function createPrisma() {
  const { PrismaClient } = require('@prisma/client')
  const { PrismaMariaDb } = require('@prisma/adapter-mariadb')
  const host = process.env.DB_HOST ?? '127.0.0.1'
  const isLoopback = host === '127.0.0.1' || host === 'localhost'
  const adapter = new PrismaMariaDb({
    host,
    user: process.env.DB_USER ?? 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME ?? 'activopos',
    connectionLimit: 2,
    ...(isLoopback ? { allowPublicKeyRetrieval: true } : {}),
  })
  return new PrismaClient({ adapter, log: ['error'] })
}

const BUSINESS_SELECT = { id: true, name: true, catalog_plan: true, subscription_active: true, subscription_expires_at: true, settings: true }

async function lockOne(prisma, id, apply, by) {
  if (!apply) {
    const b = await prisma.business.findUnique({ where: { id }, select: BUSINESS_SELECT })
    if (!b) return { outcome: 'not_found' }
    printBusiness(id, b)
    if (!PAID_PLANS.includes(b.catalog_plan)) return { outcome: 'skipped_free' }
    if (settingsObject(b.settings) === null) return { outcome: 'skipped_invalid' }
    return { outcome: hasMark(b.settings) ? 'already' : 'would_lock' }
  }

  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${id} FOR UPDATE`
    const b = await tx.business.findUnique({ where: { id }, select: BUSINESS_SELECT })
    if (!b) return { outcome: 'not_found' }
    printBusiness(id, b)
    if (!PAID_PLANS.includes(b.catalog_plan)) return { outcome: 'skipped_free' }
    const current = settingsObject(b.settings)
    if (current === null) return { outcome: 'skipped_invalid' }
    if (current.legacy_price === true) return { outcome: 'already' }
    await tx.business.update({ where: { id }, data: { settings: { ...current, legacy_price: true } }, select: { id: true } })
    await tx.activityLog.create({
      data: {
        business_id: id, user_id: by, action: 'legacy_price_locked', model_type: 'Business', model_id: id,
        reason: 'Precio congelado por script (scripts/lock-legacy-price.cjs)',
        old_values: { legacy_price: current.legacy_price ?? null }, new_values: { legacy_price: true, plan: b.catalog_plan, source: 'scripts/lock-legacy-price.cjs' },
      },
    })
    return { outcome: 'locked' }
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const usage = 'Uso: node scripts/lock-legacy-price.cjs --ids 12,34 [--apply --by <id super_admin>]   (sin --apply es dry-run)'

  if (args.invalid.length > 0) { console.error(`Argumentos no válidos: ${args.invalid.join(', ')}\n${usage}`); return 1 }
  if (args.ids.length === 0) { console.error(`Sin ids: no se hace nada. El script nunca elige negocios por su cuenta.\n${usage}`); return 1 }
  if (args.apply && args.by === null) { console.error(`--apply exige --by <id de un super_admin> (queda en el ActivityLog).\n${usage}`); return 1 }

  loadEnv(path.join(__dirname, '..'))
  const prisma = createPrisma()
  try {
    if (args.apply) {
      const by = await prisma.user.findUnique({ where: { id: args.by }, select: { id: true, role: true } })
      if (!by || by.role !== 'super_admin') { console.error(`--by ${args.by} no es un super_admin: no se aplica nada.`); return 1 }
    }
    console.log(`Base de datos: ${process.env.DB_HOST ?? '127.0.0.1'} / ${process.env.DB_NAME ?? 'activopos'}`)
    console.log(`${args.apply ? 'APLICANDO' : 'DRY-RUN (no se escribe nada)'} — legacy_price en ${args.ids.length} negocio(s): ${args.ids.join(', ')}`)
    const tally = { locked: 0, would_lock: 0, already: 0, skipped_free: 0, skipped_invalid: 0, not_found: 0 }
    for (const id of args.ids) {
      const r = await lockOne(prisma, id, args.apply, args.by)
      tally[r.outcome]++
      if (r.outcome === 'not_found') console.log(`  #${id}  no existe en esta base de datos`)
      console.log(`      → ${r.outcome}`)
    }
    console.log(`Resumen: marcados=${tally.locked} marcaría=${tally.would_lock} ya_la_tenían=${tally.already} omitidos_gratis=${tally.skipped_free} settings_invalido=${tally.skipped_invalid} no_existen=${tally.not_found}`)
    if (!args.apply && tally.would_lock > 0) console.log('Para aplicar: repite el comando con --apply --by <id de un super_admin>.')
    return 0
  } finally {
    await prisma.$disconnect()
  }
}

if (require.main === module) {
  main().then(code => process.exit(code)).catch(err => { console.error(err); process.exit(1) })
}

module.exports = { PAID_PLANS, parseArgs, settingsObject, hasMark }
