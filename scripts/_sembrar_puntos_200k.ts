/**
 * Siembra los 7 puntos de hidratación del Gran Fondo VACÍOS, numerados 1–7: "Punto N", km 0, sin lugar y OCULTOS
 * (visible=false), sin marcas. Carlos completa lugar y km en el panel; no se inventan ubicaciones.
 * SIMULACIÓN por defecto; escribe solo con --aplicar. Idempotente: los números que ya existen no se tocan.
 *   npx ts-node -r ./scripts/register-paths.cjs --project tests/tsconfig.json scripts/_sembrar_puntos_200k.ts --business-id 33 [--slug onbike] [--aplicar]
 */
import 'dotenv/config'
import { prisma } from '@/lib/prisma'
import { getTenantPrisma } from '@/lib/prisma-tenant'
import { crearPunto } from '@/lib/evento-puntos'

const CANTIDAD = 7

/** Acepta "--nombre valor" y "--nombre=valor". */
const arg = (nombre: string): string | undefined => {
  const i = process.argv.findIndex(a => a === `--${nombre}` || a.startsWith(`--${nombre}=`))
  if (i < 0) return undefined
  return process.argv[i].includes('=') ? process.argv[i].slice(nombre.length + 3) : process.argv[i + 1]
}

async function main(): Promise<void> {
  const aplicar = process.argv.includes('--aplicar')
  const businessId = Number(arg('business-id'))
  const slug = arg('slug') ?? 'onbike'
  if (!Number.isInteger(businessId) || businessId <= 0) throw new Error('Uso: --business-id <número> [--slug onbike] [--aplicar]')

  const evento = await prisma.evento.findFirst({
    where:   { business_id: businessId, slug },
    include: { puntos: { select: { numero: true } } },
  })
  if (!evento) throw new Error(`El negocio ${businessId} no tiene el evento "${slug}"`)
  const hay = new Set(evento.puntos.map(p => p.numero))
  const faltan = Array.from({ length: CANTIDAD }, (_, i) => i + 1).filter(n => !hay.has(n))

  console.log(`Evento ${evento.id} "${evento.nombre}" (negocio ${businessId}). Puntos existentes: ${evento.puntos.length}`)
  console.log(`Puntos vacíos por crear: ${faltan.length ? faltan.map(n => `Punto ${n}`).join(', ') : 'ninguno'}`)
  if (!aplicar) return console.log('SIMULACIÓN: no se escribió nada. Repite con --aplicar.')

  await getTenantPrisma(businessId).$transaction(async tx => {
    for (const n of faltan) {
      await crearPunto(tx, businessId, evento.id, { numero: n, nombre: `Punto ${n}`, km: 0, lugar: '', servicios: [], visible: false })
    }
  })
  console.log('Hecho.')
}

main()
  .catch(err => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
