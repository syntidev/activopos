import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getActiveRate } from '@/lib/bcv'
import { parseKitConfig } from '@/lib/kit-config'
import { sendReservaConfirmationEmail } from '@/lib/mail'
import { RESERVA_INCLUDE, componentesTallasSchema, extraSchema, type ReservaRow } from '@/lib/reservas'
import { generarCodigo, hashCodigo } from '@/lib/reserva-codigo'
import type { CorreoExtra, CorreoKit } from '@/lib/email/reserva-correo'

/**
 * Pedido de reserva = las N reservas de un mismo grupo_pedido (o la reserva suelta). Aquí vive todo lo que se calcula
 * sobre el PEDIDO y no sobre una fila: resumen con precios, correo de confirmación y cobro en POS.
 */

export interface ResumenPedido {
  registros: string[]
  kits:      CorreoKit[]
  extras:    CorreoExtra[]
  prendas:   number
  total_usd: number
  total_bs:  number | null
  rate:      number | null
}

type ExtraReserva = z.infer<typeof extraSchema>

const r2 = (n: number): number => Math.round(n * 100) / 100

/** Todas las reservas del pedido de `row` (ella incluida), por id. */
export async function reservasDelPedido(businessId: number, row: ReservaRow): Promise<ReservaRow[]> {
  if (!row.grupo_pedido) return [row]
  return prisma.reserva.findMany({
    where:   { business_id: businessId, grupo_pedido: row.grupo_pedido },
    include: RESERVA_INCLUDE,
    orderBy: { id: 'asc' },
  })
}

export const extrasDe = (rows: ReservaRow[]): ExtraReserva[] =>
  rows.flatMap(r => {
    const p = z.array(extraSchema).safeParse(r.extras)
    return p.success ? p.data : []
  })

export interface Precios { producto: Map<number, number | null>; variante: Map<number, number | null> }

export async function preciosDe(businessId: number, kitIds: number[], extras: ExtraReserva[]): Promise<Precios> {
  const productIds = Array.from(new Set([...kitIds, ...extras.flatMap(e => (e.product_id ? [e.product_id] : []))]))
  const variantIds = Array.from(new Set(extras.flatMap(e => (e.variant_id ? [e.variant_id] : []))))
  const [productos, variantes] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: productIds }, business_id: businessId }, select: { id: true, price_per_unit_usd: true } }),
    variantIds.length
      ? prisma.productVariant.findMany({ where: { id: { in: variantIds }, product: { business_id: businessId } }, select: { id: true, price_usd: true } })
      : Promise.resolve([]),
  ])
  return {
    producto: new Map(productos.map(p => [p.id, p.price_per_unit_usd === null ? null : Number(p.price_per_unit_usd)])),
    variante: new Map(variantes.map(v => [v.id, v.price_usd])),
  }
}

/** Precio unitario de una prenda extra: el de su variante, si no el del producto; sin producto (p. ej. la medalla) va incluida. */
export function precioExtra(e: ExtraReserva, precios: Precios): number | null {
  if (!e.product_id) return null
  return (e.variant_id ? precios.variante.get(e.variant_id) : null) ?? precios.producto.get(e.product_id) ?? null
}

/** Qué pidió el cliente, con precios del servidor (nunca del cliente) y totales USD + Bs. */
export async function resumenPedido(businessId: number, rows: ReservaRow[]): Promise<ResumenPedido> {
  const extras = extrasDe(rows)
  const precios = await preciosDe(businessId, rows.map(r => r.kit_id), extras)

  const kits: CorreoKit[] = rows.map(r => {
    const tallas = componentesTallasSchema.safeParse(r.componentes_tallas)
    const componentes = tallas.success
      ? Object.entries(tallas.data).map(([nombre, talla]) => ({ nombre, talla }))
      : r.talla ? [{ nombre: 'talla', talla: r.talla }] : []
    return { ticket_number: r.ticket_number, kit_nombre: r.kit.name, componentes, precio_usd: precios.producto.get(r.kit_id) ?? 0 }
  })
  const extrasResumen: CorreoExtra[] = extras.map(e => {
    const unit = precioExtra(e, precios)
    return { nombre: e.nombre, cantidad: e.cantidad, talla: e.talla ?? null, subtotal_usd: unit === null ? null : r2(unit * e.cantidad) }
  })

  const total = r2(kits.reduce((s, k) => s + k.precio_usd, 0) + extrasResumen.reduce((s, e) => s + (e.subtotal_usd ?? 0), 0))
  let rate: number | null = null
  try { rate = (await getActiveRate(businessId)).rate } catch { rate = null }
  return {
    registros: kits.map(k => k.ticket_number),
    kits,
    extras: extrasResumen,
    prendas:   kits.reduce((s, k) => s + k.componentes.length, 0) + extras.reduce((s, e) => s + e.cantidad, 0),
    total_usd: total,
    total_bs:  rate ? r2(total * rate) : null,
    rate,
  }
}

export type ExtraNormalizado = { nombre: string; cantidad: number; talla: string | null; product_id: number; variant_id: number | null }

/**
 * Extras que manda un visitante anónimo: SOLO lo que existe en el catálogo del negocio del slug. Cada extra debe traer
 * product_id de un producto activo (no combo) del negocio; la variante, si viene, debe ser de ESE producto y estar activa.
 * Nombre y talla salen de la base: lo que el body diga en `nombre`/`talla` se descarta (el precio nunca se guarda: se
 * recalcula al leer, ver precioExtra). Cualquier id ajeno o inexistente → 400, sin pistas de si existe en otro negocio.
 */
export async function resolverExtrasPublicos(
  businessId: number,
  extras: z.infer<typeof extraSchema>[] | null | undefined,
): Promise<{ ok: true; extras: ExtraNormalizado[] } | { ok: false; error: string }> {
  if (!extras || extras.length === 0) return { ok: true, extras: [] }
  const invalido = { ok: false as const, error: 'Una prenda extra no es válida o ya no está disponible' }
  const productIds = Array.from(new Set(extras.flatMap(e => (e.product_id ? [e.product_id] : []))))
  if (extras.some(e => !e.product_id)) return invalido
  const variantIds = Array.from(new Set(extras.flatMap(e => (e.variant_id ? [e.variant_id] : []))))
  const [productos, variantes] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: productIds }, business_id: businessId, active: true, product_type: { not: 'combo' } }, select: { id: true, name: true } }),
    variantIds.length
      ? prisma.productVariant.findMany({ where: { id: { in: variantIds }, is_active: true, product: { business_id: businessId } }, select: { id: true, product_id: true, valor: true } })
      : Promise.resolve([]),
  ])
  const porProducto = new Map(productos.map(p => [p.id, p]))
  const porVariante = new Map(variantes.map(v => [v.id, v]))
  const out: ExtraNormalizado[] = []
  for (const e of extras) {
    const producto = e.product_id ? porProducto.get(e.product_id) : undefined
    if (!producto || !e.product_id) return invalido
    const variante = e.variant_id ? porVariante.get(e.variant_id) : undefined
    if (e.variant_id && (!variante || variante.product_id !== producto.id)) return invalido
    out.push({ nombre: producto.name, cantidad: e.cantidad, talla: variante?.valor ?? null, product_id: producto.id, variant_id: variante?.id ?? null })
  }
  return { ok: true, extras: out }
}

/** Código nuevo, único por negocio entre pedidos (31^6 combinaciones: el choque es rarísimo pero se verifica). */
export async function codigoNuevo(businessId: number): Promise<string> {
  let codigo = generarCodigo()
  while (await prisma.reserva.count({ where: { business_id: businessId, codigo_retiro_hash: hashCodigo(businessId, codigo) } })) codigo = generarCodigo()
  return codigo
}

/** Código de retiro del pedido; las reservas anteriores a la v2 no lo tienen y lo reciben la primera vez que se pide. */
export async function asegurarCodigo(businessId: number, rows: ReservaRow[]): Promise<string> {
  const existente = rows.find(r => r.codigo_retiro)?.codigo_retiro
  if (existente) return existente
  const codigo = await codigoNuevo(businessId)
  await prisma.reserva.updateMany({
    where: { id: { in: rows.map(r => r.id) }, business_id: businessId },
    data:  { codigo_retiro: codigo, codigo_retiro_hash: hashCodigo(businessId, codigo) },
  })
  return codigo
}

/**
 * Correo de confirmación del pedido + registro del resultado en cada reserva (correo_estado enviado|fallo). Nunca lanza:
 * si falla, la reserva sigue válida y el panel ofrece "Reenviar correo".
 */
export async function enviarCorreoReserva(businessId: number, rows: ReservaRow[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const to = rows[0]?.cliente_correo
  const ids = rows.map(r => r.id)
  const guardar = (estado: 'enviado' | 'fallo', error: string | null) =>
    prisma.reserva.updateMany({
      where: { id: { in: ids }, business_id: businessId },
      data:  { correo_estado: estado, correo_error: error ? error.slice(0, 200) : null, correo_at: new Date() },
    })
  if (!to) {
    await guardar('fallo', 'La reserva no tiene correo')
    return { ok: false, error: 'La reserva no tiene correo' }
  }
  try {
    const [codigo, resumen, evento, negocio] = await Promise.all([
      asegurarCodigo(businessId, rows),
      resumenPedido(businessId, rows),
      prisma.evento.findFirst({ where: { business_id: businessId, activo: true }, orderBy: { fecha_evento: 'desc' }, select: { nombre: true, whatsapp_contacto: true } }),
      prisma.business.findUnique({ where: { id: businessId }, select: { name: true, phone: true, kit200k_config: true } }),
    ])
    const r = await sendReservaConfirmationEmail(to, {
      evento:    evento?.nombre || parseKitConfig(negocio?.kit200k_config ?? null).nombre_evento || negocio?.name || 'Tu reserva',
      cliente:   rows[0].cliente_nombre,
      codigo,
      whatsapp:  evento?.whatsapp_contacto || negocio?.phone || null,
      kits:      resumen.kits,
      extras:    resumen.extras,
      total_usd: resumen.total_usd,
      total_bs:  resumen.total_bs,
    })
    await (r.ok ? guardar('enviado', null) : guardar('fallo', 'Fallo de envío SMTP (detalle en el log del servidor)'))
    return r
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    console.error('[reservas] armar correo de confirmación falló:', error)
    await guardar('fallo', 'No se pudo armar el correo (detalle en el log del servidor)')
    return { ok: false, error }
  }
}

interface VentaPagada {
  total_usd: Prisma.Decimal
  items:     { product_id: number; price_per_unit_usd: Prisma.Decimal }[]
  payments:  { payment_method: { name: string } }[]
}

/**
 * Dentro de la transacción del cobro del POS: las reservas enlazadas a esa venta pasan a pagado. Cada una toma el
 * precio de su kit; lo demás (prendas extra) se asigna a la primera, así la suma de los montos es el total de la venta.
 */
export async function marcarReservasPagadas(tx: Prisma.TransactionClient, businessId: number, saleId: number, venta: VentaPagada): Promise<void> {
  const reservas = await tx.reserva.findMany({ where: { sale_id: saleId, business_id: businessId, pagado: false }, orderBy: { id: 'asc' }, select: { id: true, kit_id: true } })
  if (reservas.length === 0) return
  const precioKit = new Map(venta.items.map(i => [i.product_id, Number(i.price_per_unit_usd)]))
  const montos = reservas.map(r => precioKit.get(r.kit_id) ?? 0)
  montos[0] = r2(montos[0] + Number(venta.total_usd) - montos.reduce((s, m) => s + m, 0))
  const nombres = Array.from(new Set(venta.payments.map(p => p.payment_method.name)))
  const metodo = (nombres.length === 1 ? nombres[0] : 'mixto').slice(0, 30)
  for (let i = 0; i < reservas.length; i++) {
    await tx.reserva.update({ where: { id: reservas[i].id }, data: { pagado: true, pagado_monto: montos[i], pagado_metodo: metodo } })
  }
}
