/**
 * Siembra del inventario de activos y de los prospectos 2026 del evento 200K.
 * Nada queda visible: los prospectos entran en `solicitud`, sin pagos ni activos.
 * SIMULACIÓN por defecto; escribe solo con --aplicar. Idempotente por nombre de activo y de empresa.
 *
 * Desde la raíz del proyecto:
 *   npx ts-node --project tests/tsconfig.json scripts/_sembrar_patrocinio_200k.ts --business-id 33 --logos <carpeta> [--aplicar] [--slug onbike]
 */
import 'dotenv/config'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { prisma } from '../src/lib/prisma'
import { MAX_LOGO_BYTES, borrarLogo, convertirLogo, guardarLogo } from '../src/lib/evento-logo'

interface Activo { nombre: string; ubicacion?: string; cupos?: number }

const WEB: Activo[] = [
  { nombre: 'Franja oficial de portada', ubicacion: 'portada_oficial' },
  { nombre: 'Franja de aliados en portada', ubicacion: 'portada_franja', cupos: 8 },
  { nombre: 'Pie del sitio', ubicacion: 'pie', cupos: 8 },
  { nombre: 'Muro de patrocinantes', ubicacion: 'pagina', cupos: 8 },
  { nombre: 'Cuadro en la página del kit', ubicacion: 'kit', cupos: 8 },
]

const FISICOS: Activo[] = [
  ...['Pecho (principal)', 'Espalda superior', 'Espalda inferior', 'Manga izquierda', 'Manga derecha',
    'Costado izquierdo', 'Costado derecho', 'Bolsillo trasero'].map(p => ({ nombre: `Maillot: ${p}` })),
  { nombre: 'Medias oficiales' },
  { nombre: 'Cinta de la medalla' },
  { nombre: 'Reverso de la medalla' },
  { nombre: 'Podio / backdrop de premiación' },
  { nombre: 'Arco de salida y meta' },
  { nombre: 'Cronometraje oficial' },
  ...[1, 2, 3, 4].map(n => ({ nombre: `Punto de hidratación ${n}` })),
  { nombre: 'Avituallamiento en meta' },
  { nombre: 'Oficial médico / ambulancia' },
  { nombre: 'Punto médico en ruta' },
  { nombre: 'Bolsa del kit' },
  { nombre: 'Volante en la bolsa del kit', cupos: 10 },
]

/** [archivo, empresa]. Lo que no está aquí (logos del organizador y variantes repetidas) se ignora. */
const PROSPECTOS: readonly (readonly [string, string])[] = [
  ['Best Value.png', 'Best Value'],
  ['Gerais Editable_Mesa de trabajo 1.png', 'Gerais'],
  ['Time Logo (1)_Artboard 3.png', 'Time by Gerais'],
  ['Logo Adidas.png', 'Adidas'],
  ['Logo Alicanto Group.png', 'Alicanto Group'],
  ['Logo Banco del Tesoro.png', 'Banco del Tesoro'],
  ['Logo Boli Puertos.png', 'Bolipuertos'],
  ['Logo Camimpeg.png', 'Camimpeg'],
  ['Logo Cardio Aguiar.png', 'Cardio Aguiar'],
  ['Logo Datalink.png', 'Datalink'],
  ['Logo Fina Arroz.png', 'Fina Arroz'],
  ['Logo Gatorade.png', 'Gatorade'],
  ['Logo Guaiqueries.png', 'Guaiqueríes'],
  ['Logo Guuao.png', 'Guuao'],
  ['Logo Inea.png', 'INEA'],
  ['Logo Instituto Clinico La Florida.png', 'Instituto Clínico La Florida'],
  ['Logo Insular Med.png', 'Insular Med'],
  ['Logo Inversiones Camarco.png', 'Inversiones Camarco'],
  ['Logo JAC.png', 'JAC'],
  ['LOGO LUMALAC ALTA RESOLUCION.png', 'Lumalac'],
  ['Logo Sambil Margarita.png', 'Sambil Margarita'],
  ['Logo Mercal.png', 'Mercal'],
  ['Logo Ministerio del Poder Popular de Industria y Comercio Nacional.png', 'Ministerio de Industria y Comercio Nacional'],
  ['Logo Multimarcas Sport.png', 'Multimarcas Sport'],
  ['Logo Nogarq.png', 'Nogarq'],
  ['Logo Norkut.png', 'Norkut'],
  ['Logo Pemon.png', 'Pemón'],
  ['Logo Roferca Motor-transparencia.png', 'Roferca Motor'],
  ['Logo SUDEASEG.png', 'SUDEASEG'],
  ['Pasteleria-Danubio.webp', 'Pastelería Danubio'],
  ['Tissot_Logo.svg.webp', 'Tissot'],
]

/** Acepta "--nombre valor" y "--nombre=valor". */
const arg = (nombre: string): string | undefined => {
  const i = process.argv.findIndex(a => a === `--${nombre}` || a.startsWith(`--${nombre}=`))
  if (i < 0) return undefined
  return process.argv[i].includes('=') ? process.argv[i].slice(nombre.length + 3) : process.argv[i + 1]
}

const clave = (texto: string): string => texto.trim().toLocaleLowerCase('es')

/** Logo convertido igual que en el panel; detiene la siembra si alguno falta o no sirve. */
async function leerLogo(carpeta: string, archivo: string): Promise<Buffer> {
  const bytes = await readFile(join(carpeta, archivo))
  if (bytes.length > MAX_LOGO_BYTES) throw new Error(`${archivo}: pesa más de 2 MB`)
  const webp = await convertirLogo(new Blob([bytes]), ['heif'])
  if (!webp) throw new Error(`${archivo}: no es una imagen PNG, JPG, WebP o AVIF legible`)
  return webp
}

async function main(): Promise<void> {
  const aplicar = process.argv.includes('--aplicar')
  const businessId = Number(arg('business-id'))
  const carpeta = arg('logos')
  const slug = arg('slug') ?? 'onbike'
  if (!Number.isInteger(businessId) || businessId <= 0 || !carpeta) {
    throw new Error('Uso: --business-id <número> --logos <carpeta> [--aplicar] [--slug onbike]')
  }

  const evento = await prisma.evento.findFirst({
    where:   { business_id: businessId, slug },
    include: { activos: { select: { nombre: true } }, patrocinios: { select: { empresa: true } } },
  })
  if (!evento) throw new Error(`El negocio ${businessId} no tiene un evento "${slug}"`)

  const hayActivo = new Set(evento.activos.map(a => clave(a.nombre)))
  const hayEmpresa = new Set(evento.patrocinios.map(p => clave(p.empresa)))
  const activos = [...WEB, ...FISICOS]
    .map((a, orden) => ({ ...a, orden }))
    .filter(a => !hayActivo.has(clave(a.nombre)))
  const prospectos = PROSPECTOS.filter(([, empresa]) => !hayEmpresa.has(clave(empresa)))
  const logos: Buffer[] = []
  for (const [archivo] of prospectos) logos.push(await leerLogo(carpeta, archivo))

  console.log(`Evento ${evento.id} "${evento.nombre}" (negocio ${businessId}).`)
  console.log(`Activos por crear: ${activos.length} (ya existen ${WEB.length + FISICOS.length - activos.length}).`)
  activos.forEach(a => console.log(`  + ${a.ubicacion ? 'web   ' : 'físico'} ${a.nombre} · cupos ${a.cupos ?? 1}`))
  console.log(`Prospectos por crear: ${prospectos.length} (ya existen ${PROSPECTOS.length - prospectos.length}).`)
  prospectos.forEach(([archivo, empresa]) => console.log(`  + ${empresa}  <-  ${archivo}`))

  if (!aplicar) {
    console.log('SIMULACIÓN: no se escribió nada. Repite con --aplicar.')
    return
  }

  const base = { business_id: businessId, evento_id: evento.id }
  const rutas: string[] = []
  try {
    for (const webp of logos) rutas.push(await guardarLogo(businessId, webp))
    await prisma.$transaction(async tx => {
      for (const a of activos) {
        await tx.activoPatrocinio.create({
          data: { ...base, tipo: a.ubicacion ? 'web' : 'fisico', nombre: a.nombre, ubicacion: a.ubicacion ?? null, precio_usd: 0, cupos: a.cupos ?? 1, orden: a.orden },
        })
      }
      for (let i = 0; i < prospectos.length; i++) {
        const [, empresa] = prospectos[i]
        await tx.patrocinio.create({
          data: { ...base, empresa, contacto_nombre: 'Por confirmar', telefono: '', estado: 'solicitud', modalidad: 'temporada', precio_usd: 0, logo_path: rutas[i] },
        })
      }
    }, { timeout: 60_000 })
  } catch (err) {
    await Promise.all(rutas.map(borrarLogo))
    throw err
  }

  const [porTipo, porEstado] = await Promise.all([
    prisma.activoPatrocinio.groupBy({ by: ['tipo'], where: base, _count: true }),
    prisma.patrocinio.groupBy({ by: ['estado'], where: base, _count: true }),
  ])
  console.log('Hecho. Ahora en el evento:')
  porTipo.forEach(f => console.log(`  activos ${f.tipo}: ${f._count}`))
  porEstado.forEach(f => console.log(`  patrocinios en ${f.estado}: ${f._count}`))
}

main()
  .catch(err => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
