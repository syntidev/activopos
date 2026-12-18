import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { PLAN_LIMITS, PLAN_DISPLAY, type PlanTier } from '@/lib/plan-limits'
import { planDenied } from '@/lib/plan-guard'
import { ENTITLEMENT_SELECT, canUse, canUseRestaurante, entitlementDeniedReason, entitlementsOf, hasEntitlement, parseAddons, type PreferenceModuleKey } from '@/lib/entitlements'
import { readModoMesero } from '@/lib/pos-modo-mesero'
import { readModoCuentas } from '@/lib/pos-modo-cuentas'

const ALLOWED_MODULES = [
  'pos', 'inventory', 'caja', 'pedidos', 'catalog',
  'finanzas', 'reportes', 'analytics', 'kds', 'delivery', 'suppliers',
] as const
// 'restaurante' NO es un módulo de esta lista: es un derecho (PLAN_LIMITS.restaurante, ver GET → entitlements) y su preferencia será
// Business.restaurante_enabled (feat/restaurante). Enviarlo aquí responde 400 y nunca entra a modules_enabled.

// core modules are always active — matches TabModulos.tsx alwaysOn:true.
// Todo lo demás (caja, pedidos, catalog, finanzas, reportes, analytics) es
// desactivable; forzarlos aquí pisaba el toggle del usuario en cada guardado.
const CORE_MODULES = ['pos', 'inventory'] as const

const modulesSchema = z.object({
  modules: z.array(z.enum(ALLOWED_MODULES)).min(1),
})

// P1 seguridad 2026-10-05 (auditoría CLI-C): catalog/finanzas/analytics/suppliers
// solo tenían gate de plan en el cliente (TabModulos.tsx requiresPlan), nunca
// server-side -- un admin en plan gratis podía activarlos llamando esta API
// directo. Mismo patrón que /api/config/theme (checkPlanLimit + planDenied),
// pero SIN llamar checkPlanLimit dentro de un loop (N+1 que .doc/AGENTS.md
// prohíbe explícitamente): se lee el negocio UNA vez acá y se evalúan los 4
// flags de PLAN_LIMITS ya resueltos, en vez de 4 llamadas que cada una vuelve
// a consultar la DB.
const GATED_MODULES = ['catalog', 'finanzas', 'analytics', 'suppliers'] as const
// Módulos con derecho propio (plan O add-on de un plan pago) cuya preferencia vive en modules_enabled: hoy 'kds' (Planes v2).
const ENTITLED_MODULES = ['kds'] as const satisfies readonly PreferenceModuleKey[]
const GATE_MESSAGE: Record<typeof GATED_MODULES[number], string> = {
  catalog:   `El catálogo digital requiere plan ${PLAN_DISPLAY.negocio_activo}.`,
  finanzas:  `El módulo de finanzas requiere plan ${PLAN_DISPLAY.negocio_activo}.`,
  analytics: `Pulso del Negocio requiere plan ${PLAN_DISPLAY.negocio_activo}.`,
  suppliers: `El módulo de proveedores requiere plan ${PLAN_DISPLAY.negocio_activo}.`,
}

/* ── PATCH /api/config/business/modules — update enabled modules ── */

export async function PATCH(req: NextRequest) {
  const session = await getSession()
  if (!session)                   return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (session.role === 'cashier') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

  try {
    const body = modulesSchema.parse(await req.json())

    const current = await prisma.business.findUnique({
      where:  { id: session.businessId },
      select: ENTITLEMENT_SELECT,
    })
    if (!current) return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })

    // Solo gatea la ACTIVACIÓN: un módulo que ya estaba encendido (tenant
    // grandfathered, o bajó de plan después) nunca se apaga por este chequeo --
    // desactivar siempre se permite, sin importar el plan.
    const currentlyEnabled = new Set((current.modules_enabled ?? '').split(',').filter(Boolean))
    const newlyActivated = GATED_MODULES.filter(m => body.modules.includes(m) && !currentlyEnabled.has(m))
    // kds es un DERECHO: el flag del nivel O un add-on de un plan pago (businesses.addons, solo lo escribe el super_admin).
    const newlyEntitled: PreferenceModuleKey[] = ENTITLED_MODULES.filter(m => body.modules.includes(m) && !currentlyEnabled.has(m))

    if (newlyActivated.length > 0 || newlyEntitled.length > 0) {
      if (!current.subscription_active) return planDenied('Tu suscripción está suspendida. Contacta a soporte.')
      if (current.subscription_expires_at && new Date() > current.subscription_expires_at) {
        return planDenied('Tu plan expiró. Renueva para continuar.')
      }
      const plan   = (current.catalog_plan as PlanTier | null) ?? 'gratis'
      const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.gratis
      const blocked = newlyActivated.find(m => !limits[m])
      if (blocked) return planDenied(GATE_MESSAGE[blocked])
      const blockedEntitlement = newlyEntitled.find(m => !hasEntitlement(current, m))
      if (blockedEntitlement) return planDenied(entitlementDeniedReason(current, blockedEntitlement))
    }

    // Always include core modules — merge silently, never return error for missing core
    const modules = Array.from(new Set([...CORE_MODULES, ...body.modules]))

    const business = await prisma.business.update({
      where: { id: session.businessId },
      data:  { modules_enabled: modules.join(',') },
      select: { id: true, modules_enabled: true },
    })

    return NextResponse.json({
      ok:              true,
      modules_enabled: (business.modules_enabled ?? '').split(',').filter(Boolean),
    })
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ error: 'Módulos inválidos', issues: err.issues }, { status: 400 })
    }
    console.error('modules PATCH:', err)
    return NextResponse.json({ error: 'Error del servidor' }, { status: 500 })
  }
}

/* ── GET /api/config/business/modules — read enabled modules ── */

export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const business = await prisma.business.findUnique({
    where:  { id: session.businessId },
    select: { ...ENTITLEMENT_SELECT, reservas_enabled: true, restaurante_enabled: true, kredix_enabled: true, settings: true },
  })

  if (!business) return NextResponse.json({ error: 'Negocio no encontrado' }, { status: 404 })

  const modules_enabled = (business.modules_enabled ?? '')
    .split(',')
    .filter(Boolean)

  // El catálogo digital, además del toggle, requiere plan pro/business.
  // Sidebar lo usa para ocultar el módulo aunque esté "activado" en modules_enabled.
  const plan = (business.catalog_plan as PlanTier | null) ?? 'gratis'
  const catalog_plan_allows = PLAN_LIMITS[plan]?.catalog ?? false

  return NextResponse.json({
    ok:              true,
    modules_enabled,
    allowed_modules: ALLOWED_MODULES,
    core_modules:    CORE_MODULES,
    catalog_plan_allows,
    // Flag por negocio (solo lectura acá). Va aparte de modules_enabled a propósito:
    // el PATCH de arriba reescribe esa lista completa y su enum no incluye "reservas".
    reservas_enabled: business.reservas_enabled,
    // Ídem para Restaurante: preferencia del negocio (solo lectura aquí; la escribe POST /api/restaurante/activacion).
    restaurante_enabled: business.restaurante_enabled,
    // Puente Kredix: flag del equipo (scripts/activar-kredix.ts), solo lectura. La barra lateral muestra «Kredix» al admin.
    kredix_enabled: business.kredix_enabled,
    // Derechos efectivos (plan vigente + add-ons): Sidebar y TabModulos deciden desde ESTA fuente (candado/mejora), no desde modules_enabled.
    entitlements:     entitlementsOf(business),
    addons:           parseAddons(business.addons),
    // Modo Caja restaurante (settings.pos_modo_cuentas): DashboardShell pinta la franja Caja · Pedidos · Cocina en /pedidos y /kds.
    pos_modo_cuentas: readModoCuentas(business.settings),
    // Modo mesero en tableta (sobre el Modo Caja): el menú muestra "Modo mesero" a admin y cajero.
    pos_modo_mesero:  readModoMesero(business.settings),
    // Mismo criterio que la puerta de /kds (kds/layout.tsx) y GET /api/pos/cuentas: "Cocina" enlaza solo si la pantalla existe.
    kds_activo:       canUse(business, 'kds') || canUseRestaurante(business),
  })
}
