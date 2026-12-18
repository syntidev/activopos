import type { Metadata, Viewport } from 'next'
import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { ModoMesero } from '@/components/pos/mesero/ModoMesero'
import { permiteAccionesCuenta } from '@/lib/pos-modo-mesero'

export const metadata: Metadata = { title: 'Modo mesero' }

/** Tableta real (Android + Chrome): con el teclado abierto el alto útil de la página se achica de verdad (100dvh baja), así
 *  la pantalla se compacta sola (Mesero.module.css, `max-height: 520px`) y los resultados no quedan bajo el teclado. */
export const viewport: Viewport = { interactiveWidget: 'resizes-content' }

/** Modo mesero en tableta: toma pedidos y marcha a cocina sobre las cuentas del Modo Caja. Nunca cobra. */
export default async function MeseroPage() {
  const session = await getSession()
  if (!session) redirect('/login')
  const [business, { rate }] = await Promise.all([
    prisma.business.findUnique({ where: { id: session.businessId }, select: { name: true, settings: true } }),
    getActiveRate(session.businessId),
  ])
  return (
    <ModoMesero
      negocio={business?.name ?? ''}
      usuario={{ id: session.userId, nombre: session.name }}
      rateInicial={rate}
      shellPropio={session.role === 'mesero'}
      accionesCuenta={permiteAccionesCuenta(session.role, business?.settings)}
    />
  )
}
