// Descartable, para el VPS. Migra el catálogo BIOO de Café ConBike (negocio 55) TAL CUAL al POS y saca las cervezas de la web.
// Decisión de Carlos (2026-12-16): sin homologación fina; la carta web sigue congelada salvo quitar las cervezas.
//
// Uso (desde /var/www/activopos):
//   export TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","target":"es2020"}'
//   npx ts-node scripts/_cafe_migracion_bioo.ts --negocio 55                                   (SIMULA: no escribe nada)
//   npx ts-node scripts/_cafe_migracion_bioo.ts --negocio 55 --aplicar                         (escribe, en una transacción)
//   Opcionales: --archivo scripts/data/cafeconbike-bioo.json (por defecto)  ·  --modo-venta service|unit (por defecto service)
//
// Qué hace:
//   1. Categorías del JSON: reutiliza la del negocio con el mismo nombre normalizado (sin acentos ni mayúsculas); si no hay, la crea al
//      final. "Recetas (insumos)" nunca se crea.
//   2. Productos con vende=true: si el negocio ya tiene uno con el mismo nombre normalizado (contra `nombre` o `nombre_bioo`), NO se
//      toca. Si no, se crea oculto en la web (catalog_visibility='hidden'), visible en el POS, sin asiento de stock.
//      vende=false (insumos de receta) no se crean: se listan.
//   3. Cervezas: todo producto del negocio cuyo nombre coincida con una fila es_cerveza=true del JSON o con EXPRESION_CERVEZA pasa a
//      catalog_visibility='hidden' (+ show_in_catalog=false, como lo escribe el panel). Es lo ÚNICO que cambia en productos existentes.
//   4. --aplicar: transacción única + ActivityLog + scripts/salida/cafe-migracion-<negocio>-<fecha>.sql con el SQL inverso exacto.
//   Nunca toca otros negocios, ventas, pedidos ni inventario.
//
// Modo de venta: el prompt pedía 'unit', pero un producto 'unit' sin asiento de stock sale "Agotado" y DESHABILITADO en el POS
// (ProductCard / ProductosCaja: sale_mode !== 'service' && stock <= 0). Los productos de 55 se crearon como 'service'
// (scripts/import-cafeconbike.ts: "un plato no lleva inventario"), así que ese es el valor por defecto. --modo-venta unit lo cambia.
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'fs'
import { join, relative, isAbsolute } from 'path'

const ROOT = process.cwd()
// Negocios permitidos: 55 (con un pedazo de su nombre como segunda llave) y los negocios de prueba cuyo nombre empieza por "ZZ".
const PERMITIDOS: Record<number, string> = { 55: 'conbike' }
const PROHIBIDOS = new Set([33, 87])
const CATEGORIA_EXCLUIDA = 'recetas insumos'
// Cervezas que el JSON no marcó como es_cerveza (Modelo, Peroni Gran Reserva, Coronita, Michelada…) y las que el dueño haya cargado a
// mano con otro nombre. Se compara contra el nombre normalizado (minúsculas, sin acentos, signos → espacio).
const EXPRESION_CERVEZA = /\b(cervezas?|chelada|michelada|heineken|coronita|corona|beck s|becks|paulaner|franziskaner|peroni|moretti|kozel|budweiser|stella|stela|modelo|presidente|tovar|solera|polar (lata|pilsen|light|ice))\b/
const MAX_NOMBRE = 120
const MAX_CATEGORIA = 80

interface FilaBioo {
  bioo_id: number
  nombre_bioo: string
  nombre: string
  categoria: string
  precio_usd: number
  vende: boolean
  es_cerveza: boolean
  codigo_barras: string | null
}
interface ArchivoBioo { fuente: string; productos: FilaBioo[] }
type ModoVenta = 'service' | 'unit'
interface Cerveza { id: number; name: string; visibilidad: string; show_in_catalog: boolean; updated_at: Date; motivo: string }

const args = process.argv.slice(2)
const opt = (n: string): string | null => { const i = args.indexOf(n); return i >= 0 && i + 1 < args.length ? args[i + 1] : null }
const APLICAR = args.includes('--aplicar')
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Minúsculas, sin acentos, todo lo que no sea letra o número → un espacio. "Beck's" → "beck s", "Pimentón" → "pimenton". */
function normalizar(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

const sqlStr = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`
const sqlFecha = (d: Date): string => sqlStr(d.toISOString().replace('T', ' ').replace('Z', ''))

// .env.production > .env.local > .env (igual que Next); no se imprime ningún valor
function loadEnv(): string {
  const files = ['.env.production', '.env.local', '.env'].filter(f => existsSync(join(ROOT, f)))
  for (const f of files) {
    for (const l of readFileSync(join(ROOT, f), 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(l)
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"|"$/g, '')
    }
  }
  return files.join(' + ') || '(ninguno)'
}

function leerArchivo(ruta: string): FilaBioo[] {
  const datos = JSON.parse(readFileSync(ruta, 'utf8')) as ArchivoBioo
  if (!Array.isArray(datos.productos)) throw new Error(`${ruta} no trae "productos"`)
  for (const p of datos.productos) {
    // Los insumos (vende=false) no se crean: su largo no importa.
    if (!p.nombre?.trim() || (p.vende && p.nombre.length > MAX_NOMBRE)) throw new Error(`nombre inválido (bioo_id ${p.bioo_id}): "${p.nombre}"`)
    if (!p.categoria?.trim() || p.categoria.length > MAX_CATEGORIA) throw new Error(`categoría inválida en "${p.nombre}"`)
    if (p.vende && !(typeof p.precio_usd === 'number' && p.precio_usd >= 0)) throw new Error(`precio inválido en "${p.nombre}"`)
  }
  return datos.productos
}

function sqlInverso(businessId: number, creados: number[], categorias: number[], cervezas: Cerveza[]): string {
  const l: string[] = [
    `-- SQL inverso de scripts/_cafe_migracion_bioo.ts · negocio ${businessId} · ${new Date().toISOString()}`,
    '-- Borra lo creado y devuelve la visibilidad previa de las cervezas. Correr completo: si un producto creado ya tiene ventas,',
    '-- inventario o variantes, la llave foránea hace fallar el DELETE y no se confirma nada (la transacción queda sin COMMIT).',
    'START TRANSACTION;',
  ]
  for (const c of cervezas) {
    l.push(`UPDATE products SET catalog_visibility = ${sqlStr(c.visibilidad)}, show_in_catalog = ${c.show_in_catalog ? 1 : 0}, updated_at = ${sqlFecha(c.updated_at)} WHERE id = ${c.id} AND business_id = ${businessId};`)
  }
  if (creados.length) l.push(`DELETE FROM products WHERE business_id = ${businessId} AND id IN (${creados.join(', ')});`)
  if (categorias.length) l.push(`DELETE FROM categories WHERE business_id = ${businessId} AND id IN (${categorias.join(', ')});`)
  l.push('COMMIT;', '')
  return l.join('\n')
}

async function main(): Promise<void> {
  const negArg = opt('--negocio')
  if (negArg === null) throw new Error('Falta --negocio <id>')
  const businessId = Number(negArg)
  if (!Number.isInteger(businessId) || businessId <= 0) throw new Error(`--negocio inválido: ${negArg}`)
  if (PROHIBIDOS.has(businessId)) throw new Error(`--negocio ${businessId} está prohibido para este script`)
  const archivo = opt('--archivo') ?? 'scripts/data/cafeconbike-bioo.json'
  const rutaArchivo = isAbsolute(archivo) ? archivo : join(ROOT, archivo)
  if (!existsSync(rutaArchivo)) throw new Error(`No existe el archivo ${archivo}`)
  const modoArg = opt('--modo-venta') ?? 'service'
  if (modoArg !== 'service' && modoArg !== 'unit') throw new Error(`--modo-venta debe ser service o unit (llegó "${modoArg}")`)
  const modoVenta: ModoVenta = modoArg
  const filas = leerArchivo(rutaArchivo)

  const envFiles = loadEnv()
  const { prisma } = await import('../src/lib/prisma')
  console.log(`MODO: ${APLICAR ? 'APLICAR (escribe en la DB)' : 'SIMULACIÓN (no escribe nada)'} · negocio ${businessId} · DB ${process.env.DB_NAME ?? '?'} @ ${process.env.DB_HOST ?? '127.0.0.1'} · env: ${envFiles}`)
  console.log(`Archivo: ${archivo} (${filas.length} filas) · modo de venta de lo nuevo: ${modoVenta}`)
  try {
    const biz = await prisma.business.findUnique({ where: { id: businessId }, select: { id: true, name: true } })
    if (!biz) throw new Error(`No existe el negocio ${businessId}`)
    const llave = PERMITIDOS[businessId]
    const esPrueba = biz.name.startsWith('ZZ')
    if (llave === undefined && !esPrueba) throw new Error(`El negocio ${businessId} ("${biz.name}") no está permitido (55 o negocios de prueba "ZZ…")`)
    if (llave !== undefined && !normalizar(biz.name).replace(/ /g, '').includes(llave)) {
      throw new Error(`El negocio ${businessId} se llama "${biz.name}", no contiene "${llave}"; se aborta`)
    }
    console.log(`Negocio verificado: ${biz.id} = "${biz.name}"`)

    // ── 1. Categorías ─────────────────────────────────────────────────────────────────────────
    const cats = await prisma.category.findMany({ where: { business_id: businessId }, select: { id: true, name: true, sort_order: true } })
    const catPorNorm = new Map<string, number>()
    for (const c of cats) if (!catPorNorm.has(normalizar(c.name))) catPorNorm.set(normalizar(c.name), c.id)
    let orden = cats.reduce((m, c) => Math.max(m, c.sort_order), 0)
    const catsNuevas: { nombre: string; orden: number }[] = []
    for (const p of filas) {
      if (!p.vende) continue
      const n = normalizar(p.categoria)
      if (n === CATEGORIA_EXCLUIDA || catPorNorm.has(n) || catsNuevas.some(c => normalizar(c.nombre) === n)) continue
      catsNuevas.push({ nombre: p.categoria.trim(), orden: ++orden })
    }

    // ── 2. Productos ──────────────────────────────────────────────────────────────────────────
    // Todos los productos del negocio (también inactivos: uno desactivado a propósito no se vuelve a crear).
    const prods = await prisma.product.findMany({
      where: { business_id: businessId },
      select: { id: true, name: true, barcode: true, catalog_visibility: true, show_in_catalog: true, updated_at: true },
      orderBy: { id: 'asc' },
    })
    const prodPorNorm = new Map<string, (typeof prods)[number]>()
    for (const p of prods) if (!prodPorNorm.has(normalizar(p.name))) prodPorNorm.set(normalizar(p.name), p)
    const barcodes = new Set(prods.map(p => p.barcode).filter((b): b is string => !!b))

    const yaExistian: { fila: FilaBioo; id: number; name: string }[] = []
    const aCrear: { fila: FilaBioo; orden: number; barcode: string | null }[] = []
    const insumos = filas.filter(p => !p.vende)
    const avisos: string[] = []
    filas.forEach((fila, i) => {
      if (!fila.vende) return
      const ex = prodPorNorm.get(normalizar(fila.nombre)) ?? prodPorNorm.get(normalizar(fila.nombre_bioo))
      if (ex) { yaExistian.push({ fila, id: ex.id, name: ex.name }); return }
      if (normalizar(fila.categoria) === CATEGORIA_EXCLUIDA) { avisos.push(`"${fila.nombre}" vende=true en "${fila.categoria}": no se crea`); return }
      let barcode = fila.codigo_barras?.trim() || null
      if (barcode && barcodes.has(barcode)) { avisos.push(`"${fila.nombre}": el código ${barcode} ya lo usa otro producto; se crea sin código`); barcode = null }
      if (barcode) barcodes.add(barcode)
      aCrear.push({ fila, orden: i, barcode })
    })

    // ── 3. Cervezas ───────────────────────────────────────────────────────────────────────────
    const cervezasJson = new Set(filas.filter(p => p.es_cerveza).flatMap(p => [normalizar(p.nombre), normalizar(p.nombre_bioo)]))
    const motivoCerveza = (nombre: string): string | null => {
      const n = normalizar(nombre)
      if (cervezasJson.has(n)) return 'JSON es_cerveza'
      if (EXPRESION_CERVEZA.test(n)) return 'expresión'
      return null
    }
    const cervezasOcultar: Cerveza[] = []
    const cervezasYaOcultas: string[] = []
    for (const p of prods) {
      const motivo = motivoCerveza(p.name)
      if (!motivo) continue
      if (p.catalog_visibility === 'hidden') { cervezasYaOcultas.push(`${p.id} "${p.name}"`); continue }
      cervezasOcultar.push({ id: p.id, name: p.name, visibilidad: p.catalog_visibility, show_in_catalog: p.show_in_catalog, updated_at: p.updated_at, motivo })
    }
    const cervezasNuevas = aCrear.filter(c => motivoCerveza(c.fila.nombre))

    // ── 4. Reporte ────────────────────────────────────────────────────────────────────────────
    console.log(`\nCATEGORÍAS NUEVAS (${catsNuevas.length}):`)
    for (const c of catsNuevas) console.log(`  + ${c.orden}\t${c.nombre}`)
    console.log(`\nSE CREAN (${aCrear.length}) — ocultos en la web, visibles en el POS:`)
    console.log('  bioo_id\tcategoría\tnombre\tprecio USD')
    for (const c of aCrear) console.log(`  ${c.fila.bioo_id}\t${c.fila.categoria}\t${c.fila.nombre}\t${c.fila.precio_usd.toFixed(2)}${motivoCerveza(c.fila.nombre) ? '\t(cerveza)' : ''}`)
    console.log(`\nYA EXISTÍAN (${yaExistian.length}) — no se tocan (nombre, precio, visibilidad ni foto):`)
    for (const e of yaExistian) console.log(`  ${e.fila.bioo_id}\t${e.fila.nombre}\t→ producto ${e.id} "${e.name}"`)
    console.log(`\nCERVEZAS QUE SALEN DE LA WEB (${cervezasOcultar.length}) — siguen en el POS:`)
    for (const c of cervezasOcultar) console.log(`  ${c.id}\t${c.name}\t${c.visibilidad} → hidden\t(${c.motivo})`)
    if (cervezasYaOcultas.length) console.log(`  ya estaban ocultas (${cervezasYaOcultas.length}): ${cervezasYaOcultas.join(', ')}`)
    if (cervezasNuevas.length) console.log(`  nuevas que nacen ocultas (${cervezasNuevas.length}): ${cervezasNuevas.map(c => c.fila.nombre).join(', ')}`)
    console.log(`\nOMITIDAS — insumos de receta, vende=false (${insumos.length}):`)
    for (const p of insumos) console.log(`  ${p.bioo_id}\t${p.categoria}\t${p.nombre}`)
    if (avisos.length) console.log(`\nAVISOS (${avisos.length}):\n  ${avisos.join('\n  ')}`)
    console.log(`\nTOTALES (${APLICAR ? 'APLICAR' : 'SIMULACIÓN'}): categorías nuevas ${catsNuevas.length} · productos a crear ${aCrear.length} · ya existían ${yaExistian.length} · cervezas que salen de la web ${cervezasOcultar.length} · insumos omitidos ${insumos.length}`)

    if (!APLICAR) { console.log('\nNo se escribió nada. Para aplicar: repetir con --aplicar'); return }
    if (!catsNuevas.length && !aCrear.length && !cervezasOcultar.length) { console.log('\nNada que hacer: ya está migrado.'); return }

    // ActivityLog exige un usuario: el primer admin activo del negocio.
    const admin = await prisma.user.findFirst({ where: { business_id: businessId, role: 'admin', is_active: true }, orderBy: { id: 'asc' }, select: { id: true } })
    if (!admin) throw new Error(`El negocio ${businessId} no tiene un admin activo para firmar el registro de actividad`)

    // ── 5. Aplicar: todo o nada ───────────────────────────────────────────────────────────────
    const hecho = await prisma.$transaction(async tx => {
      const catIds: number[] = []
      for (const c of catsNuevas) {
        const row = await tx.category.create({ data: { business_id: businessId, name: c.nombre, sort_order: c.orden }, select: { id: true } })
        catPorNorm.set(normalizar(c.nombre), row.id); catIds.push(row.id)
      }
      const prodIds: number[] = []
      for (const c of aCrear) {
        const row = await tx.product.create({
          data: {
            business_id: businessId, category_id: catPorNorm.get(normalizar(c.fila.categoria)) ?? null, name: c.fila.nombre.trim(),
            barcode: c.barcode, sale_mode: modoVenta, product_type: 'simple', price_per_unit_usd: c.fila.precio_usd,
            catalog_visibility: 'hidden', show_in_catalog: false, available_in_pos: true, is_available: true, availability: 'in_stock',
            active: true, sort_order: c.orden,
          },
          select: { id: true },
        })
        prodIds.push(row.id)
      }
      for (const c of cervezasOcultar) {
        // Concurrencia optimista: solo si la visibilidad sigue como se leyó.
        const upd = await tx.product.updateMany({
          where: { id: c.id, business_id: businessId, catalog_visibility: c.visibilidad as 'visible' | 'on_request' },
          data: { catalog_visibility: 'hidden', show_in_catalog: false },
        })
        if (upd.count !== 1) throw new Error(`La visibilidad de ${c.id} "${c.name}" cambió durante la corrida; no se aplicó nada`)
      }
      const log = await tx.activityLog.create({
        data: {
          business_id: businessId, user_id: admin.id, action: 'cafe_migracion_bioo', model_type: 'Business', model_id: businessId,
          reason: `Migración BIOO (${archivo}): ${prodIds.length} productos ocultos en la web, ${catIds.length} categorías, ${cervezasOcultar.length} cervezas fuera de la web`,
          old_values: { cervezas: cervezasOcultar.map(c => ({ id: c.id, catalog_visibility: c.visibilidad, show_in_catalog: c.show_in_catalog })) },
          new_values: { productos_creados: prodIds, categorias_creadas: catIds, modo_venta: modoVenta },
        },
        select: { id: true },
      })
      return { catIds, prodIds, logId: log.id }
    }, { timeout: 180_000, maxWait: 20_000 })

    const sql = sqlInverso(businessId, hecho.prodIds, hecho.catIds, cervezasOcultar)
    const dir = join(ROOT, 'scripts', 'salida')
    const ruta = join(dir, `cafe-migracion-${businessId}-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`)
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(ruta, sql)
    } catch (e) {
      console.error(`No se pudo escribir el SQL inverso (${msg(e)}); cópialo de aquí:\n${sql}`)
    }
    console.log(`\nAPLICADO: ${hecho.prodIds.length} productos, ${hecho.catIds.length} categorías, ${cervezasOcultar.length} cervezas ocultas · ActivityLog ${hecho.logId}`)
    console.log(`SQL INVERSO: ${relative(ROOT, ruta)}`)
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(e => { console.error('ERROR:', msg(e)); process.exit(1) })
