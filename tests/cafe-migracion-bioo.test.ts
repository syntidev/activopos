// Prueba de integración de scripts/_cafe_migracion_bioo.ts contra la base de PRUEBAS (nunca 33, 55 ni 87).
// Siembra un negocio "ZZ …" que imita a 55 (productos 'service', 2 platos de la carta y 1 cerveza publicada), corre el script como
// lo correría Carlos y verifica: simular no escribe, aplicar crea oculto y no toca lo existente, la cerveza sale de la web, el SQL
// inverso deja products/categories exactamente como estaban y una segunda corrida crea 0.
// Correr: npx ts-node --project tests/tsconfig.json tests/cafe-migracion-bioo.test.ts
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'child_process'
import { readFileSync, existsSync, unlinkSync } from 'fs'
import { join } from 'path'

const ROOT = join(__dirname, '..')
for (const f of ['.env.local', '.env']) {
  if (!existsSync(join(ROOT, f))) continue
  for (const l of readFileSync(join(ROOT, f), 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(l)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]
  }
}
const DB = process.env.DB_NAME ?? ''
if (!DB.includes('cloud_tmp') && !DB.includes('test')) throw new Error(`DB_NAME="${DB}" no parece una base de pruebas; se aborta`)

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { prisma } = require('../src/lib/prisma') as typeof import('../src/lib/prisma')

interface FilaBioo { nombre: string; nombre_bioo: string; categoria: string; precio_usd: number; vende: boolean; es_cerveza: boolean }
const BIOO = (JSON.parse(readFileSync(join(ROOT, 'scripts/data/cafeconbike-bioo.json'), 'utf8')) as { productos: FilaBioo[] }).productos
const CARTA = (JSON.parse(readFileSync(join(ROOT, 'scripts/data/cafeconbike.json'), 'utf8')) as { productos: { nombre: string; categoria: string; precio_usd: number }[] }).productos
const norm = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const creados: number[] = []
const salidas: string[] = []

function correr(negocio: number, ...extra: string[]): string {
  const r = spawnSync(join(ROOT, 'node_modules/.bin/ts-node'), ['--project', 'tests/tsconfig.json', '-T', 'scripts/_cafe_migracion_bioo.ts', '--negocio', String(negocio), ...extra], {
    cwd: ROOT, encoding: 'utf8', env: process.env, maxBuffer: 20 * 1024 * 1024,
  })
  if (r.status !== 0) throw new Error(`el script falló (${r.status}):\n${r.stdout}\n${r.stderr}`)
  return r.stdout
}

/** Foto de products + categories del negocio, todas las columnas. */
async function snapshot(bid: number): Promise<string> {
  const p = await prisma.$queryRawUnsafe<Record<string, unknown>[]>('SELECT * FROM products WHERE business_id = ? ORDER BY id', bid)
  const c = await prisma.$queryRawUnsafe<Record<string, unknown>[]>('SELECT * FROM categories WHERE business_id = ? ORDER BY id', bid)
  return JSON.stringify({ p, c }, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))
}

async function negocioZZ(nombre: string): Promise<{ bid: number; cats: Map<string, number> }> {
  const b = await prisma.business.create({ data: { name: `ZZ ${nombre} ${Date.now()}` }, select: { id: true } })
  creados.push(b.id)
  await prisma.user.create({ data: { business_id: b.id, name: 'ZZ admin', email: `zz-cafe-${b.id}-${Date.now()}@test.local`, password: 'x', role: 'admin' } })
  return { bid: b.id, cats: new Map() }
}

async function categoria(bid: number, cats: Map<string, number>, nombre: string): Promise<number> {
  const id = cats.get(nombre) ?? (await prisma.category.create({ data: { business_id: bid, name: nombre, sort_order: cats.size + 1 }, select: { id: true } })).id
  cats.set(nombre, id)
  return id
}

after(async () => {
  for (const bid of creados) {
    await prisma.activityLog.deleteMany({ where: { business_id: bid } })
    await prisma.product.deleteMany({ where: { business_id: bid } })
    await prisma.category.deleteMany({ where: { business_id: bid } })
    await prisma.user.deleteMany({ where: { business_id: bid } })
    await prisma.business.delete({ where: { id: bid } })
  }
  for (const f of salidas) if (existsSync(f)) unlinkSync(f)
  await prisma.$disconnect()
})

test('migración BIOO: simula, aplica oculto, no toca lo existente, oculta cervezas, se deshace exacto y es idempotente', async () => {
  const { bid, cats } = await negocioZZ('Cafe Migracion')
  const hamb = await categoria(bid, cats, 'Hamburguesas')
  const bebidas = await categoria(bid, cats, 'Bebidas')
  const base = { business_id: bid, sale_mode: 'service' as const, product_type: 'simple' as const, available_in_pos: true }
  // 2 platos de la carta: "Smash Burger" está en el JSON (con otro precio), "Ciabatta Carne Mechada" no.
  const smash = await prisma.product.create({ data: { ...base, category_id: hamb, name: 'Smash Burger', price_per_unit_usd: 99, catalog_visibility: 'visible', show_in_catalog: true, images: '["/storage/tenants/zz/smash.webp"]' } })
  await prisma.product.create({ data: { ...base, category_id: hamb, name: 'Ciabatta Carne Mechada', price_per_unit_usd: 11, catalog_visibility: 'visible', show_in_catalog: true } })
  // 1 cerveza publicada (es_cerveza=true en el JSON, escrita distinto: mayúsculas y acento no cuentan).
  const cerveza = await prisma.product.create({ data: { ...base, category_id: bebidas, name: 'HEINEKEN botella', price_per_unit_usd: 3, catalog_visibility: 'visible', show_in_catalog: true } })
  // 7 de relleno del POS que no están en el JSON.
  for (let i = 1; i <= 7; i++) await prisma.product.create({ data: { ...base, category_id: i % 2 ? hamb : bebidas, name: `ZZ Relleno ${i}`, price_per_unit_usd: i, catalog_visibility: i % 3 ? 'visible' : 'hidden', show_in_catalog: i % 3 !== 0 } })
  assert.equal(await prisma.product.count({ where: { business_id: bid } }), 10)

  const antes = await snapshot(bid)
  const filaSmash = await prisma.product.findUniqueOrThrow({ where: { id: smash.id } })

  // Lo que se espera crear: vende=true cuyo nombre (o nombre BIOO) no es "Smash Burger" ni "Heineken Botella".
  const existentes = new Set(['smash burger', 'heineken botella'])
  const esperados = BIOO.filter(p => p.vende && !existentes.has(norm(p.nombre)) && !existentes.has(norm(p.nombre_bioo))).length
  const catsJson = new Set(BIOO.filter(p => p.vende).map(p => norm(p.categoria)))
  const catsEsperadas = Array.from(catsJson).filter(c => c !== 'hamburguesas' && c !== 'bebidas').length

  // 1) simular no escribe
  const sim = correr(bid)
  assert.match(sim, /SIMULACIÓN \(no escribe nada\)/)
  assert.match(sim, new RegExp(`productos a crear ${esperados} `))
  assert.match(sim, new RegExp(`categorías nuevas ${catsEsperadas} `))
  assert.match(sim, /cervezas que salen de la web 1 /)
  assert.match(sim, /Recetas \(insumos\)/) // listado en omitidos, no creado
  assert.equal(await snapshot(bid), antes, 'la simulación escribió en la base')
  assert.equal(await prisma.activityLog.count({ where: { business_id: bid } }), 0)

  // 2) aplicar
  const ap = correr(bid, '--aplicar')
  const ruta = /SQL INVERSO: (\S+)/.exec(ap)?.[1]
  assert.ok(ruta, `no imprimió la ruta del SQL inverso:\n${ap}`)
  const sqlFile = join(ROOT, ruta)
  salidas.push(sqlFile)
  assert.ok(existsSync(sqlFile))
  const nuevos = await prisma.product.findMany({ where: { business_id: bid, id: { gt: Math.max(...JSON.parse(antes).p.map((r: { id: number }) => r.id)) } } })
  assert.equal(nuevos.length, esperados)
  assert.ok(nuevos.every(p => p.catalog_visibility === 'hidden' && !p.show_in_catalog && p.available_in_pos && p.sale_mode === 'service'), 'algún producto nuevo quedó visible en la web o sin POS')
  assert.ok(nuevos.every(p => p.category_id !== null))
  assert.equal(await prisma.category.count({ where: { business_id: bid, name: 'Recetas (insumos)' } }), 0)
  assert.equal(await prisma.category.count({ where: { business_id: bid } }), 2 + catsEsperadas)
  assert.equal(await prisma.inventoryEntry.count({ where: { business_id: bid } }), 0, 'no debe inventar stock')
  // lo existente de la carta, intacto (todas las columnas)
  assert.deepEqual(await prisma.product.findUniqueOrThrow({ where: { id: smash.id } }), filaSmash)
  // la cerveza salió de la web
  const cervezaDespues = await prisma.product.findUniqueOrThrow({ where: { id: cerveza.id } })
  assert.equal(cervezaDespues.catalog_visibility, 'hidden')
  assert.equal(cervezaDespues.show_in_catalog, false)
  assert.equal(cervezaDespues.available_in_pos, true)
  assert.equal(await prisma.activityLog.count({ where: { business_id: bid, action: 'cafe_migracion_bioo' } }), 1)

  // 3) segunda corrida: idempotente
  const despues = await snapshot(bid)
  const sim2 = correr(bid)
  assert.match(sim2, /productos a crear 0 · /)
  assert.match(sim2, /categorías nuevas 0 · /)
  assert.match(sim2, /cervezas que salen de la web 0 · /)
  const ap2 = correr(bid, '--aplicar')
  assert.match(ap2, /Nada que hacer/)
  assert.equal(await snapshot(bid), despues)

  // 4) el SQL inverso deja products y categories exactamente como estaban
  execFileSync('mysql', ['-uroot', '-h127.0.0.1', DB], { input: readFileSync(sqlFile) })
  assert.equal(await snapshot(bid), antes, 'el SQL inverso no dejó la base igual')
})

test('estimación: simulación contra una semilla con los nombres de la carta actual (scripts/data/cafeconbike.json)', async () => {
  const { bid, cats } = await negocioZZ('Cafe Carta Semilla')
  for (let i = 0; i < CARTA.length; i++) {
    const p = CARTA[i]
    await prisma.product.create({ data: { business_id: bid, category_id: await categoria(bid, cats, p.categoria), name: p.nombre, sale_mode: 'service', price_per_unit_usd: p.precio_usd, catalog_visibility: 'visible', show_in_catalog: true, sort_order: i } })
  }
  const antes = await snapshot(bid)
  const sim = correr(bid)
  assert.equal(await snapshot(bid), antes)
  const totales = /TOTALES[^\n]*/.exec(sim)?.[0] ?? ''
  const yaExistian = /YA EXISTÍAN[\s\S]*?\n\n/.exec(sim)?.[0] ?? ''
  console.log(`\n[estimación carta ${CARTA.length} platos] ${totales}\n${yaExistian}`)
  assert.match(totales, /productos a crear \d+/)
})
