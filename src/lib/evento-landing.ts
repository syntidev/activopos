import { prisma } from '@/lib/prisma'

/** Datos informativos de la landing (sin precios): lo que trae el kit y lo que incluye cada paquete de patrocinio. */

/** Componentes reales del kit (combo activo del negocio). Vacío si no hay kit configurado. */
export async function kitIncluye(businessId: number): Promise<string[]> {
  const kit = await prisma.product.findFirst({
    where:  { business_id: businessId, product_type: 'combo', active: true },
    select: { id: true },
  })
  if (!kit) return []
  const links = await prisma.productComponent.findMany({
    where:   { parent_id: kit.id },
    include: { component: { select: { name: true, active: true } } },
    orderBy: { id: 'asc' },
  })
  return links.filter(l => l.component.active).map(l => l.component.name)
}

export interface NivelInformativo { id: number; nombre: string; incluye: string[] }

/** Paquetes del organizador con lo que incluyen (nombres de activos), SIN precios: el precio lo conversa el organizador. */
export async function nivelesInformativos(eventoId: number): Promise<NivelInformativo[]> {
  const niveles = await prisma.patrocinioNivel.findMany({
    where:   { evento_id: eventoId },
    orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    include: { activos: { include: { activo: { select: { nombre: true, activo: true, orden: true } } } } },
  })
  return niveles.map(n => ({
    id: n.id,
    nombre: n.nombre,
    incluye: n.activos.filter(a => a.activo.activo).sort((a, b) => a.activo.orden - b.activo.orden).map(a => a.activo.nombre),
  }))
}
