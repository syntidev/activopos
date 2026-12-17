import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { puedeEntrarMesero, readModoMesero } from '@/lib/pos-modo-mesero'

/**
 * Puerta del lado servidor de /mesero: sin el Modo mesero activo (Configuración › General › Punto de venta, sobre el Modo
 * Caja) la ruta no existe (404). Esconder el link del menú no basta: alguien podría escribir la URL a mano.
 * Entran admin, cajero y el rol `mesero` (que no entra a nada más: middleware.ts).
 */
export default async function MeseroLayout({ children }: { children: ReactNode }) {
  const session = await getSession()
  if (!session || !puedeEntrarMesero(session.role)) notFound()
  const business = await prisma.business.findUnique({ where: { id: session.businessId }, select: { settings: true } })
  if (!readModoMesero(business?.settings)) notFound()
  return <>{children}</>
}
