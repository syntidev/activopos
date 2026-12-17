import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { IDLE_DEFAULT } from '@/lib/tableta'
import { TabletaSesion } from '@/components/layout/TabletaSesion'
import { isImpersonating } from '@/lib/impersonation'
import { DashboardShell } from '@/components/layout/DashboardShell'
import { OperadorShell } from '@/components/layout/OperadorShell'
import { MeseroShell } from '@/components/layout/MeseroShell'
import { ImpersonationBanner } from '@/components/admin/ImpersonationBanner'
import { RateProvider } from '@/context/RateContext'
import { CajaProvider } from '@/context/CajaContext'
import { UnsavedChangesProvider } from '@/context/UnsavedChangesContext'
import { ConfirmProvider } from '@/context/ConfirmContext'
import type { ReactNode } from 'react'

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const session = await getSession()
  if (!session) redirect('/login')

  // Lote 4: sesión abierta con PIN en una tableta del local → cierre por inactividad y botón "Cambiar de usuario".
  const tablet = session.tabletId
    ? await prisma.restauranteTablet.findFirst({ where: { id: session.tabletId, business_id: session.businessId, revoked_at: null }, select: { idle_minutes: true } })
    : null
  if (session.tabletId && !tablet) redirect('/api/auth/tableta/salir') // tableta revocada: la sesión por PIN ya no sirve
  const tabletIdle = session.tabletId ? (tablet?.idle_minutes ?? IDLE_DEFAULT) : undefined

  // Rol restringido: shell mínimo, sin providers de caja/tasa ni sidebar del negocio.
  if (session.role === 'operador_reservas') {
    return <OperadorShell session={session}>{children}</OperadorShell>
  }

  // Rol restringido del módulo Restaurante: su propio shell mínimo (sin sidebar del negocio, sin caja ni tasa del POS).
  if (session.role === 'waiter') {
    return <MeseroShell session={session} tabletIdle={tabletIdle}>{children}</MeseroShell>
  }

  // Modo mesero en tableta: el mismo shell mínimo, con la pantalla a sangre. Solo entra a /mesero (middleware.ts).
  if (session.role === 'mesero') {
    return <MeseroShell session={session} variant="mesero" tabletIdle={tabletIdle}>{children}</MeseroShell>
  }

  if (session.role === 'kitchen') {
    return <MeseroShell session={session} variant="kitchen" tabletIdle={tabletIdle}>{children}</MeseroShell>
  }

  const impersonating = await isImpersonating()

  return (
    <>
      <ImpersonationBanner />
      {tabletIdle !== undefined && <TabletaSesion idleMinutes={tabletIdle} floating />}
      <RateProvider>
        <CajaProvider>
          <UnsavedChangesProvider>
            <ConfirmProvider>
              <DashboardShell session={session} isImpersonating={impersonating}>{children}</DashboardShell>
            </ConfirmProvider>
          </UnsavedChangesProvider>
        </CajaProvider>
      </RateProvider>
    </>
  )
}
