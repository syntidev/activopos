import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { ModoMesero } from '@/components/pos/mesero/ModoMesero'

export const metadata: Metadata = { title: 'Modo mesero' }

/** Modo mesero en tableta: toma pedidos y marcha a cocina sobre las cuentas del Modo Caja. Nunca cobra. */
export default async function MeseroPage() {
  const session = await getSession()
  if (!session) redirect('/login')
  const [business, { rate }] = await Promise.all([
    prisma.business.findUnique({ where: { id: session.businessId }, select: { name: true } }),
    getActiveRate(session.businessId),
  ])
  return (
    <ModoMesero
      negocio={business?.name ?? ''}
      usuario={{ id: session.userId, nombre: session.name }}
      rateInicial={rate}
      shellPropio={session.role === 'mesero'}
    />
  )
}
