import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { esExtra, readModoCuentas } from '@/lib/pos-modo-cuentas'
import { alcanceCuentas, readModoMesero } from '@/lib/pos-modo-mesero'
import { parsePrintSettings } from '@/lib/print-settings'
import { readDescuentoDivisa } from '@/lib/descuento-divisa'
import { registrarMermaTx, type LineaMerma } from '@/lib/merma'
import { ACCION_COMANDA, ACCION_CUENTA, ACCION_CUENTA_ANULADA, ACCIONES_MARCHADO, calcularMarcha, claveLinea, hayMarcha, parseMarchado } from '@/lib/comanda'
import type { ComandaEstado, ComandaImpresa, ComandaLineaEntrada, ImpresionMeta } from '@/types/comanda'

/**
 * Comanda y cuenta de una cuenta abierta del Modo Caja (= borrador del POS, Sale status='draft' del cajero).
 *   GET  estado: veces marchada, lo marchado, la última comanda (reimpresión), productos que van a cocina y datos de impresión.
 *   POST { accion:'marchar', items, etiqueta, nota } calcula lo NUEVO y lo ANULADO frente a la última marcha, lo registra y
 *        devuelve la comanda a imprimir (null si no hay nada que marchar).
 *   POST { accion:'cuenta', items } registra que se imprimió la cuenta y devuelve los nombres de cada línea.
 *   POST { accion:'anular', etiqueta } (antes de borrar la cuenta) devuelve el ANULADO con todo lo marchado y lo registra
 *        (action 'pos_cuenta_anulada_marchada'); null si no había nada marchado. Con `merma: true` (cocina ya lo preparó)
 *        lo marchado sale del inventario como merma (lib/merma, misma transacción). Nunca toca ventas ni ingresos.
 * Sin schema: lo marchado vive en activity_logs (model_type 'sale', model_id = borrador). Nombres y "va a cocina" salen
 * de la DB; del cliente solo llegan producto, variante y cantidad de la cuenta que está en pantalla.
 * business_id siempre de la sesión. 404 sin Modo Caja.
 */

const itemSchema = z.object({
  product_id: z.number().int().positive(),
  variant_id: z.number().int().positive().nullable().optional(),
  quantity:   z.number().positive().max(100_000),
  // Nota de cocina de la línea ("sin cebolla"): sale debajo del plato en la comanda.
  nota:       z.string().trim().max(80).optional(),
})

const postSchema = z.discriminatedUnion('accion', [
  z.object({
    accion:   z.literal('marchar'),
    items:    z.array(itemSchema).max(300),
    etiqueta: z.string().trim().min(1).max(20),
    nota:     z.string().max(500).optional(),
  }),
  z.object({ accion: z.literal('cuenta'), items: z.array(itemSchema).max(300) }),
  // Anular la cuenta: TODO lo marchado sale en ANULADO (misma impresión de la comanda) y queda en la bitácora.
  z.object({
    accion:   z.literal('anular'),
    etiqueta: z.string().trim().min(1).max(20),
    /** "¿Se preparó? Registrar como merma": lo marchado sale del inventario como merma. */
    merma:    z.boolean().optional(),
  }),
])

type Ctx = { params: { id: string } }
type Item = z.infer<typeof itemSchema>

const tipoLog = 'sale'

async function contexto(params: Ctx['params']) {
  const session = await getSession()
  if (!session) return { ok: false as const, res: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) }
  const draftId = Number.parseInt(params.id, 10)
  if (!Number.isInteger(draftId) || draftId <= 0) return { ok: false as const, res: NextResponse.json({ error: 'ID inválido' }, { status: 400 }) }

  const business = await prisma.business.findUnique({
    where:  { id: session.businessId },
    select: { name: true, settings: true, ticket_format: true, ticket_show_bcv_rate: true, ticket_show_cashier_name: true },
  })
  if (!business || !readModoCuentas(business.settings)) return { ok: false as const, res: NextResponse.json({ error: 'Modo Caja no activo' }, { status: 404 }) }

  // Las cuentas abiertas son los borradores del cajero; con el Modo mesero, también las del salón con etiqueta (mismo alcance
  // que PATCH /api/pos/drafts/[id]). El mesero solo entra con el Modo mesero activo.
  const compartidas = readModoMesero(business.settings)
  if (session.role === 'mesero' && !compartidas) return { ok: false as const, res: NextResponse.json({ error: 'Modo mesero no activo' }, { status: 404 }) }
  const draft = await prisma.sale.findFirst({
    where:  { id: draftId, business_id: session.businessId, status: 'draft', ...alcanceCuentas(session.userId, compartidas) },
    select: { id: true },
  })
  if (!draft) return { ok: false as const, res: NextResponse.json({ error: 'Cuenta no encontrada' }, { status: 404 }) }

  // Preparado para varias impresoras: la estación por defecto (o la primera) con impresora. Hoy ninguna UI lo llena.
  const estacion = await prisma.prepStation.findFirst({
    where:   { business_id: session.businessId, active: true, printer_name: { not: null } },
    orderBy: [{ is_default: 'desc' }, { sort_order: 'asc' }, { id: 'asc' }],
    select:  { printer_name: true },
  })
  const fmt = business.ticket_format
  const meta: ImpresionMeta = {
    business_id:      session.businessId,
    negocio:          business.name,
    paper:            fmt === '58mm' || fmt === '80mm' ? fmt : null,
    print:            parsePrintSettings(business.settings),
    impresora_cocina: estacion?.printer_name?.trim() || null,
    ticket:           { show_bcv_rate: business.ticket_show_bcv_rate, show_cashier_name: business.ticket_show_cashier_name },
  }
  // Descuento por pago en divisa: la cuenta impresa lleva una línea informativa (no cambia el total oficial).
  const dd = readDescuentoDivisa(business.settings)
  return { ok: true as const, session, draftId, meta, divisaPct: dd.activo ? dd.pct : null }
}

/** Nombre impreso y "va a cocina" de cada línea, desde la DB del negocio. Un producto ajeno o inexistente se ignora. */
async function resolverLineas(businessId: number, items: Item[]): Promise<ComandaLineaEntrada[]> {
  if (items.length === 0) return []
  const productIds = Array.from(new Set(items.map(i => i.product_id)))
  const variantIds = Array.from(new Set(items.map(i => i.variant_id).filter((v): v is number => typeof v === 'number')))
  const [productos, variantes] = await Promise.all([
    prisma.product.findMany({
      where:  { id: { in: productIds }, business_id: businessId },
      select: { id: true, name: true, sale_mode: true, category: { select: { requires_preparation: true } } },
    }),
    variantIds.length > 0
      ? prisma.productVariant.findMany({ where: { id: { in: variantIds }, product: { business_id: businessId } }, select: { id: true, valor: true } })
      : Promise.resolve([]),
  ])
  const pMap = new Map(productos.map(p => [p.id, p]))
  const vMap = new Map(variantes.map(v => [v.id, v.valor]))
  const out: ComandaLineaEntrada[] = []
  for (const i of items) {
    const p = pMap.get(i.product_id)
    if (!p) continue
    const variante = i.variant_id ? vMap.get(i.variant_id) ?? null : null
    const extra = esExtra(p.name)
    out.push({
      clave:        claveLinea(p.id, i.variant_id ?? null),
      product_name: p.name,
      impreso:      extra ? (variante ?? p.name) : (variante ? `${p.name} · ${variante}` : p.name),
      cantidad:     i.quantity,
      peso:         p.sale_mode === 'weight',
      prep:         p.category?.requires_preparation === true,
      nota:         i.nota || null,
    })
  }
  return out
}

async function ultimaMarcha(businessId: number, draftId: number) {
  const where = { business_id: businessId, model_type: tipoLog, model_id: draftId }
  // `marchado` sale de la fila más reciente que lo guarda (una marcha o un ajuste de Separar cuenta); la comanda para reimprimir,
  // la hora y el contador, solo de las marchas.
  const [ultima, estado, veces, cuentas] = await Promise.all([
    prisma.activityLog.findFirst({ where: { ...where, action: ACCION_COMANDA }, orderBy: { id: 'desc' }, select: { new_values: true, created_at: true } }),
    prisma.activityLog.findFirst({ where: { ...where, action: { in: [...ACCIONES_MARCHADO] } }, orderBy: { id: 'desc' }, select: { new_values: true } }),
    prisma.activityLog.count({ where: { ...where, action: ACCION_COMANDA } }),
    prisma.activityLog.count({ where: { ...where, action: ACCION_CUENTA } }),
  ])
  const raw = (ultima?.new_values ?? null) as Record<string, unknown> | null
  const comanda = raw && typeof raw.comanda === 'object' && raw.comanda ? raw.comanda as unknown as ComandaImpresa : null
  return { veces, cuentas, ultimaAt: ultima?.created_at.toISOString() ?? null, marchado: parseMarchado(estado?.new_values ?? null), comanda }
}

export async function GET(_req: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const c = await contexto(params)
  if (!c.ok) return c.res
  const [m, prep] = await Promise.all([
    ultimaMarcha(c.session.businessId, c.draftId),
    prisma.product.findMany({
      where:  { business_id: c.session.businessId, active: true, category: { requires_preparation: true } },
      select: { id: true },
    }),
  ])
  const body: ComandaEstado = {
    veces: m.veces, ultima_at: m.ultimaAt, marchado: m.marchado, prep_ids: prep.map(p => p.id),
    ultima: m.comanda, cuentas_impresas: m.cuentas, meta: c.meta,
  }
  return NextResponse.json(body)
}

export async function POST(req: NextRequest, { params }: Ctx): Promise<NextResponse> {
  const c = await contexto(params)
  if (!c.ok) return c.res
  const parsed = postSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Datos inválidos', issues: parsed.error.issues }, { status: 400 })
  const body = parsed.data
  // El mesero marcha; imprimir la cuenta y anular lo marchado (con merma) son de la caja.
  if (c.session.role === 'mesero' && body.accion !== 'marchar') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
  const { businessId, userId, name } = c.session
  // Anular = marchar una cuenta vacía: todo lo marchado sale como anulado.
  const lineas = body.accion === 'anular' ? [] : await resolverLineas(businessId, body.items)

  if (body.accion === 'cuenta') {
    const previas = await prisma.activityLog.count({ where: { business_id: businessId, model_type: tipoLog, model_id: c.draftId, action: ACCION_CUENTA } })
    await prisma.activityLog.create({
      data: { business_id: businessId, user_id: userId, action: ACCION_CUENTA, model_type: tipoLog, model_id: c.draftId, new_values: { lineas: lineas.length } },
    })
    return NextResponse.json({
      reimpresion: previas > 0,
      nombres:     Object.fromEntries(lineas.map(l => [l.clave, { impreso: l.impreso, extra: esExtra(l.product_name), peso: l.peso }])),
      meta:        c.meta,
      divisa_pct:  c.divisaPct,
    })
  }

  // Marchar: serializado por cuenta (cerrojo de la fila del borrador) para que dos toques no impriman lo mismo dos veces.
  const resultado = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM sales WHERE id = ${c.draftId} AND business_id = ${businessId} FOR UPDATE`
    const where = { business_id: businessId, model_type: tipoLog, model_id: c.draftId, action: ACCION_COMANDA }
    const [ultima, veces] = await Promise.all([
      tx.activityLog.findFirst({ where: { ...where, action: { in: [...ACCIONES_MARCHADO] } }, orderBy: { id: 'desc' }, select: { new_values: true } }),
      tx.activityLog.count({ where }),
    ])
    const previo = parseMarchado(ultima?.new_values ?? null)
    const r = calcularMarcha(lineas, previo)
    if (!hayMarcha(r)) return { comanda: null, veces, merma: 0 }
    // El mesero no anula lo marchado (lo hace la caja, con merma): una marcha suya que bajaría platos ya marchados no procede.
    if (c.session.role === 'mesero' && r.anuladas.length > 0) return { comanda: null, veces, merma: 0, prohibido: true as const }
    const anula = body.accion === 'anular'
    const comanda: ComandaImpresa = {
      // El ANULADO de la cuenta no es una marcha nueva: lleva el número de la última.
      numero: anula ? veces : veces + 1, at: new Date().toISOString(), etiqueta: body.etiqueta, usuario: name,
      nota: anula ? null : body.nota?.trim() || null, nuevas: r.nuevas, anuladas: r.anuladas,
    }
    await tx.activityLog.create({
      data: {
        business_id: businessId, user_id: userId, action: anula ? ACCION_CUENTA_ANULADA : ACCION_COMANDA, model_type: tipoLog, model_id: c.draftId,
        ...(anula ? { reason: 'Cuenta anulada con platos ya marchados' } : {}),
        new_values: { marchado: r.marchado, comanda } as unknown as Prisma.InputJsonValue,
      },
    })
    // Merma: todo lo marchado (clave "producto-variante") sale del inventario. Solo al anular y si el cajero lo marcó.
    let merma = 0
    if (anula && body.merma) {
      const lineasMerma: LineaMerma[] = Object.entries(previo).flatMap(([clave, l]) => {
        const [pid, vid] = clave.split('-')
        const product_id = Number(pid)
        return Number.isInteger(product_id) && product_id > 0 && l.q > 0
          ? [{ product_id, variant_id: vid && vid !== 'x' ? Number(vid) : null, quantity: l.q }]
          : []
      })
      merma = await registrarMermaTx(tx, {
        businessId, userId, lineas: lineasMerma, motivo: 'Cuenta anulada con platos ya preparados',
        referencia: `Cuenta ${body.etiqueta}`, modelType: tipoLog, modelId: c.draftId,
      })
    }
    return { comanda, veces: anula ? veces : veces + 1, merma }
  })
  if ('prohibido' in resultado) return NextResponse.json({ error: 'Anular lo marchado lo hace la caja' }, { status: 403 })
  return NextResponse.json({ ...resultado, meta: c.meta })
}
