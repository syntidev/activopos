/**
 * Paquetes del 200K y demostración visible con 10 prospectos de la siembra.
 * SIMULACIÓN por defecto; escribe solo con --aplicar. Idempotente: solo toca prospectos sin estrenar.
 * Se corre DESPUÉS de _sembrar_patrocinio_200k.ts, desde la raíz del proyecto:
 *   npx ts-node -r ./scripts/register-paths.cjs --project tests/tsconfig.json scripts/_demo_paquetes_200k.ts --business-id 33 [--aplicar] [--slug onbike]
 *   ... --revertir-demo [--aplicar]   quita la demo: solo lo pagado con método "DEMO"
 * Usa la misma lógica de cupos y pagos que el panel.
 */
import 'dotenv/config'
import { businessDateKey } from '@/lib/business-day'
import { prisma } from '@/lib/prisma'
import { getTenantPrisma, type TenantPrisma } from '@/lib/prisma-tenant'
import { registrarPago } from '@/lib/patrocinio-pagos'
import { TX_CON_BLOQUEO, activosDeNivel, exigirCupo, sincronizarActivos } from '@/lib/patrocinios'

const METODO = 'DEMO'
const REFERENCIA = 'DEMO-200K'
const TX = { ...TX_CON_BLOQUEO, timeout: 120_000 }

const OFICIAL = 'Franja oficial de portada'
const ALIADOS = 'Franja de aliados en portada'
const PIE = 'Pie del sitio'
const MURO = 'Muro de patrocinantes'
const KIT = 'Cuadro en la página del kit'

interface Paquete {
  nombre: string
  cupos: number
  tamano: 'grande' | 'mediano' | 'pequeno'
  temporada: number
  mensual?: number
  activos: string[]
}

const PAQUETES: Paquete[] = [
  { nombre: 'Patrocinador Oficial', cupos: 1, tamano: 'grande', temporada: 3000,
    activos: ['Maillot: Pecho (principal)', 'Arco de salida y meta', 'Podio / backdrop de premiación', OFICIAL, MURO, KIT] },
  { nombre: 'Aliado Maillot', cupos: 6, tamano: 'mediano', temporada: 1200, activos: [ALIADOS, MURO, PIE] },
  { nombre: 'Hidratación Oficial', cupos: 1, tamano: 'mediano', temporada: 1500,
    activos: [...[1, 2, 3, 4].map(n => `Punto de hidratación ${n}`), MURO, PIE] },
  { nombre: 'Premiación y Cronometraje', cupos: 1, tamano: 'mediano', temporada: 1200,
    activos: ['Cinta de la medalla', 'Reverso de la medalla', 'Cronometraje oficial', MURO] },
  { nombre: 'Kit Oficial', cupos: 1, tamano: 'mediano', temporada: 800, activos: ['Bolsa del kit', 'Medias oficiales', MURO, KIT] },
  { nombre: 'Salud Oficial', cupos: 1, tamano: 'mediano', temporada: 600,
    activos: ['Oficial médico / ambulancia', 'Punto médico en ruta', MURO] },
  { nombre: 'Vitrina Web', cupos: 8, tamano: 'pequeno', temporada: 600, mensual: 70, activos: [ALIADOS, MURO, KIT] },
  { nombre: 'Amigo del 200K', cupos: 10, tamano: 'pequeno', temporada: 150, mensual: 20, activos: [MURO, 'Volante en la bolsa del kit'] },
]

const PRECIOS_SUELTOS: Record<string, number> = {
  'Punto de hidratación 1': 350, 'Punto de hidratación 2': 350, 'Punto de hidratación 3': 350, 'Punto de hidratación 4': 350,
  'Avituallamiento en meta': 400, 'Maillot: Bolsillo trasero': 400,
}

/** [empresa, paquete, activo suelto sin costo en este trato]. */
const DEMO: readonly (readonly [string, string, string?])[] = [
  ['Banco del Tesoro', 'Patrocinador Oficial'],
  ['Sambil Margarita', 'Aliado Maillot', 'Maillot: Manga izquierda'],
  ['Roferca Motor', 'Aliado Maillot', 'Maillot: Manga derecha'],
  ['Datalink', 'Aliado Maillot', 'Maillot: Espalda superior'],
  ['Fina Arroz', 'Aliado Maillot', 'Maillot: Costado izquierdo'],
  ['Gatorade', 'Hidratación Oficial'],
  ['Tissot', 'Premiación y Cronometraje'],
  ['Multimarcas Sport', 'Kit Oficial'],
  ['Instituto Clínico La Florida', 'Salud Oficial'],
  ['Pastelería Danubio', 'Amigo del 200K'],
]

/** Acepta "--nombre valor" y "--nombre=valor". */
const arg = (nombre: string): string | undefined => {
  const i = process.argv.findIndex(a => a === `--${nombre}` || a.startsWith(`--${nombre}=`))
  if (i < 0) return undefined
  return process.argv[i].includes('=') ? process.argv[i].slice(nombre.length + 3) : process.argv[i + 1]
}

/** Cupos que un activo web necesita para que se puedan vender todos los paquetes que lo incluyen. */
const necesarios = (activo: string): number => PAQUETES.filter(p => p.activos.includes(activo)).reduce((n, p) => n + p.cupos, 0)

const cargarEvento = (businessId: number, slug: string) => prisma.evento.findFirst({
  where:   { business_id: businessId, slug },
  include: {
    activos:     true,
    niveles:     { select: { nombre: true } },
    patrocinios: { include: { activos: { select: { id: true } }, cuotas: { include: { pagos: { select: { metodo: true } } } } } },
  },
})
type Evento = NonNullable<Awaited<ReturnType<typeof cargarEvento>>>
type Fila = Evento['patrocinios'][number]
type Tx = Parameters<Parameters<TenantPrisma['$transaction']>[0]>[0]

/** Prospecto tal como lo dejó la siembra: se puede estrenar y luego devolver igual. */
const sinEstrenar = (p: Fila): boolean =>
  p.estado === 'solicitud' && p.nivel_id === null && p.activos.length === 0 && p.cuotas.length === 0 && Number(p.precio_usd) === 0
const metodos = (p: Fila): string[] => p.cuotas.flatMap(c => c.pagos.map(g => g.metodo))

/** Paquete, activo suelto, aprobación y pago completo, con las reglas del panel. */
async function estrenar(tx: Tx, evento: Evento, patrocinioId: number, paquete: string, suelto: string | undefined): Promise<void> {
  const businessId = evento.business_id
  const nivel = await tx.patrocinioNivel.findFirstOrThrow({ where: { evento_id: evento.id, nombre: paquete } })
  const monto = Number(nivel.precio_temporada_usd)
  await tx.patrocinio.update({ where: { id: patrocinioId }, data: { nivel_id: nivel.id, modalidad: 'temporada', precio_usd: monto } })
  const delPaquete = await activosDeNivel(tx, evento.id, nivel.id)
  await sincronizarActivos(tx, businessId, patrocinioId, delPaquete)
  const extra = suelto ? evento.activos.find(a => a.nombre === suelto)!.id : null
  if (extra) await tx.patrocinioActivo.create({ data: { business_id: businessId, patrocinio_id: patrocinioId, activo_id: extra, suelto: true } })

  await exigirCupo(tx, evento.id, nivel.id, extra ? [...delPaquete, extra] : delPaquete)
  await tx.patrocinio.update({ where: { id: patrocinioId }, data: { estado: 'pendiente_pago' } })
  await registrarPago(tx, {
    businessId, evento, patrocinioId,
    pago: { monto, metodo: METODO, referencia: REFERENCIA, fecha: businessDateKey() },
  })
}

async function aplicarDemo(evento: Evento, aplicar: boolean): Promise<void> {
  const porNombre = new Map(evento.patrocinios.map(p => [p.empresa, p]))
  const faltan = [
    ...DEMO.filter(([empresa]) => !porNombre.has(empresa)).map(([empresa]) => empresa),
    ...[...PAQUETES.flatMap(p => p.activos), ...DEMO.flatMap(d => (d[2] ? [d[2]] : []))]
      .filter(n => !evento.activos.some(a => a.nombre === n)),
  ]
  if (faltan.length) throw new Error(`Falta correr la siembra. No encuentro: ${Array.from(new Set(faltan)).join(', ')}`)

  const hayNivel = new Set(evento.niveles.map(n => n.nombre))
  const paquetes = PAQUETES.filter(p => !hayNivel.has(p.nombre))
  const precios = evento.activos.filter(a => PRECIOS_SUELTOS[a.nombre] !== undefined && Number(a.precio_usd) === 0)
  const cupos = evento.activos.filter(a => a.tipo === 'web' && necesarios(a.nombre) > a.cupos)
  const nuevos = DEMO.filter(([empresa]) => sinEstrenar(porNombre.get(empresa)!))

  console.log(`Paquetes por crear: ${paquetes.length} · precios sueltos por poner (solo los que están en 0): ${precios.length}`)
  cupos.forEach(a => console.log(`  Se suben los cupos de "${a.nombre}": ${a.cupos} → ${necesarios(a.nombre)}`))
  console.log(`Patrocinantes que quedan VISIBLES en el sitio: ${nuevos.length}`)
  nuevos.forEach(([empresa, paquete, suelto]) => console.log(`  + ${empresa} · ${paquete}${suelto ? ` + ${suelto} (sin costo)` : ''}`))
  DEMO.filter(([empresa]) => !sinEstrenar(porNombre.get(empresa)!) && !metodos(porNombre.get(empresa)!).includes(METODO))
    .forEach(([empresa]) => console.log(`  OJO: ${empresa} ya tiene datos que no son de la demo: no se toca.`))
  if (!aplicar) return console.log('SIMULACIÓN: no se escribió nada. Repite con --aplicar.')

  const db = getTenantPrisma(evento.business_id)
  const base = { business_id: evento.business_id, evento_id: evento.id }
  await db.$transaction(async tx => {
    for (const a of precios) await tx.activoPatrocinio.update({ where: { id: a.id }, data: { precio_usd: PRECIOS_SUELTOS[a.nombre] } })
    for (const a of cupos) await tx.activoPatrocinio.update({ where: { id: a.id }, data: { cupos: necesarios(a.nombre) } })
    for (const p of paquetes) {
      const nivel = await tx.patrocinioNivel.create({
        data: { ...base, nombre: p.nombre, cupos_max: p.cupos, tamano: p.tamano, precio_temporada_usd: p.temporada, precio_mensual_usd: p.mensual ?? null, orden: PAQUETES.indexOf(p) },
      })
      await tx.patrocinioNivelActivo.createMany({
        data: p.activos.map(n => ({ business_id: base.business_id, nivel_id: nivel.id, activo_id: evento.activos.find(a => a.nombre === n)!.id })),
      })
    }
    for (const [empresa, paquete, suelto] of nuevos) await estrenar(tx, evento, porNombre.get(empresa)!.id, paquete, suelto)
  }, TX)
  console.log('Hecho.')
}

/** Devuelve a prospecto lo que solo tiene pagos de la demo. No toca paquetes ni activos. */
async function revertirDemo(evento: Evento, aplicar: boolean): Promise<void> {
  const deDemo = evento.patrocinios.filter(p => metodos(p).includes(METODO))
  const quitar = deDemo.filter(p => metodos(p).every(m => m === METODO))
  deDemo.filter(p => !quitar.includes(p))
    .forEach(p => console.log(`  OJO: ${p.empresa} tiene también pagos que no son DEMO: no se toca. Anula el pago DEMO en el panel.`))
  console.log(`Vuelven a "solicitud" (invisibles): ${quitar.length}`)
  quitar.forEach(p => console.log(`  - ${p.empresa}`))
  if (!aplicar) return console.log('SIMULACIÓN: no se escribió nada. Repite con --aplicar.')

  const ids = quitar.map(p => p.id)
  await getTenantPrisma(evento.business_id).$transaction(async tx => {
    // Los pagos caen con su cuota.
    await tx.patrocinioCuota.deleteMany({ where: { patrocinio_id: { in: ids } } })
    await tx.patrocinioActivo.deleteMany({ where: { patrocinio_id: { in: ids } } })
    await tx.patrocinio.updateMany({
      where: { id: { in: ids } },
      data:  { estado: 'solicitud', nivel_id: null, precio_usd: 0, modalidad: 'temporada', vigente_desde: null, vigente_hasta: null },
    })
  }, TX)
  console.log('Demo revertida.')
}

async function main(): Promise<void> {
  const aplicar = process.argv.includes('--aplicar')
  const businessId = Number(arg('business-id'))
  const slug = arg('slug') ?? 'onbike'
  if (!Number.isInteger(businessId) || businessId <= 0) {
    throw new Error('Uso: --business-id <número> [--aplicar] [--revertir-demo] [--slug onbike]')
  }
  const evento = await cargarEvento(businessId, slug)
  if (!evento) throw new Error(`El negocio ${businessId} no tiene el evento "${slug}"`)
  console.log(`Evento ${evento.id} "${evento.nombre}" (negocio ${businessId}).`)

  if (process.argv.includes('--revertir-demo')) return revertirDemo(evento, aplicar)
  return aplicarDemo(evento, aplicar)
}

main()
  .catch(err => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
