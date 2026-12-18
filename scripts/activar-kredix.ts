/**
 * Activa (o desactiva) el puente Kredix para UN negocio. Única forma autorizada de prender el flag: ninguna API del tenant lo escribe.
 * Dry-run por defecto: muestra lo que haría. Con --ejecutar, en una transacción:
 *   - Business.kredix_enabled = true
 *   - crea el método de pago de sistema «Crédito Kredix» (type=other, USD, is_kredix=1) si no existe; si existe, lo reactiva.
 * --desactivar apaga el flag (no borra el método ni los envíos; el método deja de verse porque el flag está apagado).
 *
 * Uso (VPS, desde /var/www/activopos):
 *   TS_NODE_PROJECT=scripts/tsconfig.kredix.json npx ts-node -r tsconfig-paths/register scripts/activar-kredix.ts --business=33
 *   TS_NODE_PROJECT=scripts/tsconfig.kredix.json npx ts-node -r tsconfig-paths/register scripts/activar-kredix.ts --business=33 --ejecutar
 */
import './_kredix-env'
import { prisma } from '../src/lib/prisma'

const arg = (k: string): string | undefined => process.argv.find(a => a.startsWith(`--${k}=`))?.split('=')[1]
const flag = (k: string): boolean => process.argv.includes(`--${k}`)

async function main(): Promise<void> {
  const businessId = Number(arg('business'))
  if (!Number.isInteger(businessId) || businessId <= 0) throw new Error('Falta --business=N')
  const ejecutar = flag('ejecutar')
  const desactivar = flag('desactivar')

  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { id: true, name: true, kredix_enabled: true } })
  if (!b) throw new Error(`Negocio ${businessId} no existe`)
  const metodo = await prisma.paymentMethod.findFirst({ where: { business_id: businessId, is_kredix: true }, select: { id: true, name: true, is_active: true } })
  const env = Boolean(process.env.KREDIX_BASE_URL && process.env.KREDIX_HMAC_SECRET)

  console.log(`Negocio ${b.id} «${b.name}» · kredix_enabled=${b.kredix_enabled ? 1 : 0}`)
  console.log(`Método Crédito Kredix: ${metodo ? `#${metodo.id} «${metodo.name}» activo=${metodo.is_active ? 1 : 0}` : 'no existe'}`)
  console.log(`Entorno: KREDIX_BASE_URL/KREDIX_HMAC_SECRET ${env ? 'definidos' : 'FALTAN (el módulo se verá «sin conectar»)'}; KREDIX_CRON_SECRET ${process.env.KREDIX_CRON_SECRET ? 'definido' : 'FALTA (sin reintentos por cron)'}`)

  if (desactivar) {
    console.log(ejecutar ? 'Apagando el flag…' : '[dry-run] Apagaría kredix_enabled.')
    if (ejecutar) await prisma.business.update({ where: { id: businessId }, data: { kredix_enabled: false } })
  } else {
    console.log(ejecutar ? 'Activando…' : `[dry-run] Pondría kredix_enabled=1 y ${metodo ? (metodo.is_active ? 'dejaría el método como está' : 'reactivaría el método') : 'crearía el método «Crédito Kredix»'}.`)
    if (ejecutar) {
      await prisma.$transaction(async tx => {
        await tx.business.update({ where: { id: businessId }, data: { kredix_enabled: true } })
        if (metodo) {
          if (!metodo.is_active) await tx.paymentMethod.update({ where: { id: metodo.id }, data: { is_active: true } })
        } else {
          const ultimo = await tx.paymentMethod.aggregate({ where: { business_id: businessId }, _max: { sort_order: true } })
          await tx.paymentMethod.create({
            data: { business_id: businessId, name: 'Crédito Kredix', type: 'other', currency: 'USD', is_active: true, is_financing: false, is_kredix: true, sort_order: (ultimo._max.sort_order ?? 0) + 1 },
          })
        }
      })
    }
  }
  if (ejecutar) {
    const fin = await prisma.business.findUnique({ where: { id: businessId }, select: { kredix_enabled: true } })
    console.log(`Listo · kredix_enabled=${fin?.kredix_enabled ? 1 : 0}`)
  } else {
    console.log('Nada cambió. Repite con --ejecutar para aplicar.')
  }
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 }).finally(() => prisma.$disconnect())
