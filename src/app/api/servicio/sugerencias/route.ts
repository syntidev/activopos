import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { businessHour } from '@/lib/business-day'
import { FRANJAS, franjaDeHora } from '@/lib/servicio/momentos'
import { puedeUsarServicio } from '@/lib/servicio/server'

/**
 * POST /api/servicio/sugerencias — medición de la venta sugerida (servicio_sugerencias): la tarjeta del asistente con producto
 * salió ("mostrada") o se resolvió ("agregada" con un toque, "ignorada" con Hecho / Ahora no / se cerró sola).
 * Una fila por (cuenta, producto); "agregada" gana: nunca se rebaja a "mostrada" o "ignorada".
 * business_id y user_id SIEMPRE de la sesión. Los productos deben ser de este negocio y los nombres y el precio se toman de
 * la DB (nada del cliente). La franja es la de la pantalla al mostrarse (con la que el motor eligió el par). Nunca toca la cuenta ni el stock.
 */
const bodySchema = z.object({
  cuenta_id:       z.number().int().positive(),
  cuenta_etiqueta: z.string().trim().min(1).max(60),
  producto_id:     z.number().int().positive(),
  origen_id:       z.number().int().positive().nullable(),
  tipo:            z.enum(['combina', 'postre', 'bebida']),
  resultado:       z.enum(['mostrada', 'agregada', 'ignorada']),
  /** Franja con la que el motor eligió (hora del negocio en la pantalla). Sin ella, la del servidor. */
  franja:          z.enum(FRANJAS).optional(),
})

export async function POST(req: NextRequest): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!puedeUsarServicio(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })
  const d = parsed.data
  const businessId = session.businessId
  if (d.tipo === 'combina' && d.origen_id === null) return NextResponse.json({ error: 'Falta el producto de origen' }, { status: 400 })

  const ids = d.origen_id !== null ? [d.producto_id, d.origen_id] : [d.producto_id]
  const [venta, productos, previo] = await Promise.all([
    prisma.sale.findUnique({ where: { id: d.cuenta_id }, select: { business_id: true } }),
    prisma.product.findMany({ where: { business_id: businessId, id: { in: ids } }, select: { id: true, name: true, price_per_unit_usd: true } }),
    prisma.servicioSugerencia.findUnique({ where: { cuenta_id_producto_id: { cuenta_id: d.cuenta_id, producto_id: d.producto_id } } }),
  ])
  // La cuenta, si todavía existe, es de este negocio (cobrada = el borrador ya no existe). Igual la fila previa.
  if ((venta && venta.business_id !== businessId) || (previo && previo.business_id !== businessId)) {
    return NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 })
  }
  const producto = productos.find(p => p.id === d.producto_id)
  const origen = d.origen_id !== null ? productos.find(p => p.id === d.origen_id) : null
  if (!producto || origen === undefined) return NextResponse.json({ error: 'Producto no encontrado' }, { status: 404 })

  if (previo?.resultado === 'agregada' || (previo && d.resultado === 'mostrada')) {
    return NextResponse.json({ ok: true, resultado: previo.resultado })
  }
  const precio = d.resultado === 'agregada' ? producto.price_per_unit_usd : null
  // Resolver (o carrera con el "mostrada" de la misma tarjeta): se actualiza salvo que ya esté agregada.
  const actualizar = () => prisma.servicioSugerencia.updateMany({
    where: { business_id: businessId, cuenta_id: d.cuenta_id, producto_id: d.producto_id, resultado: { not: 'agregada' } },
    data:  { resultado: d.resultado, user_id: session.userId, ...(precio !== null ? { precio_usd: precio } : {}) },
  })
  if (previo) {
    await actualizar()
  } else {
    try {
      await prisma.servicioSugerencia.create({
        data: {
          business_id: businessId, user_id: session.userId, cuenta_id: d.cuenta_id, cuenta_etiqueta: d.cuenta_etiqueta,
          tipo: d.tipo, producto_id: producto.id, producto_nombre: producto.name.slice(0, 120),
          origen_id: origen?.id ?? null, origen_nombre: origen?.name.slice(0, 120) ?? null,
          franja: d.franja ?? franjaDeHora(businessHour()), resultado: d.resultado, precio_usd: precio,
        },
      })
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e
      if (d.resultado !== 'mostrada') await actualizar()
    }
  }
  return NextResponse.json({ ok: true, resultado: d.resultado }, { status: 201 })
}
