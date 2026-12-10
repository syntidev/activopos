/**
 * Siembra del evento 200K en la tabla Evento y encendido del módulo para el negocio.
 * SIMULACIÓN por defecto; escribe solo con --aplicar. Idempotente: si el evento ya existe no pisa sus datos.
 *
 *   npx ts-node --project tests/tsconfig.json scripts/_sembrar_evento_200k.ts [--aplicar] [--slug=onbike] [--fecha=2027-09-08]
 *
 * --fecha hace falta si la fecha de la config del kit no trae año (ej. "8 de septiembre").
 */
import 'dotenv/config'
import { prisma } from '../src/lib/prisma'
import { parseKitConfig } from '../src/lib/kit-config'
import { keyFecha, parseFechaEvento } from '../src/lib/patrocinios-reglas'

const arg = (nombre: string): string | undefined =>
  process.argv.find(a => a.startsWith(`--${nombre}=`))?.slice(nombre.length + 3)

async function main(): Promise<void> {
  const aplicar = process.argv.includes('--aplicar')
  const slug = arg('slug') ?? 'onbike'
  const business = await prisma.business.findFirst({
    where:  { catalog_slug: slug },
    select: { id: true, name: true, phone: true, kit200k_config: true, evento_enabled: true },
  })
  if (!business) throw new Error(`No hay negocio con catalog_slug "${slug}"`)

  const existente = await prisma.evento.findFirst({ where: { business_id: business.id, slug } })
  const config = parseKitConfig(business.kit200k_config)
  const fecha = arg('fecha') ?? parseFechaEvento(config.fecha_texto)
  if (!existente && (!fecha || Number.isNaN(keyFecha(fecha).getTime()))) {
    throw new Error(`No pude leer la fecha de "${config.fecha_texto}". Repite con --fecha=AAAA-MM-DD`)
  }

  console.log(`Negocio ${business.id} (${business.name}). Módulo evento: ${business.evento_enabled ? 'ya encendido' : 'se enciende'}.`)
  const datos = existente ? null : {
    business_id:       business.id,
    slug,
    nombre:            config.nombre_evento || business.name,
    edicion:           Number(fecha!.slice(0, 4)),
    fecha_evento:      keyFecha(fecha!),
    tema:              'clasico' as const,
    whatsapp_contacto: business.phone?.replace(/[^\d+]/g, '') || null,
  }
  console.log(existente ? `El evento ya existe (id ${existente.id}): no se toca.` : `Evento a crear: ${JSON.stringify(datos)}`)

  if (!aplicar) {
    console.log('SIMULACIÓN: no se escribió nada. Repite con --aplicar.')
    return
  }
  await prisma.$transaction([
    prisma.business.update({ where: { id: business.id }, data: { evento_enabled: true } }),
    ...(datos ? [prisma.evento.create({ data: datos })] : []),
  ])
  console.log('Hecho.')
}

main()
  .catch(err => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
