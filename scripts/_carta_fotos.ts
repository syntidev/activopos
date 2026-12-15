// Descartable, para el VPS. Pone las fotos reales de una Carta (Café ConBike, negocio 55) en sus productos.
// Las fotos ya están en una carpeta del VPS; el nombre del archivo trae el plato y el precio:
//   "4 to Piso - REF 19.jpg", "Baconise - Doble Ref 12 y Triple Ref 16.jpg", "Diavola - menu.jpg"
// Empareja nombre de archivo ↔ products.name (lógica en scripts/_carta_fotos_match.ts, probada en
// tests/carta-fotos-match.test.ts). Por defecto SIMULA: solo escribe con --aplicar. Nunca cambia precios.
//
// Uso (desde /var/www/activopos):
//   export TS_NODE_COMPILER_OPTIONS='{"module":"commonjs","target":"es2020"}'
//   npx ts-node scripts/_carta_fotos.ts --negocio 55 --fotos /root/ccb_fotos_1x1             (simulación)
//   npx ts-node scripts/_carta_fotos.ts --negocio 55 --fotos /root/ccb_fotos_1x1 --aplicar   (escribe)
//
// Con --aplicar, por cada producto asignado:
//   - guarda storage/tenants/<negocio>/products/<uuid>.webp (WebP calidad 82, máx 900 px, sin agrandar)
//   - pone esa URL PRIMERA en products.images sin borrar las existentes
//   - imprime el SQL inverso exacto y los archivos creados
// Re-correrlo no duplica: el <uuid> sale del contenido de la foto + id del producto; si ya está en images, se salta.
import { readFileSync, readdirSync, existsSync, statSync } from 'fs'
import { writeFile, mkdir, unlink } from 'fs/promises'
import { join } from 'path'
import { createHash } from 'crypto'
import sharp from 'sharp'
import { emparejar, normalizar, type Asignacion, type ProductoCarta } from './_carta_fotos_match'

const ROOT = process.cwd()
// Negocios permitidos y un pedazo de su nombre (sin espacios ni acentos) como segunda llave.
// Para usarlo en otra Carta: agregar aquí su id y nombre.
const PERMITIDOS: Record<number, string> = { 55: 'conbike' }
const ANCHO_MAX = 900
const CALIDAD_WEBP = 82
const PESO_MAX = 15 * 1024 * 1024 // archivo de origen
const EXT = /\.(jpe?g|png|webp)$/i

const args = process.argv.slice(2)
const opt = (n: string): string | null => { const i = args.indexOf(n); return i >= 0 && i + 1 < args.length ? args[i + 1] : null }
const APLICAR = args.includes('--aplicar')

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const sqlStr = (s: string | null): string => (s === null ? 'NULL' : `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`)
const money = (n: number | null): string => (n === null ? '—' : n.toFixed(2))

function parseImages(raw: string | null): string[] {
  if (!raw || !raw.trim()) return []
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}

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

/** UUID estable (formato v8) a partir de la foto y el producto: re-correr no crea duplicados. */
function uuidEstable(foto: Buffer, productId: number): string {
  const h = createHash('sha256').update(foto).update(`:${productId}`).digest('hex')
  const v = `8${h.slice(13, 16)}`
  const r = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16) + h.slice(17, 20)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${v}-${r}-${h.slice(20, 32)}`
}

interface Reverso { id: number; original: string | null; archivo: string }

async function main(): Promise<void> {
  const negArg = opt('--negocio')
  if (negArg === null) throw new Error('Falta --negocio <id>')
  const businessId = Number(negArg)
  if (!Number.isInteger(businessId) || !(businessId in PERMITIDOS)) {
    throw new Error(`--negocio ${negArg} no está permitido (permitidos: ${Object.keys(PERMITIDOS).join(', ')})`)
  }
  const fotosDir = opt('--fotos')
  if (!fotosDir) throw new Error('Falta --fotos <carpeta>')
  if (!existsSync(fotosDir) || !statSync(fotosDir).isDirectory()) throw new Error(`La carpeta no existe: ${fotosDir}`)

  const envFiles = loadEnv()
  const { prisma } = await import('../src/lib/prisma')
  const destino = join(ROOT, 'storage', 'tenants', String(businessId), 'products')
  console.log(`MODO: ${APLICAR ? 'APLICAR (escribe archivos y DB)' : 'SIMULACIÓN (no escribe nada)'} · negocio ${businessId} · DB ${process.env.DB_NAME ?? '?'} @ ${process.env.DB_HOST ?? '127.0.0.1'} · env: ${envFiles}`)
  console.log(`Fotos: ${fotosDir} · Destino: ${destino}`)
  try {
    const biz = await prisma.business.findUnique({ where: { id: businessId }, select: { id: true, name: true } })
    if (!biz) throw new Error(`No existe el negocio ${businessId}`)
    if (!normalizar(biz.name).replace(/ /g, '').includes(PERMITIDOS[businessId])) {
      throw new Error(`El negocio ${businessId} se llama "${biz.name}", no contiene "${PERMITIDOS[businessId]}"; se aborta`)
    }
    console.log(`Negocio verificado: ${biz.id} = "${biz.name}"`)

    // Solo productos activos de ESTE negocio (los inactivos no reciben foto)
    const filas = await prisma.product.findMany({
      where: { business_id: businessId, active: true },
      select: { id: true, name: true, price_per_unit_usd: true, images: true },
      orderBy: { id: 'asc' },
    })
    const productos: ProductoCarta[] = filas.map(p => ({ id: p.id, name: p.name, price: p.price_per_unit_usd === null ? null : Number(p.price_per_unit_usd) }))
    const imagesDe = new Map<number, string | null>(filas.map(p => [p.id, p.images]))

    const archivos = readdirSync(fotosDir).filter(f => EXT.test(f) && statSync(join(fotosDir, f)).isFile()).sort((a, b) => a.localeCompare(b, 'es'))
    const ignorados = readdirSync(fotosDir).filter(f => !EXT.test(f))
    console.log(`Productos activos: ${productos.length} (con foto hoy: ${filas.filter(p => parseImages(p.images).length > 0).length}) · Archivos de imagen: ${archivos.length}${ignorados.length ? ` · ignorados (no jpg/png/webp): ${ignorados.join(', ')}` : ''}`)

    const { asignaciones, sinAsignar } = emparejar(archivos, productos)

    console.log('\nASIGNACIONES (archivo → producto):')
    console.log('archivo\t→\tid\tproducto\tcómo\tprecio BD\tprecio archivo\t¿difiere?')
    for (const a of asignaciones) {
      const como = a.motivo === 'similar' ? `similar ${a.similitud.toFixed(2)}` : a.motivo
      console.log(`${a.archivo}\t→\t${a.producto.id}\t${a.producto.name}\t${como}\t${money(a.producto.price)}\t${a.precioArchivo.map(n => n.toFixed(2)).join('/') || '—'}\t${a.precioDifiere ? 'DIFIERE' : ''}`)
    }
    const variantes = asignaciones.filter(a => a.motivo === 'variante')
    if (variantes.length) {
      const porArchivo = new Map<string, Asignacion[]>()
      for (const a of variantes) porArchivo.set(a.archivo, [...(porArchivo.get(a.archivo) ?? []), a])
      console.log('\nUN ARCHIVO → VARIOS PRODUCTOS (variantes separadas en la BD):')
      porArchivo.forEach((lista, archivo) => console.log(`  ${archivo} → ${lista.map(a => `${a.producto.id} "${a.producto.name}"`).join(' + ')}`))
    }
    console.log(`\nSIN ASIGNAR (${sinAsignar.length}):`)
    for (const s of sinAsignar) console.log(`  ${s.archivo}\t${s.motivo}`)

    const difieren = asignaciones.filter(a => a.precioDifiere)
    if (difieren.length) {
      console.log(`\nPRECIOS QUE DIFIEREN (${difieren.length}) — NO se cambian, solo aviso:`)
      for (const a of difieren) console.log(`  ${a.producto.id} "${a.producto.name}": BD ${money(a.producto.price)} · archivo ${a.precioArchivo.map(n => n.toFixed(2)).join('/')}`)
    }

    const reverso: Reverso[] = []
    const saltados: string[] = []
    const errores: string[] = []
    const cache = new Map<string, Buffer>() // archivo → webp ya convertido (variantes usan la misma foto)

    for (const a of asignaciones) {
      const ruta = join(fotosDir, a.archivo)
      const original = imagesDe.get(a.producto.id) ?? null
      const actuales = parseImages(original)
      try {
        const fuente = readFileSync(ruta)
        if (fuente.length === 0 || fuente.length > PESO_MAX) throw new Error('vacío o > 15 MB')
        const meta = await sharp(fuente).metadata()
        if (!meta.format || !['jpeg', 'png', 'webp'].includes(meta.format)) throw new Error('no es JPG/PNG/WebP')
        const nombre = `${uuidEstable(fuente, a.producto.id)}.webp`
        const url = `/storage/tenants/${businessId}/products/${nombre}`
        if (actuales.includes(url)) { saltados.push(`${a.producto.id} "${a.producto.name}": ya tiene esta foto (${url})`); continue }
        if (!APLICAR) { reverso.push({ id: a.producto.id, original, archivo: join(destino, nombre) }); continue }

        let webp = cache.get(a.archivo)
        if (!webp) {
          webp = await sharp(fuente).rotate().resize(ANCHO_MAX, ANCHO_MAX, { fit: 'inside', withoutEnlargement: true }).webp({ quality: CALIDAD_WEBP }).toBuffer()
          cache.set(a.archivo, webp)
        }
        await mkdir(destino, { recursive: true, mode: 0o755 })
        const archivoDestino = join(destino, nombre)
        await writeFile(archivoDestino, webp)
        // Concurrencia optimista: solo si images sigue igual que cuando se leyó
        const upd = await prisma.product.updateMany({
          where: { id: a.producto.id, business_id: businessId, images: original },
          data: { images: JSON.stringify([url, ...actuales]) },
        })
        if (upd.count !== 1) {
          await unlink(archivoDestino).catch(() => undefined)
          saltados.push(`${a.producto.id} "${a.producto.name}": images cambió durante la corrida; archivo revertido`)
          continue
        }
        imagesDe.set(a.producto.id, JSON.stringify([url, ...actuales]))
        reverso.push({ id: a.producto.id, original, archivo: archivoDestino })
        console.log(`HIZO ${a.producto.id} "${a.producto.name}" ← ${a.archivo} (${Math.round(webp.length / 1024)} KB)`)
      } catch (e) {
        errores.push(`${a.archivo} → ${a.producto.id}: ${msg(e)}`)
      }
    }

    console.log(`\nRESUMEN (${APLICAR ? 'APLICADO' : 'SIMULACIÓN'}): archivos ${archivos.length} · productos ${APLICAR ? 'con foto nueva' : 'que recibirían foto'}: ${reverso.length} · sin asignar: ${sinAsignar.length} · saltados: ${saltados.length} · errores: ${errores.length} · precios que difieren: ${difieren.length}`)
    if (saltados.length) console.log(`SALTADOS:\n  ${saltados.join('\n  ')}`)
    if (errores.length) console.log(`ERRORES:\n  ${errores.join('\n  ')}`)

    if (reverso.length) {
      console.log(`\nSQL INVERSO${APLICAR ? '' : ' (si aplicas; el valor de images es el de hoy)'}:`)
      for (const r of reverso) console.log(`UPDATE products SET images = ${sqlStr(r.original)} WHERE id = ${r.id} AND business_id = ${businessId};`)
      console.log(`\nArchivos ${APLICAR ? 'creados' : 'que se crearían'} (borrar también al revertir):`)
      console.log(`rm -f ${reverso.map(r => `'${r.archivo}'`).join(' ')}`)
    }
    if (!APLICAR) console.log('\nNo se escribió nada. Para aplicar: repetir con --aplicar')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch(e => { console.error('ERROR:', msg(e)); process.exit(1) })
