import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { businessDateKey, fromBound, shiftDateKey, toBoundExclusive } from '@/lib/business-day'
import { REALIZED_SALE_STATUSES } from '@/lib/sales-returns'
import { FRANJAS, readServicioAjustes } from '@/lib/servicio/momentos'
import type { Franja } from '@/lib/servicio/momentos'
import { esDueno, paresDelNegocio } from '@/lib/servicio/server'
import type { TipoSugerencia, VentaSugeridaResumen } from '@/types/servicio'

/**
 * GET /api/reports/venta-sugerida?desde=YYYY-MM-DD&hasta=YYYY-MM-DD — Reportes › Venta sugerida. SOLO el dueño (admin /
 * super_admin): el mesero recibe 403 del middleware y de aquí; el cajero no entra a /api/reports.
 *  - Tasa de aceptación: sugerencias agregadas con un toque / sugerencias mostradas (servicio_sugerencias).
 *  - "Generado": lo COBRADO de verdad por esos productos. Para cada sugerencia agregada se busca la venta realizada
 *    (paid / partial_return) que nació de esa cuenta (sales.atencion_draft_id) y la línea de ese producto; cuenta 1 unidad
 *    (lo que agrega el toque) a su precio de línea, prorrateado por el descuento/cargo del ticket como en Métricas, y no
 *    cuenta si la línea se devolvió entera. Una cuenta anulada o sin cobrar no genera nada.
 *  - Top: lo que más se aceptó (origen → producto) y los pares que el motor ve hoy, con su fuerza.
 * Por defecto, los últimos 30 días del negocio.
 */
const DIA = /^\d{4}-\d{2}-\d{2}$/
const TOP = 10
const r2 = (x: number): number => Math.round(x * 100) / 100

export async function GET(req: NextRequest): Promise<NextResponse> {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!esDueno(session.role)) return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  const businessId = session.businessId

  const q = req.nextUrl.searchParams
  const hasta = DIA.test(q.get('hasta') ?? '') ? q.get('hasta') as string : businessDateKey()
  const desde = DIA.test(q.get('desde') ?? '') ? q.get('desde') as string : shiftDateKey(hasta, -29)
  if (desde > hasta) return NextResponse.json({ error: 'La fecha inicial va después de la final' }, { status: 400 })

  const filas = await prisma.servicioSugerencia.findMany({
    where:  { business_id: businessId, created_at: { gte: fromBound(desde), lt: toBoundExclusive(hasta) } },
    select: { cuenta_id: true, tipo: true, producto_id: true, producto_nombre: true, origen_nombre: true, franja: true, resultado: true },
  })

  // Lo cobrado de las cuentas con sugerencias agregadas: una consulta (ventas + líneas + devoluciones aprobadas), sin N+1.
  const agregadas = filas.filter(f => f.resultado === 'agregada')
  const ventas = agregadas.length === 0 ? [] : await prisma.sale.findMany({
    where:  { business_id: businessId, status: { in: [...REALIZED_SALE_STATUSES] }, atencion_draft_id: { in: Array.from(new Set(agregadas.map(f => f.cuenta_id))) } },
    select: {
      atencion_draft_id: true, total_usd: true, total_bs: true,
      items: {
        select: {
          product_id: true, quantity: true, subtotal_usd: true, subtotal_bs: true,
          return_items: { where: { return: { status: 'approved' } }, select: { qty: true } },
        },
      },
    },
  })
  const cobrado = new Map<string, { usd: number; bs: number }>() // `${cuenta}:${producto}` → 1 unidad cobrada
  for (const v of ventas) {
    const su = v.items.reduce((a, i) => a + Number(i.subtotal_usd), 0)
    const sb = v.items.reduce((a, i) => a + Number(i.subtotal_bs), 0)
    const fu = su > 0 ? Number(v.total_usd) / su : 1
    const fb = sb > 0 ? Number(v.total_bs) / sb : 1
    for (const i of v.items) {
      const clave = `${v.atencion_draft_id}:${i.product_id}`
      const qty = Number(i.quantity)
      const devuelto = i.return_items.reduce((a, r) => a + Number(r.qty), 0)
      if (cobrado.has(clave) || qty <= 0 || qty - devuelto < 1) continue
      cobrado.set(clave, { usd: (Number(i.subtotal_usd) / qty) * fu, bs: (Number(i.subtotal_bs) / qty) * fb })
    }
  }

  const generado = { usd: 0, bs: 0, cobradas: 0 }
  const porTipo = new Map<TipoSugerencia, { mostradas: number; agregadas: number; usd: number }>()
  const porFranja = new Map<Franja, { mostradas: number; agregadas: number }>(FRANJAS.map(f => [f, { mostradas: 0, agregadas: 0 }]))
  const top = new Map<string, VentaSugeridaResumen['top'][number]>()
  for (const f of filas) {
    const tipo = (['combina', 'postre', 'bebida'] as const).find(t => t === f.tipo) ?? 'combina'
    const ok = f.resultado === 'agregada'
    const dinero = ok ? cobrado.get(`${f.cuenta_id}:${f.producto_id}`) : undefined
    if (dinero) { generado.usd += dinero.usd; generado.bs += dinero.bs; generado.cobradas += 1 }
    const t = porTipo.get(tipo) ?? { mostradas: 0, agregadas: 0, usd: 0 }
    t.mostradas += 1; t.agregadas += ok ? 1 : 0; t.usd += dinero?.usd ?? 0
    porTipo.set(tipo, t)
    const fr = porFranja.get(f.franja as Franja)
    if (fr) { fr.mostradas += 1; fr.agregadas += ok ? 1 : 0 }
    const clave = `${tipo}|${f.origen_nombre ?? ''}|${f.producto_nombre}`
    const x = top.get(clave) ?? { tipo, origen: f.origen_nombre, producto: f.producto_nombre, mostradas: 0, agregadas: 0, usd: 0, bs: 0 }
    x.mostradas += 1; x.agregadas += ok ? 1 : 0; x.usd += dinero?.usd ?? 0; x.bs += dinero?.bs ?? 0
    top.set(clave, x)
  }

  // Pares que el motor ve hoy (todo el día), con los umbrales del dueño.
  const negocio = await prisma.business.findUnique({ where: { id: businessId }, select: { settings: true } })
  const pares = (await paresDelNegocio(businessId, readServicioAjustes(negocio?.settings))).todo
  const lista = Object.entries(pares).flatMap(([a, ps]) => ps.map(p => ({ a: Number(a), ...p })))
    .sort((x, y) => y.confianza - x.confianza || y.lift - x.lift || y.soporte - x.soporte).slice(0, TOP)
  const ids = Array.from(new Set(lista.flatMap(p => [p.a, p.id])))
  const nombres = new Map((ids.length === 0 ? [] : await prisma.product.findMany({
    where: { business_id: businessId, id: { in: ids } }, select: { id: true, name: true },
  })).map(p => [p.id, p.name]))

  const mostradas = filas.length
  const resumen: VentaSugeridaResumen = {
    desde, hasta, mostradas, agregadas: agregadas.length,
    tasa: mostradas > 0 ? Math.round((agregadas.length / mostradas) * 1000) / 1000 : null,
    generado: { usd: r2(generado.usd), bs: r2(generado.bs), cobradas: generado.cobradas },
    porTipo: Array.from(porTipo, ([tipo, v]) => ({ tipo, ...v, usd: r2(v.usd) })),
    porFranja: Array.from(porFranja, ([franja, v]) => ({ franja, ...v })),
    top: Array.from(top.values()).map(x => ({ ...x, usd: r2(x.usd), bs: r2(x.bs) }))
      .sort((x, y) => y.agregadas - x.agregadas || y.usd - x.usd || y.mostradas - x.mostradas).slice(0, TOP),
    detectados: lista.flatMap(p => {
      const origen = nombres.get(p.a)
      const producto = nombres.get(p.id)
      return origen && producto ? [{ origen, producto, soporte: p.soporte, confianza: p.confianza, lift: p.lift }] : []
    }),
  }
  return NextResponse.json(resumen, { headers: { 'Cache-Control': 'no-store' } })
}
