import { redirect } from 'next/navigation'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getTenantPrisma } from '@/lib/prisma-tenant'
import { PLAN_LIMITS, type PlanTier } from '@/lib/plan-limits'
import { loadSalon } from '@/lib/restaurante-server'
import { rsFontClasses } from '../restaurante/scope'
import { ConfiguracionView } from './ConfiguracionView'
import { IDS_VIEJOS } from './secciones'

export const metadata = {
  title: 'Configuración — ActivoPOS',
}

interface ConfiguracionPageProps {
  /** ?tab=<sección> abre esa sección (secciones.ts). Ids del menú anterior (general, empresa, usuarios…) redirigen al nuevo. */
  searchParams?: { tab?: string; sec?: string }
}

/** Secciones de Configurar › Restaurante a las que se puede entrar con ?sec= (solo valores de esta lista). */
const SECTIONS = ['salon', 'modificadores', 'puntos', 'categorias'] as const

export default async function ConfiguracionPage({ searchParams }: ConfiguracionPageProps) {
  const session = await getSession()

  if (!session) {
    redirect('/login')
  }

  if (session.role === 'cashier') {
    redirect('/escritorio')
  }

  // Enlaces y marcadores del menú anterior: la URL queda con el id nuevo (recargar y compartir abren la sección correcta).
  const viejo = searchParams?.tab ? IDS_VIEJOS[searchParams.tab] : undefined
  if (viejo) redirect(`/configuracion?tab=${viejo}`)

  // Gate de plan (mismo mecanismo que access_theme) — se resuelve acá, server
  // side, para que la pestaña de Configuración ni se muestre sin el flag, en
  // vez de mostrarla y bloquear recién al guardar.
  const business = await prisma.business.findUnique({
    where:  { id: session.businessId },
    select: { catalog_plan: true, reservas_enabled: true, catalog_template: true, restaurante_enabled: true, evento_enabled: true, kredix_enabled: true },
  })
  const plan = (business?.catalog_plan as PlanTier | null) ?? 'gratis'
  const landingSectionsEnabled = PLAN_LIMITS[plan]?.landing_sections ?? false

  // Pestaña Restaurante: solo existe con el flag del negocio. Sin él no se carga nada del módulo.
  const restauranteEnabled = business?.restaurante_enabled === true
  const salon = restauranteEnabled ? await loadSalon(getTenantPrisma(session.businessId)) : null

  return (
    <ConfiguracionView
      session={session}
      landingSectionsEnabled={landingSectionsEnabled}
      identidadEnabled={PLAN_LIMITS[plan]?.catalog ?? false}
      kitEnabled={business?.reservas_enabled ?? false}
      isCarta={business?.catalog_template === 'carta'}
      // Solo admin: mismo criterio que requireEventoAccess en las APIs.
      eventoEnabled={business?.evento_enabled === true && (session.role === 'admin' || session.role === 'super_admin')}
      restauranteEnabled={restauranteEnabled}
      // Puente Kredix: solo con el flag del negocio (lo enciende el equipo) y solo admin (page.tsx ya redirige al cajero).
      kredixEnabled={business?.kredix_enabled === true}
      salon={salon}
      restauranteFontClass={restauranteEnabled ? rsFontClasses : ''}
      initialSection={SECTIONS.find(x => x === searchParams?.sec)}
    />
  )
}
