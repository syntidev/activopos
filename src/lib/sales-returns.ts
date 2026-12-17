import { Prisma } from '@prisma/client'
import { businessOffsetHours } from './business-day'
import { prisma } from './prisma'

/**
 * FUENTE ÚNICA de totales monetarios de venta (estándar contable 2026-10-06).
 *
 *  1. Ventas netas = ventas brutas − devoluciones aprobadas.
 *  2. El ingreso se imputa a la FECHA DE LA VENTA (aunque la devolución sea
 *     posterior). El reembolso se imputa a CUÁNDO SALIÓ EL DINERO.
 *  3. COGS sale de SaleItem.cost_per_unit_usd y se revierte con el snapshot
 *     ReturnItem.cost_per_unit_usd.
 *  4. `partial_return` sigue contando en reportes y finanzas; `returned`
 *     (devolución total) se excluye: de esa venta no quedó nada.
 *  5. Solo los reembolsos con método de tipo 'cash' afectan el efectivo
 *     esperado de la caja.
 *
 * Ningún endpoint debe replicar estos filtros ni rehacer estas restas.
 */
export const REALIZED_SALE_STATUSES = ['paid', 'partial_return'] as const

/** Literal para $queryRaw: `AND s.status IN ('paid','partial_return')`. */
const REALIZED_SQL = Prisma.sql`('paid','partial_return')`

export interface MoneyTotals {
  usd: number
  bs:  number
}

export interface NetSales {
  gross:      MoneyTotals
  returned:   MoneyTotals
  net:        MoneyTotals
  salesCount: number
}

export interface NetCogs {
  grossUsd:    number
  returnedUsd: number
  netUsd:      number
  /**
   * Ingreso neto de las líneas CON costo conocido (SaleItem.cost_per_unit_usd no nulo), neto de lo devuelto de esas
   * líneas. Utilidad y margen se calculan SOLO sobre esto (costedNetUsd − netUsd): el ingreso de productos con costo
   * desconocido (cost_unknown) no entra como utilidad ficticia de costo 0.
   */
  costedNetUsd: number
  /**
   * Costo devuelto que NO se pudo revertir: devoluciones previas al estándar
   * (sin snapshot de costo) cuya línea no es identificable sin ambigüedad.
   * Se expone en vez de estimarlo, para que un reporte pueda avisar.
   */
  unresolvedReturnedUsd: number
  /**
   * Productos distintos vendidos en el período SIN costo capturado
   * (SaleItem.cost_per_unit_usd null). Su ingreso entra al margen con costo 0,
   * así que el reporte debe poder avisarlo.
   */
  productsWithoutCostCount: number
}

export interface NetDimension {
  netUsd:  number
  /** Ingreso neto de líneas con costo conocido (ver NetCogs.costedNetUsd). */
  costedUsd: number
  netQty:  number
  netCogs: number
}

type Range = { gte: Date; lt?: Date }
const range = (from: Date, to?: Date): Range => (to ? { gte: from, lt: to } : { gte: from })
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v))
const r2 = (x: number): number => Math.round(x * 100) / 100

/* ───────────────────────── Ventas netas ───────────────────────── */

export async function netSales(businessId: number, from: Date, to?: Date, cashierId?: number): Promise<NetSales> {
  const byCashier = cashierId ? { cashier_id: cashierId } : {}
  const [salesAgg, returnsAgg] = await Promise.all([
    prisma.sale.aggregate({
      where:  { business_id: businessId, status: { in: [...REALIZED_SALE_STATUSES] }, sold_at: range(from, to), ...byCashier },
      _sum:   { total_usd: true, total_bs: true },
      _count: { id: true },
    }),
    prisma.return.aggregate({
      where: {
        business_id: businessId,
        status:      'approved',
        sale:        { status: { in: [...REALIZED_SALE_STATUSES] }, sold_at: range(from, to), ...byCashier },
      },
      _sum: { total_usd: true, total_bs: true },
    }),
  ])

  const gross    = { usd: num(salesAgg._sum.total_usd), bs: num(salesAgg._sum.total_bs) }
  const returned = { usd: num(returnsAgg._sum.total_usd), bs: num(returnsAgg._sum.total_bs) }

  return {
    gross,
    returned,
    net:        { usd: r2(gross.usd - returned.usd), bs: r2(gross.bs - returned.bs) },
    salesCount: salesAgg._count.id,
  }
}

/* ───────────────────────── COGS neto ───────────────────────── */

export async function netCogs(businessId: number, from: Date, to?: Date): Promise<NetCogs> {
  const to_ = to ?? null

  const [grossRows, returnedRows] = await Promise.all([
    prisma.$queryRaw<{ cogs: string | null; costed: string | null; sin_costo: string | number | null }[]>`
      SELECT SUM(si.quantity * IFNULL(si.cost_per_unit_usd, 0)) AS cogs,
             SUM(CASE WHEN si.cost_per_unit_usd IS NOT NULL THEN si.subtotal_usd ELSE 0 END) AS costed,
             COUNT(DISTINCT CASE WHEN si.cost_per_unit_usd IS NULL THEN si.product_id END) AS sin_costo
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE s.business_id = ${businessId}
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from}
        ${to_ ? Prisma.sql`AND s.sold_at < ${to_}` : Prisma.empty}`,

    // Revierte con el snapshot de ReturnItem. Si falta (devolución previa al
    // estándar), cae al SaleItem SOLO cuando ese producto está en una única
    // línea de la venta; si hay varias, no se adivina: suma en `unresolved`.
    prisma.$queryRaw<{ reverted: string | null; unresolved: string | null; costed: string | null }[]>`
      SELECT
        SUM(CASE WHEN ri.cost_per_unit_usd IS NOT NULL OR (ln.n = 1 AND ln.unit_cost IS NOT NULL) THEN ri.total_usd ELSE 0 END) AS costed,
        SUM(CASE
              WHEN ri.cost_per_unit_usd IS NOT NULL THEN ri.qty * ri.cost_per_unit_usd
              WHEN ln.n = 1 THEN ri.qty * IFNULL(ln.unit_cost, 0)
              ELSE 0
            END) AS reverted,
        SUM(CASE
              WHEN ri.cost_per_unit_usd IS NULL AND IFNULL(ln.n, 0) <> 1 THEN ri.total_usd
              ELSE 0
            END) AS unresolved
      FROM return_items ri
      JOIN returns r ON r.id = ri.return_id
      JOIN sales s   ON s.id = r.sale_id
      LEFT JOIN (
        SELECT si.sale_id, si.product_id, COUNT(*) AS n, MIN(si.cost_per_unit_usd) AS unit_cost
        FROM sale_items si
        GROUP BY si.sale_id, si.product_id
      ) ln ON ln.sale_id = s.id AND ln.product_id = ri.product_id
      WHERE r.business_id = ${businessId}
        AND r.status = 'approved'
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from}
        ${to_ ? Prisma.sql`AND s.sold_at < ${to_}` : Prisma.empty}`,
  ])

  const grossUsd    = num(grossRows[0]?.cogs)
  const returnedUsd = num(returnedRows[0]?.reverted)

  return {
    grossUsd:              r2(grossUsd),
    returnedUsd:           r2(returnedUsd),
    netUsd:                r2(grossUsd - returnedUsd),
    costedNetUsd:          r2(num(grossRows[0]?.costed) - num(returnedRows[0]?.costed)),
    unresolvedReturnedUsd: r2(num(returnedRows[0]?.unresolved)),
    productsWithoutCostCount: Math.trunc(num(grossRows[0]?.sin_costo)),
  }
}

/**
 * Utilidad bruta neta: solo sobre el ingreso de líneas con costo conocido. El ingreso de productos con costo
 * desconocido (cost_unknown) no suma como ganancia ficticia de costo 0 (ver NetCogs.costedNetUsd).
 */
export function grossProfitUsd(c: Pick<NetCogs, 'costedNetUsd' | 'netUsd'>): number {
  return r2(c.costedNetUsd - c.netUsd)
}

/** Margen % sobre ingreso neto. 0 si no hubo ingreso (nunca divide por 0). */
export function marginPct(netRevenueUsd: number, netCogsUsd: number): number {
  if (netRevenueUsd <= 0) return 0
  return Math.round(((netRevenueUsd - netCogsUsd) / netRevenueUsd) * 10000) / 100
}

/* ──────────────────── Desgloses netos ──────────────────── */

async function dimensionRows(
  businessId: number,
  dimension: 'product' | 'category',
  from: Date,
  to?: Date,
): Promise<Map<string, NetDimension>> {
  const to_ = to ?? null
  const keyExpr = dimension === 'product'
    ? Prisma.sql`CAST(si.product_id AS CHAR)`
    : Prisma.sql`COALESCE(c.name, 'Sin categoría')`
  const keyExprRet = dimension === 'product'
    ? Prisma.sql`CAST(ri.product_id AS CHAR)`
    : Prisma.sql`COALESCE(c.name, 'Sin categoría')`

  const [sold, back] = await Promise.all([
    prisma.$queryRaw<{ k: string; usd: string | null; qty: string | null; cogs: string | null; costed: string | null }[]>`
      SELECT ${keyExpr} AS k,
             SUM(si.subtotal_usd) AS usd,
             SUM(CASE WHEN si.cost_per_unit_usd IS NOT NULL THEN si.subtotal_usd ELSE 0 END) AS costed,
             SUM(si.quantity)     AS qty,
             SUM(si.quantity * IFNULL(si.cost_per_unit_usd, 0)) AS cogs
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      LEFT JOIN products p   ON p.id = si.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE s.business_id = ${businessId}
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from}
        ${to_ ? Prisma.sql`AND s.sold_at < ${to_}` : Prisma.empty}
      GROUP BY k`,

    prisma.$queryRaw<{ k: string; usd: string | null; qty: string | null; cogs: string | null; costed: string | null }[]>`
      SELECT ${keyExprRet} AS k,
             SUM(ri.total_usd) AS usd,
             SUM(CASE WHEN ri.cost_per_unit_usd IS NOT NULL OR (ln.n = 1 AND ln.unit_cost IS NOT NULL) THEN ri.total_usd ELSE 0 END) AS costed,
             SUM(ri.qty)       AS qty,
             SUM(CASE
                   WHEN ri.cost_per_unit_usd IS NOT NULL THEN ri.qty * ri.cost_per_unit_usd
                   WHEN ln.n = 1 THEN ri.qty * IFNULL(ln.unit_cost, 0)
                   ELSE 0
                 END) AS cogs
      FROM return_items ri
      JOIN returns r ON r.id = ri.return_id
      JOIN sales s   ON s.id = r.sale_id
      LEFT JOIN products p   ON p.id = ri.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN (
        SELECT si.sale_id, si.product_id, COUNT(*) AS n, MIN(si.cost_per_unit_usd) AS unit_cost
        FROM sale_items si
        GROUP BY si.sale_id, si.product_id
      ) ln ON ln.sale_id = s.id AND ln.product_id = ri.product_id
      WHERE r.business_id = ${businessId}
        AND r.status = 'approved'
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from}
        ${to_ ? Prisma.sql`AND s.sold_at < ${to_}` : Prisma.empty}
      GROUP BY k`,
  ])

  const backMap = new Map(back.map(b => [String(b.k), b]))
  const out = new Map<string, NetDimension>()
  for (const row of sold) {
    const k = String(row.k)
    const b = backMap.get(k)
    out.set(k, {
      netUsd:  r2(num(row.usd)  - num(b?.usd)),
      costedUsd: r2(num(row.costed) - num(b?.costed)),
      netQty:  num(row.qty)  - num(b?.qty),
      netCogs: r2(num(row.cogs) - num(b?.cogs)),
    })
  }
  return out
}

/** Neto por product_id. */
export async function netByProduct(businessId: number, from: Date, to?: Date): Promise<Map<number, NetDimension>> {
  const rows = await dimensionRows(businessId, 'product', from, to)
  const out = new Map<number, NetDimension>()
  for (const [k, v] of Array.from(rows.entries())) out.set(Number(k), v)
  return out
}

/**
 * Cantidad neta vendida por product_id, SOLO de las ventas cuya hora del día (hora del negocio, Caracas) cae a
 * ±`ventanaMin` minutos de `minutoDelDia` (0–1439). La ventana es circular: a las 00:30 incluye las 23:00.
 * Mismas reglas que netByProduct: estados realizados (la devolución total `returned` no cuenta) y devoluciones
 * aprobadas restadas en la hora de SU venta. Lo usa la pestaña Favoritos del POS ("según la hora").
 */
export async function netQtyByProductNearMinute(
  businessId: number,
  from: Date,
  minutoDelDia: number,
  ventanaMin: number,
  to?: Date,
): Promise<Map<number, number>> {
  const to_ = to ?? null
  const off = businessOffsetHours(from)
  const minutoSql = Prisma.sql`(HOUR(DATE_ADD(s.sold_at, INTERVAL ${off} HOUR)) * 60 + MINUTE(DATE_ADD(s.sold_at, INTERVAL ${off} HOUR)))`
  const enFranja = Prisma.sql`LEAST(ABS(${minutoSql} - ${minutoDelDia}), 1440 - ABS(${minutoSql} - ${minutoDelDia})) <= ${ventanaMin}`

  const [sold, back] = await Promise.all([
    prisma.$queryRaw<{ k: number; qty: string | null }[]>`
      SELECT si.product_id AS k, SUM(si.quantity) AS qty
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE s.business_id = ${businessId}
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from}
        ${to_ ? Prisma.sql`AND s.sold_at < ${to_}` : Prisma.empty}
        AND ${enFranja}
      GROUP BY si.product_id`,
    prisma.$queryRaw<{ k: number; qty: string | null }[]>`
      SELECT ri.product_id AS k, SUM(ri.qty) AS qty
      FROM return_items ri
      JOIN returns r ON r.id = ri.return_id
      JOIN sales s   ON s.id = r.sale_id
      WHERE r.business_id = ${businessId}
        AND r.status = 'approved'
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from}
        ${to_ ? Prisma.sql`AND s.sold_at < ${to_}` : Prisma.empty}
        AND ${enFranja}
      GROUP BY ri.product_id`,
  ])

  const backMap = new Map(back.map(b => [Number(b.k), num(b.qty)]))
  const out = new Map<number, number>()
  for (const row of sold) out.set(Number(row.k), num(row.qty) - (backMap.get(Number(row.k)) ?? 0))
  return out
}

/** Neto por nombre de categoría (clave `'Sin categoría'` igual que los reportes). */
export function netByCategory(businessId: number, from: Date, to?: Date): Promise<Map<string, NetDimension>> {
  return dimensionRows(businessId, 'category', from, to)
}

/* ──────────────────── Series (día / semana / hora) ──────────────────── */

export type SeriesGranularity = 'day' | 'week' | 'hour' | 'month'

/**
 * Devuelto en USD agrupado con la MISMA expresión SQL que usan los reportes
 * (`DATE_FORMAT`, `WEEK(.,1)`, `HOUR()`), para restar por clave idéntica sin
 * recalcular fechas en JS (eso asumiría que el TZ de Node y el de MySQL
 * coinciden, y estos reportes mezclan rangos UTC con agrupación de servidor).
 */
export async function returnedUsdBySeries(
  businessId: number,
  granularity: SeriesGranularity,
  from: Date,
  to?: Date,
): Promise<Map<string, number>> {
  const to_ = to ?? null
  const rows = await returnedBySeries(businessId, granularity, from, to_ ?? undefined)
  return new Map(Array.from(rows.entries()).map(([k, v]) => [k, v.usd]))
}

export interface ReturnedSeriesBucket {
  usd:  number
  cogs: number
  /** Ingreso devuelto de líneas con costo conocido. */
  costedUsd: number
}

/**
 * Igual que returnedUsdBySeries pero también con el COGS devuelto por bucket,
 * para netear utilidad en series (ej. gráficos de ventas vs utilidad).
 */
export async function returnedBySeries(
  businessId: number,
  granularity: SeriesGranularity,
  from: Date,
  to?: Date,
): Promise<Map<string, ReturnedSeriesBucket>> {
  const to_ = to ?? null
  // sold_at está en UTC: se agrupa en hora del negocio (ver lib/business-day.ts).
  const local = Prisma.sql`DATE_ADD(s.sold_at, INTERVAL ${Prisma.raw(String(businessOffsetHours()))} HOUR)`
  const expr =
    granularity === 'day'   ? Prisma.sql`DATE_FORMAT(${local}, '%Y-%m-%d')` :
    granularity === 'month' ? Prisma.sql`DATE_FORMAT(${local}, '%Y-%m')` :
    granularity === 'week'  ? Prisma.sql`WEEK(${local}, 1)` :
                              Prisma.sql`HOUR(${local})`

  const rows = await prisma.$queryRaw<{ k: string | number; usd: string | null; cogs: string | null; costed: string | null }[]>`
    SELECT ${expr} AS k,
           SUM(ri.total_usd) AS usd,
           SUM(CASE WHEN ri.cost_per_unit_usd IS NOT NULL OR (ln.n = 1 AND ln.unit_cost IS NOT NULL) THEN ri.total_usd ELSE 0 END) AS costed,
           SUM(CASE
                 WHEN ri.cost_per_unit_usd IS NOT NULL THEN ri.qty * ri.cost_per_unit_usd
                 WHEN ln.n = 1 THEN ri.qty * IFNULL(ln.unit_cost, 0)
                 ELSE 0
               END) AS cogs
    FROM return_items ri
    JOIN returns r ON r.id = ri.return_id
    JOIN sales s   ON s.id = r.sale_id
    LEFT JOIN (
      SELECT si.sale_id, si.product_id, COUNT(*) AS n, MIN(si.cost_per_unit_usd) AS unit_cost
      FROM sale_items si
      GROUP BY si.sale_id, si.product_id
    ) ln ON ln.sale_id = s.id AND ln.product_id = ri.product_id
    WHERE r.business_id = ${businessId}
      AND r.status = 'approved'
      AND s.status IN ${REALIZED_SQL}
      AND s.sold_at >= ${from}
      ${to_ ? Prisma.sql`AND s.sold_at < ${to_}` : Prisma.empty}
    GROUP BY k`

  return new Map(rows.map(r => [String(r.k), { usd: num(r.usd), cogs: num(r.cogs), costedUsd: num(r.costed) }]))
}

/* ──────────────────── Caja ──────────────────── */

/**
 * Reembolsos que SALIERON del cajón en el rango. Anclado a `created_at` de la
 * devolución (cuándo salió el dinero), no a la fecha de la venta: devolver hoy
 * algo de ayer deja corto el cajón de HOY.
 *
 * Solo cuenta los de método tipo 'cash'. Las devoluciones previas al estándar
 * (sin método registrado) se siguen contando como efectivo: era la regla
 * vigente cuando se crearon, y cambiarla movería cuadres de caja ya cerrados.
 */
export async function cashRefundTotals(businessId: number, from: Date, to?: Date): Promise<MoneyTotals> {
  const agg = await prisma.return.aggregate({
    where: {
      business_id: businessId,
      status:      'approved',
      created_at:  range(from, to),
      sale:        { status: { in: [...REALIZED_SALE_STATUSES] } },
      OR: [
        { refund_payment_method: { type: 'cash' } },
        { refund_payment_method_id: null },
      ],
    },
    _sum: { total_usd: true, total_bs: true },
  })
  return { usd: r2(num(agg._sum.total_usd)), bs: r2(num(agg._sum.total_bs)) }
}

/**
 * Propinas EN EFECTIVO de ventas de mesa en el rango (restaurante, R4). La propina va fuera de sales.total_usd, así que NO es venta
 * neta; pero el efectivo entró al cajón y mueve el efectivo esperado. Las de tarjeta u otro método no lo mueven. Cuenta SIEMPRE, aunque
 * la venta se anule después: el dinero ya quedó en el cajón (anular la venta no lo saca). Acota por cuándo se registró la propina:
 * pasa `from = opened_at` y `to = closed_at` de la caja para el efectivo esperado de ESE turno.
 */
export async function cashTipTotals(businessId: number, from: Date, to?: Date): Promise<MoneyTotals> {
  const agg = await prisma.saleTip.aggregate({
    where: { business_id: businessId, is_cash: true, created_at: range(from, to) },
    _sum: { amount_usd: true, amount_bs: true },
  })
  return { usd: r2(num(agg._sum.amount_usd)), bs: r2(num(agg._sum.amount_bs)) }
}

/* ───────────────────────── Restaurante (R5) ───────────────────────── */

export interface TableSaleNet {
  saleId:      number
  waiterId:    number | null
  waiterName:  string | null
  areaId:      number | null
  areaName:    string | null
  tableLabel:  string | null
  /** Neto de ESA venta: total − devoluciones aprobadas. La propina NO está aquí (va en cashTipTotals / tipsByWaiter). */
  net:         MoneyTotals
}

/**
 * Ventas de cuentas de mesa en el rango, ya netas de devoluciones aprobadas (mismos filtros de estado y de fecha que netSales).
 * Los reportes del restaurante agrupan estas filas por mesonero o área; ningún endpoint rehace los filtros de status.
 */
export async function tableSalesNet(businessId: number, from: Date, to?: Date): Promise<TableSaleNet[]> {
  const sales = await prisma.sale.findMany({
    where:  { business_id: businessId, table_order_id: { not: null }, status: { in: [...REALIZED_SALE_STATUSES] }, sold_at: range(from, to) },
    select: {
      id: true, total_usd: true, total_bs: true,
      table_order: { select: { waiter_id: true, waiter: { select: { name: true } }, table: { select: { label: true, area_id: true, area: { select: { name: true } } } } } },
    },
    orderBy: { id: 'asc' },
    take: 20_000,
  })
  if (sales.length === 0) return []
  const returns = await prisma.return.groupBy({
    by:    ['sale_id'],
    where: { business_id: businessId, status: 'approved', sale_id: { in: sales.map(x => x.id) } },
    _sum:  { total_usd: true, total_bs: true },
  })
  const back = new Map(returns.map(r => [r.sale_id, { usd: num(r._sum.total_usd), bs: num(r._sum.total_bs) }]))
  return sales.map(x => {
    const b = back.get(x.id) ?? { usd: 0, bs: 0 }
    const o = x.table_order
    return {
      saleId: x.id, waiterId: o?.waiter_id ?? null, waiterName: o?.waiter?.name ?? null,
      areaId: o?.table?.area_id ?? null, areaName: o?.table?.area.name ?? null, tableLabel: o?.table?.label ?? null,
      net: { usd: r2(num(x.total_usd) - b.usd), bs: r2(num(x.total_bs) - b.bs) },
    }
  })
}

export interface TipsByWaiter {
  waiterId:   number | null
  waiterName: string | null
  /** Propina recibida en efectivo (entra al cajón) y en otros métodos, por separado. */
  cash:       MoneyTotals
  other:      MoneyTotals
  count:      number
}

/**
 * Propinas de ventas de mesa en el rango, por mesonero. Mismo criterio que cashTipTotals: cuentan SIEMPRE, aunque la venta se anule después
 * (la propina ya se entregó al mesonero y el dinero quedó en el cajón) y se anclan a cuándo se registró la propina. Siempre aparte de las
 * ventas netas.
 */
export async function tipsByWaiter(businessId: number, from: Date, to?: Date): Promise<TipsByWaiter[]> {
  const tips = await prisma.saleTip.findMany({
    where:  { business_id: businessId, created_at: range(from, to) },
    select: { waiter_id: true, is_cash: true, amount_usd: true, amount_bs: true },
    take: 20_000,
  })
  const ids = Array.from(new Set(tips.flatMap(t => (t.waiter_id === null ? [] : [t.waiter_id]))))
  const users = ids.length > 0 ? await prisma.user.findMany({ where: { business_id: businessId, id: { in: ids } }, select: { id: true, name: true } }) : []
  const names = new Map(users.map(u => [u.id, u.name]))
  const by = new Map<number | null, TipsByWaiter>()
  for (const t of tips) {
    const row = by.get(t.waiter_id) ?? { waiterId: t.waiter_id, waiterName: t.waiter_id === null ? null : names.get(t.waiter_id) ?? null, cash: { usd: 0, bs: 0 }, other: { usd: 0, bs: 0 }, count: 0 }
    const target = t.is_cash ? row.cash : row.other
    target.usd = r2(target.usd + num(t.amount_usd))
    target.bs  = r2(target.bs + num(t.amount_bs))
    row.count += 1
    by.set(t.waiter_id, row)
  }
  return Array.from(by.values())
}

export interface AttendantNet {
  atendioId: number
  /** Cuentas cobradas (ventas realizadas) que abrió/atendió esa persona. */
  count:     number
  /** Ventas netas de esas cuentas (brutas − devoluciones aprobadas), imputadas a la fecha de la venta. */
  net:       MoneyTotals
}

/**
 * Ventas netas por quien atendió la cuenta (Sale.atendio_id: mesero o cajero que abrió la cuenta del Modo Caja / mesero).
 * Base de "Mi turno" y del panel de desempeño del servicio (ticket promedio y mesas atendidas). Mismos criterios que
 * netSales: realizadas, por fecha de la venta, menos devoluciones aprobadas. Ventas sin atendio_id (POS directo) no cuentan.
 */
export async function netSalesByAttendant(businessId: number, from: Date, to?: Date, atendioId?: number): Promise<Map<number, AttendantNet>> {
  const quien = atendioId !== undefined ? { atendio_id: atendioId } : { atendio_id: { not: null } }
  const [ventas, devoluciones] = await Promise.all([
    prisma.sale.groupBy({
      by:     ['atendio_id'],
      where:  { business_id: businessId, status: { in: [...REALIZED_SALE_STATUSES] }, sold_at: range(from, to), ...quien },
      _sum:   { total_usd: true, total_bs: true },
      _count: { id: true },
    }),
    prisma.return.findMany({
      where:  { business_id: businessId, status: 'approved', sale: { status: { in: [...REALIZED_SALE_STATUSES] }, sold_at: range(from, to), ...quien } },
      select: { total_usd: true, total_bs: true, sale: { select: { atendio_id: true } } },
      take:   20_000,
    }),
  ])
  const devuelto = new Map<number, MoneyTotals>()
  for (const d of devoluciones) {
    if (d.sale.atendio_id === null) continue
    const x = devuelto.get(d.sale.atendio_id) ?? { usd: 0, bs: 0 }
    x.usd += num(d.total_usd); x.bs += num(d.total_bs)
    devuelto.set(d.sale.atendio_id, x)
  }
  const out = new Map<number, AttendantNet>()
  for (const v of ventas) {
    if (v.atendio_id === null) continue
    const d = devuelto.get(v.atendio_id) ?? { usd: 0, bs: 0 }
    out.set(v.atendio_id, {
      atendioId: v.atendio_id,
      count:     v._count.id,
      net:       { usd: r2(num(v._sum.total_usd) - d.usd), bs: r2(num(v._sum.total_bs) - d.bs) },
    })
  }
  return out
}

export interface ApprovedReturnRow {
  /** Cuándo se reembolsó — para imputarlo al turno de caja correcto. */
  refunded_at: Date
  /** Cuándo se vendió lo devuelto — para imputar el ingreso al período de la venta. */
  sold_at:     Date | null
  total_usd:   number
  total_bs:    number
  /** true solo si el reembolso salió en efectivo (o es previo al estándar). */
  is_cash:     boolean
}

/**
 * Lista plana de devoluciones aprobadas del rango, para repartirlas en memoria
 * entre varios turnos/días. Una sola query: nunca llamar cashRefundTotals()
 * dentro de un loop (N+1 que .doc/AGENTS.md prohíbe).
 */
export async function approvedReturnsInRange(
  businessId: number,
  from: Date,
  to?: Date,
): Promise<ApprovedReturnRow[]> {
  const rows = await prisma.return.findMany({
    where: {
      business_id: businessId,
      status:      'approved',
      created_at:  to ? { gte: from, lte: to } : { gte: from },
      sale:        { status: { in: [...REALIZED_SALE_STATUSES] } },
    },
    select: {
      created_at:               true,
      total_usd:                true,
      total_bs:                 true,
      refund_payment_method_id: true,
      refund_payment_method:    { select: { type: true } },
      sale:                     { select: { sold_at: true } },
    },
  })

  return rows.map(r => ({
    refunded_at: r.created_at,
    sold_at:     r.sale.sold_at,
    total_usd:   Number(r.total_usd),
    total_bs:    Number(r.total_bs),
    is_cash:     r.refund_payment_method_id === null || r.refund_payment_method?.type === 'cash',
  }))
}

/* ──────────────────── Neto por producto con Bs y filtro de cajero (Métricas) ──────────────────── */

export interface NetProductLine {
  qty: number
  usd: number
  bs:  number
}

/**
 * Unidades y monto netos por product_id en [from, to): ventas realizadas menos devoluciones aprobadas, imputadas a la
 * fecha de la venta (mismo criterio que `dimensionRows`). Extiende `netByProduct` con Bs y filtro por cajero, que Métricas
 * necesita (ver .doc/CONTRATO_METRICAS.md, v1.1). Cuadra al centavo con `netSales`:
 *  - Cada venta reparte su total (con descuento/cargo global) entre sus líneas en proporción a subtotal_usd / subtotal_bs:
 *    monto línea = subtotal_línea × (sales.total / Σ subtotales de la venta). Las UNIDADES no se prorratean.
 *  - Cada devolución reparte `returns.total_usd/bs` entre sus líneas en proporción a `return_items.total_usd`.
 *  - Los montos se devuelven con 4 decimales: redondear por producto antes de sumar descuadra centavos.
 */
export async function netProductLines(
  businessId: number,
  from: Date,
  to: Date,
  cashierId?: number,
): Promise<Map<number, NetProductLine>> {
  const cashier = cashierId ? Prisma.sql`AND s.cashier_id = ${cashierId}` : Prisma.empty

  const [sold, back] = await Promise.all([
    prisma.$queryRaw<{ pid: number; qty: string | null; usd: number | null; bs: number | null }[]>`
      SELECT si.product_id AS pid,
             SUM(si.quantity) AS qty,
             SUM(CAST(si.subtotal_usd AS DOUBLE) * IF(t.su > 0, CAST(s.total_usd AS DOUBLE) / CAST(t.su AS DOUBLE), 1)) AS usd,
             SUM(CAST(si.subtotal_bs  AS DOUBLE) * IF(t.sb > 0, CAST(s.total_bs  AS DOUBLE) / CAST(t.sb AS DOUBLE), 1)) AS bs
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN (
        SELECT x.sale_id, SUM(x.subtotal_usd) AS su, SUM(x.subtotal_bs) AS sb
        FROM sale_items x
        JOIN sales y ON y.id = x.sale_id
        WHERE y.business_id = ${businessId}
          AND y.status IN ${REALIZED_SQL}
          AND y.sold_at >= ${from} AND y.sold_at < ${to}
        GROUP BY x.sale_id
      ) t ON t.sale_id = s.id
      WHERE s.business_id = ${businessId}
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from} AND s.sold_at < ${to}
        ${cashier}
      GROUP BY si.product_id`,

    prisma.$queryRaw<{ pid: number; qty: string | null; usd: number | null; bs: number | null }[]>`
      SELECT ri.product_id AS pid,
             SUM(ri.qty) AS qty,
             SUM(CAST(r.total_usd AS DOUBLE) * CAST(ri.total_usd AS DOUBLE) / CAST(rt.sum_usd AS DOUBLE)) AS usd,
             SUM(CAST(r.total_bs  AS DOUBLE) * CAST(ri.total_usd AS DOUBLE) / CAST(rt.sum_usd AS DOUBLE)) AS bs
      FROM return_items ri
      JOIN returns r ON r.id = ri.return_id
      JOIN sales s   ON s.id = r.sale_id
      JOIN (
        SELECT z.return_id, SUM(z.total_usd) AS sum_usd
        FROM return_items z
        JOIN returns w ON w.id = z.return_id
        JOIN sales y ON y.id = w.sale_id AND y.sold_at >= ${from} AND y.sold_at < ${to}
        WHERE w.business_id = ${businessId}
        GROUP BY z.return_id
      ) rt ON rt.return_id = r.id AND rt.sum_usd > 0
      WHERE r.business_id = ${businessId}
        AND r.status = 'approved'
        AND s.status IN ${REALIZED_SQL}
        AND s.sold_at >= ${from} AND s.sold_at < ${to}
        ${cashier}
      GROUP BY ri.product_id`,
  ])

  const r4 = (x: number): number => Math.round(x * 10000) / 10000
  const backMap = new Map(back.map(b => [Number(b.pid), b]))
  const out = new Map<number, NetProductLine>()
  for (const row of sold) {
    const b = backMap.get(Number(row.pid))
    out.set(Number(row.pid), {
      qty: Math.round((num(row.qty) - num(b?.qty)) * 1000) / 1000,
      usd: r4(num(row.usd) - num(b?.usd)),
      bs:  r4(num(row.bs)  - num(b?.bs)),
    })
  }
  return out
}
