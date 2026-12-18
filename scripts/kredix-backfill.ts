/**
 * Backfill del puente Kredix: ventas PAGADAS con productos que llevan serial que nunca se enviaron a Kredix (p. ej. las de antes del
 * puente, o las cobradas desde Pedidos). Las encola como `contado` SIN seriales: Kredix las deja «pendientes de serial».
 * Dry-run por defecto (solo lista). --ejecutar encola; el envío lo hace el cron (o «Reintentar» en Configuración › Integraciones › Kredix).
 * Las ventas sin cliente, o con un cliente sin cédula ni teléfono, se listan APARTE para resolverlas a mano (asignar cliente y reencolar).
 *
 *   TS_NODE_PROJECT=scripts/tsconfig.kredix.json npx ts-node -r tsconfig-paths/register scripts/kredix-backfill.ts --business=33 --desde=2026-12-01
 *   TS_NODE_PROJECT=scripts/tsconfig.kredix.json npx ts-node -r tsconfig-paths/register scripts/kredix-backfill.ts --business=33 --desde=2026-12-01 --ejecutar
 */
import './_kredix-env'
import { prisma } from '../src/lib/prisma'
import { fromBound, businessDateKey } from '../src/lib/business-day'
import { readKredixSettings } from '../src/lib/kredix/config'
import { encolarVentaKredixTx, type KredixPlan } from '../src/lib/kredix/cobro'

const arg = (k: string): string | undefined => process.argv.find(a => a.startsWith(`--${k}=`))?.split('=')[1]

async function main(): Promise<void> {
  const businessId = Number(arg('business'))
  const desde = arg('desde') ?? ''
  if (!Number.isInteger(businessId) || businessId <= 0) throw new Error('Falta --business=N')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error('Falta --desde=YYYY-MM-DD')
  const ejecutar = process.argv.includes('--ejecutar')

  const b = await prisma.business.findUnique({ where: { id: businessId }, select: { name: true, kredix_enabled: true, settings: true } })
  if (!b) throw new Error(`Negocio ${businessId} no existe`)
  if (!b.kredix_enabled) throw new Error('El negocio no tiene el puente Kredix activo (scripts/activar-kredix.ts).')

  const ventas = await prisma.sale.findMany({
    where: {
      business_id: businessId, status: { in: ['paid', 'partial_return'] }, sold_at: { gte: fromBound(desde) },
      items: { some: { product: { lleva_serial: true } } },
      kredix_envios: { none: { tipo: 'venta' } },
    },
    orderBy: { id: 'asc' },
    select: {
      id: true, ticket_number: true, rate_used: true, total_usd: true, sold_at: true, created_at: true,
      cashier: { select: { name: true } },
      client: { select: { id: true, name: true, phone: true, cedula: true, kredix_cliente_id: true } },
      items: { select: { id: true, product_id: true, product_name: true, quantity: true, subtotal_usd: true, product: { select: { lleva_serial: true } } }, orderBy: { id: 'asc' } },
    },
  })
  const conCliente = ventas.filter(v => v.client && (v.client.kredix_cliente_id !== null || v.client.cedula?.trim() || v.client.phone?.trim()))
  const sinCliente = ventas.filter(v => !conCliente.includes(v))

  console.log(`Negocio ${businessId} «${b.name}» · desde ${desde} · ${ventas.length} venta(s) con serial sin enviar`)
  console.log(`\nSe encolarían como contado (${conCliente.length}):`)
  for (const v of conCliente) console.log(`  #${v.id} ${v.ticket_number} · ${v.client!.name} · $${Number(v.total_usd).toFixed(2)}`)
  console.log(`\nResolver a mano: sin cliente o sin cédula/teléfono (${sinCliente.length}):`)
  for (const v of sinCliente) console.log(`  #${v.id} ${v.ticket_number} · ${v.client?.name ?? '(sin cliente)'} · $${Number(v.total_usd).toFixed(2)}`)

  if (!ejecutar) { console.log('\n[dry-run] Nada cambió. Repite con --ejecutar para encolar.'); return }
  const settings = readKredixSettings(b.settings)
  let n = 0
  for (const v of conCliente) {
    // Casilla por línea = default del producto (sin seriales: quedan pendientes en Kredix). Cantidad no entera → sin serial.
    const plan: KredixPlan = {
      settings, usaCredito: false, kredixMethodIds: new Set(), credito: null, aprender: [], reglas: null,
      lineas: v.items.map(i => ({ lleva: i.product.lleva_serial && Number.isInteger(Number(i.quantity)), seriales: [] })),
      client: v.client!,
    }
    await prisma.$transaction(tx => encolarVentaKredixTx(tx, businessId, plan, {
      saleId: v.id, ticket: v.ticket_number, cajero: v.cashier.name, rate: Number(v.rate_used), totalUsd: Number(v.total_usd),
      items: v.items.map(i => ({ id: i.id, product_id: i.product_id, product_name: i.product_name, quantity: Number(i.quantity), subtotal_usd: Number(i.subtotal_usd) })),
      payments: [], fecha: businessDateKey(v.sold_at ?? v.created_at),
    }))
    n++
  }
  console.log(`\nEncoladas ${n}. Las envía el cron de reintentos (o «Reintentar» en Configuración › Integraciones › Kredix).`)
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 }).finally(() => prisma.$disconnect())
