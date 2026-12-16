import './helpers/cargar-env' // primero: .env.local/.env y TZ=America/Caracas antes de crear Prisma
import { prisma } from '../src/lib/prisma'
import { signToken } from '../src/lib/auth'

/**
 * PRUEBA DE CONSISTENCIA DEL ESTÁNDAR CONTABLE (npm run test:consistency)
 *
 * Verifica contra DB real que ventas netas, COGS y efectivo esperado coinciden
 * entre caja, reportes, dashboard, analytics y finanzas, en escenarios con
 * devoluciones. Crea sus propios datos y los borra al final (bloque finally).
 *
 * Requiere el server de desarrollo corriendo:
 *   npx next dev -p 3019     (o BASE_URL=http://localhost:3000 npm run test:consistency)
 *
 * Sale con código 1 si algo difiere.
 *
 * Negocio: TEST_BUSINESS_ID si se define; si no, "ZZ Consistencia" (slug zz-consistencia), que se crea solo
 * (idempotente) con admin, efectivo, Zelle y un producto simple. Nunca un negocio real (33, 55, 87).
 */
const ZZ_SLUG = 'zz-consistencia'
let BID = Number(process.env.TEST_BUSINESS_ID ?? 0)
const BASE  = process.env.BASE_URL ?? 'http://localhost:3019'
const RATE  = 100

interface Ctx {
  userId:        number
  cashMethodId:  number
  otherMethodId: number
  productId:     number
}

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const r2  = (x: number) => Math.round(x * 100) / 100
const sum = (xs: number[]) => r2(xs.reduce((a, b) => a + b, 0))

const results: { ok: boolean; label: string; got: unknown; want: unknown }[] = []
function check(label: string, got: unknown, want: unknown): void {
  results.push({ ok: JSON.stringify(got) === JSON.stringify(want), label, got, want })
}
/** Compara con tolerancia de centavo, para no fallar por redondeo de Decimal. */
function checkNear(label: string, got: number, want: number): void {
  results.push({ ok: Math.abs(got - want) < 0.02, label, got, want })
}

/** Crea (si falta) el negocio propio de la prueba y devuelve su id. Solo escribe filas de ese negocio ZZ. */
async function ensureZzBusiness(): Promise<number> {
  // Plan Negocio Activo: /api/finanzas/* lo exige (403 PLAN_LIMIT sin él).
  const found = await prisma.business.findFirst({ where: { catalog_slug: ZZ_SLUG }, select: { id: true } })
  const bid = found?.id ?? (await prisma.business.create({
    data: { name: 'ZZ Consistencia', email: 'zz-consistencia@zz.test', catalog_slug: ZZ_SLUG, catalog_plan: 'negocio_activo', onboarding_completed: true, settings: {} },
    select: { id: true },
  })).id
  if (found) await prisma.business.update({ where: { id: bid }, data: { catalog_plan: 'negocio_activo' } })
  // Contraseña inválida a propósito: la prueba firma su propio JWT, nadie inicia sesión con este usuario.
  if (!await prisma.user.findFirst({ where: { business_id: bid, role: 'admin' }, select: { id: true } })) {
    await prisma.user.create({ data: { business_id: bid, name: 'ZZ Consistencia Admin', email: 'zz-consistencia-admin@zz.test', password: '!no-login', role: 'admin' } })
  }
  if (!await prisma.paymentMethod.findFirst({ where: { business_id: bid, type: 'cash' }, select: { id: true } })) {
    await prisma.paymentMethod.create({ data: { business_id: bid, name: 'Efectivo USD', type: 'cash', sort_order: 1, is_active: true } })
  }
  if (!await prisma.paymentMethod.findFirst({ where: { business_id: bid, type: { not: 'cash' } }, select: { id: true } })) {
    await prisma.paymentMethod.create({ data: { business_id: bid, name: 'Zelle', type: 'zelle', sort_order: 2, is_active: true } })
  }
  if (!await prisma.product.findFirst({ where: { business_id: bid, active: true, product_type: 'simple' }, select: { id: true } })) {
    await prisma.product.create({ data: { business_id: bid, name: 'ZZ Consistencia Producto', price_per_unit_usd: 10, cost_per_unit_usd: 4, active: true } })
  }
  return bid
}

async function resolveCtx(): Promise<Ctx> {
  const user  = await prisma.user.findFirst({ where: { business_id: BID, role: { in: ['admin', 'super_admin'] } }, select: { id: true } })
  const cash  = await prisma.paymentMethod.findFirst({ where: { business_id: BID, type: 'cash' }, select: { id: true } })
  const other = await prisma.paymentMethod.findFirst({ where: { business_id: BID, type: { not: 'cash' } }, select: { id: true } })
  const product = await prisma.product.findFirst({
    where:  { business_id: BID, active: true, product_type: 'simple' },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  if (!user || !cash || !other || !product) {
    throw new Error(`Faltan datos base en el negocio ${BID}: se necesitan un admin, un método de pago 'cash', otro método no-cash y un producto simple activo.`)
  }
  return { userId: user.id, cashMethodId: cash.id, otherMethodId: other.id, productId: product.id }
}

async function main(): Promise<void> {
  if (!BID) BID = await ensureZzBusiness()
  const ctx = await resolveCtx()
  const token = await signToken({ userId: ctx.userId, businessId: BID, role: 'admin', name: 'Test Consistencia' })
  const headers = { Cookie: `activopos_session=${token}`, 'Content-Type': 'application/json' }

  const api = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${BASE}${path}`, { headers })
    if (!res.ok) throw new Error(`GET ${path} -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`)
    return await res.json() as T
  }

  const created: { sales: number[]; returns: number[]; registers: number[]; products: number[]; variants: number[]; orders: number[]; methods: number[] } =
    { sales: [], returns: [], registers: [], products: [], variants: [], orders: [], methods: [] }

  /** Venta de `qty` x `price` cobrada en efectivo. `duplicateLines` parte el mismo producto en 2 líneas con costos distintos. */
  const mkSale = async (ticket: string, soldAt: Date, qty: number, price: number, opts?: { duplicateLines?: boolean; unknownCost?: boolean }) => {
    const totalUsd = qty * price
    const items = opts?.duplicateLines
      // Mismo producto en 2 líneas: es el caso en que (sale_id, product_id) no
      // identifica la línea y /api/returns debe exigir sale_item_id.
      ? [
          { quantity: qty / 2, cost: 4 as number | null },
          { quantity: qty / 2, cost: 6 as number | null },
        ]
      // unknownCost: producto con costo DESCONOCIDO (SaleItem.cost_per_unit_usd NULL, p. ej. cost_unknown).
      : [{ quantity: qty, cost: opts?.unknownCost ? null : 4 }]

    const sale = await prisma.sale.create({
      data: {
        business_id: BID, cashier_id: ctx.userId, ticket_number: ticket, status: 'paid',
        total_usd: totalUsd, total_bs: totalUsd * RATE, rate_used: RATE, sold_at: soldAt,
        items: {
          create: items.map(it => ({
            product_id:         ctx.productId,
            product_name:       'Test Consistencia',
            sale_mode:          'unit',
            unit_label:         'und',
            quantity:           it.quantity,
            price_per_unit_usd: price,
            cost_per_unit_usd:  it.cost,
            subtotal_usd:       it.quantity * price,
            subtotal_bs:        it.quantity * price * RATE,
            rate_used:          RATE,
          })),
        },
        payments: { create: [{ payment_method_id: ctx.cashMethodId, amount_bs: totalUsd * RATE, amount_usd: totalUsd, rate_used: RATE }] },
      },
      select: { id: true, items: { select: { id: true, cost_per_unit_usd: true }, orderBy: { id: 'asc' } } },
    })
    created.sales.push(sale.id)
    return sale
  }

  const doReturn = async (
    saleId: number,
    items: { product_id: number; qty: number; sale_item_id?: number }[],
    refundMethodId: number,
    opts?: { restoresStock?: boolean },
  ) => {
    const res = await fetch(`${BASE}/api/returns`, {
      method: 'POST', headers,
      body: JSON.stringify({ sale_id: saleId, reason: 'test:consistency', restores_stock: opts?.restoresStock ?? false, refund_payment_method_id: refundMethodId, items }),
    })
    const body = await res.json() as { return?: { id: number }; error?: string }
    if (body.return?.id) created.returns.push(body.return.id)
    return { status: res.status, body }
  }

  /** Totales "antes" de crear datos: el test compara DELTAS, asi no depende de
   *  lo que ya tenga el negocio (ventas viejas del mismo dia o mes). */
  const snapshot = async (today: Date, tomorrow: Date) => {
    const [day, daily, range, monthly, kpis, charts, summary, fin] = await Promise.all([
      api<{ summary: { cobrado_usd: number; utilidad_usd: number; costo_invertido_usd: number } }>(`/api/reports/day?date=${ymd(today)}`),
      api<{ total_usd: number; items_sold: number }>(`/api/reports/daily?date=${ymd(today)}`),
      api<{ total_usd: number; profit_usd: number }>(`/api/reports/range?from=${ymd(today)}&to=${ymd(today)}`),
      api<{ total_usd: number }>(`/api/reports/monthly?period=${ymd(today).slice(0, 7)}`),
      api<{ kpis: { cobrado_usd: number; utilidad_usd: number } }>('/api/dashboard/kpis'),
      api<{ ops: { sales_hoy: number } }>('/api/dashboard/charts?period=7d'),
      api<{ ventas: { total_usd: number; items_sold: number }; resultado: { costo_ventas_usd: number; utilidad_bruta_usd: number } }>(`/api/analytics/summary?from=${ymd(today)}&to=${ymd(tomorrow)}`),
      api<{ ingresos: { ventas_usd: number } }>(`/api/finanzas/resumen?from=${ymd(today)}&to=${ymd(tomorrow)}`),
    ])
    return {
      dayCobrado:   day.summary.cobrado_usd,
      dayUtilidad:  day.summary.utilidad_usd,
      dayCogs:      day.summary.costo_invertido_usd,
      dailyTotal:   daily.total_usd,
      dailyItems:   daily.items_sold,
      rangeTotal:   range.total_usd,
      rangeProfit:  range.profit_usd,
      monthlyTotal: monthly.total_usd,
      kpisCobrado:  kpis.kpis.cobrado_usd,
      kpisUtilidad: kpis.kpis.utilidad_usd,
      chartsHoy:    charts.ops.sales_hoy,
      sumVentas:    summary.ventas.total_usd,
      sumItems:     summary.ventas.items_sold,
      sumCogs:      summary.resultado.costo_ventas_usd,
      sumUtilidad:  summary.resultado.utilidad_bruta_usd,
      finVentas:    fin.ingresos.ventas_usd,
    }
  }

  try {
    // -- Caja de prueba (las ventas se fechan DESPUES de abrirla) --
    const register = await prisma.cashRegister.create({
      data: { business_id: BID, cashier_id: ctx.userId, opening_amount_bs: 0, opening_amount_usd: 0, rate_at_open: RATE },
      select: { id: true, opened_at: true },
    })
    created.registers.push(register.id)
    const today     = new Date(register.opened_at.getTime() + 1000)
    const yesterday = new Date(today.getTime() - 86_400_000)
    const tomorrow  = new Date(today.getTime() + 86_400_000)

    const base = await snapshot(today, tomorrow)

    // -- Escenario 1: 4 x $10, devolver 1 en EFECTIVO --
    const saleA = await mkSale('T-CONS-A', today, 4, 10)
    const retA  = await doReturn(saleA.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId)
    check('e1 devolución aceptada (HTTP 201)', retA.status, 201)

    // Todas las superficies para el MISMO dia
    const caja    = await api<{ turnoStats: { totalVentasUsd: number; efectivoEsperado: number } }>('/api/cash/status')
    const now     = await snapshot(today, tomorrow)
    const daily   = await api<{ by_category: { total_usd: number }[]; top_products: { total_usd: number; quantity: number }[]; hourly_sales: { total_usd: number }[] }>(`/api/reports/daily?date=${ymd(today)}`)
    const day     = await api<{ by_category: { vendido_usd: number }[] }>(`/api/reports/day?date=${ymd(today)}`)
    const range   = await api<{ by_day: { total_usd: number }[] }>(`/api/reports/range?from=${ymd(today)}&to=${ymd(today)}`)
    const monthly = await api<{ total_usd: number; by_day: { total_usd: number }[]; by_week: { total_usd: number }[] }>(`/api/reports/monthly?period=${ymd(today).slice(0, 7)}`)
    const tops    = await api<{ products: { id: number; qty_sold: number; total_usd: number }[] }>(`/api/analytics/top-products?from=${ymd(today)}&to=${ymd(tomorrow)}`)

    const NETO = 30 // 4x$10 - 1x$10
    const d = (k: keyof typeof base) => r2(now[k] - base[k])

    // La caja es nueva: ahi el absoluto ES el neto del turno.
    check('e1 caja ventas netas', caja.turnoStats.totalVentasUsd, NETO)
    check('e1 reports/day cobrado', d('dayCobrado'), NETO)
    check('e1 reports/daily total', d('dailyTotal'), NETO)
    check('e1 reports/range total', d('rangeTotal'), NETO)
    check('e1 reports/monthly total', d('monthlyTotal'), NETO)
    check('e1 dashboard/kpis cobrado', d('kpisCobrado'), NETO)
    check('e1 dashboard/charts ventas hoy', d('chartsHoy'), NETO)
    check('e1 analytics/summary ventas', d('sumVentas'), NETO)
    checkNear('e1 finanzas/resumen ventas', d('finVentas'), NETO)
    check('e1 caja == reports/daily', caja.turnoStats.totalVentasUsd, d('dailyTotal'))

    // Total == suma de desgloses (identidad: vale con cualquier dato previo)
    check('e1 daily: suma categorias == total', sum(daily.by_category.map(c => c.total_usd)), now.dailyTotal)
    check('e1 daily: suma top products == total', sum(daily.top_products.map(p => p.total_usd)), now.dailyTotal)
    check('e1 daily: suma horas == total', sum(daily.hourly_sales.map(h => h.total_usd)), now.dailyTotal)
    check('e1 day: suma categorias == total', sum(day.by_category.map(c => c.vendido_usd)), now.dayCobrado)
    check('e1 monthly: suma dias == total', sum(monthly.by_day.map(x => x.total_usd)), monthly.total_usd)
    check('e1 monthly: suma semanas == total', sum(monthly.by_week.map(w => w.total_usd)), monthly.total_usd)
    check('e1 range: suma dias == total', sum(range.by_day.map(x => x.total_usd)), now.rangeTotal)

    // Unidades netas (4 vendidas - 1 devuelta)
    check('e1 daily items_sold neto', d('dailyItems'), 3)
    check('e1 analytics/summary items', d('sumItems'), 3)
    const mine = tops.products.find(p => p.id === ctx.productId)
    check('e1 top-products incluye el producto neto', [mine !== undefined, (mine?.qty_sold ?? 0) > 0], [true, true])

    // COGS neto: 4 x $4 - 1 x $4 = $12 ; utilidad = 30 - 12 = 18
    check('e1 reports/day COGS neto', d('dayCogs'), 12)
    check('e1 reports/day utilidad neta', d('dayUtilidad'), 18)
    check('e1 reports/range utilidad neta', d('rangeProfit'), 18)
    check('e1 dashboard/kpis utilidad neta', d('kpisUtilidad'), 18)
    check('e1 analytics/summary COGS neto', d('sumCogs'), 12)
    check('e1 analytics/summary utilidad bruta', d('sumUtilidad'), 18)

    // Efectivo: cobro Bs 4.000 y reembolso Bs 1.000 en efectivo
    check('e1 efectivo esperado', caja.turnoStats.efectivoEsperado, 3000)

    // ── Escenario 2: reembolso NO efectivo -> no toca el cajón ──
    const efectivoAntes = caja.turnoStats.efectivoEsperado
    const saleNoCash = await mkSale('T-CONS-NC', today, 4, 10)
    const retNoCash  = await doReturn(saleNoCash.id, [{ product_id: ctx.productId, qty: 1 }], ctx.otherMethodId)
    check('e2 devolución no-efectivo aceptada', retNoCash.status, 201)
    const caja2 = await api<{ turnoStats: { efectivoEsperado: number; totalVentasUsd: number } }>('/api/cash/status')
    // Entró Bs 4.000 de la venta nueva; el reembolso salió por otro método.
    check('e2 reembolso no-efectivo NO baja el cajón', caja2.turnoStats.efectivoEsperado, efectivoAntes + 4000)
    check('e2 ventas netas sí bajan por lo devuelto', caja2.turnoStats.totalVentasUsd, NETO + 30)

    // ── Escenario 3: devolución TOTAL -> la venta sale de todos lados ──
    const ventasAntes = caja2.turnoStats.totalVentasUsd
    const saleTotal = await mkSale('T-CONS-TOT', today, 4, 10)
    const retTotal  = await doReturn(saleTotal.id, [{ product_id: ctx.productId, qty: 4 }], ctx.cashMethodId)
    check('e3 devolución total aceptada', retTotal.status, 201)
    const saleTotalRow = await prisma.sale.findUnique({ where: { id: saleTotal.id }, select: { status: true } })
    check('e3 la venta queda returned', saleTotalRow?.status, 'returned')
    const caja3 = await api<{ turnoStats: { totalVentasUsd: number } }>('/api/cash/status')
    check('e3 ventas netas no cambian (la venta desaparece)', caja3.turnoStats.totalVentasUsd, ventasAntes)

    // ── Escenario 4: venta sin devolución -> suma completa ──
    await mkSale('T-CONS-SIN', today, 4, 10)
    const caja4 = await api<{ turnoStats: { totalVentasUsd: number } }>('/api/cash/status')
    check('e4 venta sin devolución suma completa', caja4.turnoStats.totalVentasUsd, ventasAntes + 40)

    // -- Igualdad entre superficies: todas deben moverse LO MISMO --
    const agree = async (label: string) => {
      const cj = await api<{ turnoStats: { totalVentasUsd: number } }>('/api/cash/status')
      const sn = await snapshot(today, tomorrow)
      const dd = (k: keyof typeof base) => r2(sn[k] - base[k])
      check(`${label} caja == reports/daily`, cj.turnoStats.totalVentasUsd, dd('dailyTotal'))
      check(`${label} reports/daily == reports/day`, dd('dailyTotal'), dd('dayCobrado'))
      check(`${label} reports/daily == reports/range`, dd('dailyTotal'), dd('rangeTotal'))
      check(`${label} reports/daily == reports/monthly`, dd('dailyTotal'), dd('monthlyTotal'))
      check(`${label} reports/daily == dashboard/kpis`, dd('dailyTotal'), dd('kpisCobrado'))
      check(`${label} reports/daily == dashboard/charts`, dd('dailyTotal'), dd('chartsHoy'))
      check(`${label} reports/daily == analytics/summary`, dd('dailyTotal'), dd('sumVentas'))
      checkNear(`${label} reports/daily == finanzas/resumen`, dd('dailyTotal'), dd('finVentas'))
    }
    await agree('e4')

    // -- Escenario 7: DOS devoluciones parciales sobre la MISMA venta --
    // (la primera en efectivo, la segunda no; la segunda completa -> returned)
    const sale7 = await mkSale('T-CONS-2DEV', today, 4, 10)
    const r7a = await doReturn(sale7.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId, { restoresStock: true })
    check('e7 primera devolucion aceptada', r7a.status, 201)
    const st7a = await prisma.sale.findUnique({ where: { id: sale7.id }, select: { status: true } })
    check('e7 queda partial_return tras la primera', st7a?.status, 'partial_return')

    // Contrato: el endpoint de busqueda expone lo devolvible POR LINEA.
    // Tras devolver 1 de 4, la linea debe decir vendida 4, devuelta 1, devolvible 3.
    const busqueda = await api<{
      sales: { id: number; status: string; items: { sale_item_id: number; qty_sold: number; qty_returned: number; qty_returnable: number }[] }[]
    }>(`/api/sales?status=paid,partial_return&ticket=T-CONS-2DEV&limit=1`)
    const vendida = busqueda.sales[0]
    const linea   = vendida?.items[0]
    check('contrato busqueda: encuentra la venta partial_return', [vendida?.id, vendida?.status], [sale7.id, 'partial_return'])
    check('contrato busqueda: linea con sale_item_id / vendida / devuelta / devolvible',
      [linea?.sale_item_id === sale7.items[0].id, linea?.qty_sold, linea?.qty_returned, linea?.qty_returnable],
      [true, 4, 1, 3])

    // Contrato: GET /api/returns trae refund_payment_method {id, name, type}
    const listado = await api<{
      returns: { id: number; refund_payment_method: { id: number; name: string; type: string } | null }[]
    }>('/api/returns?limit=5')
    const miDev = listado.returns.find(r => r.id === (r7a.body as { return?: { id: number } }).return?.id)
    check('contrato listado: refund_payment_method {id, name, type}',
      [miDev?.refund_payment_method?.id, typeof miDev?.refund_payment_method?.name, miDev?.refund_payment_method?.type],
      [ctx.cashMethodId, 'string', 'cash'])


    // La venta YA es partial_return: la segunda devolucion debe ser aceptada.
    const r7b = await doReturn(sale7.id, [{ product_id: ctx.productId, qty: 3 }], ctx.otherMethodId, { restoresStock: true })
    check('e7 segunda devolucion sobre partial_return aceptada', r7b.status, 201)
    const st7b = await prisma.sale.findUnique({ where: { id: sale7.id }, select: { status: true } })
    check('e7 al completarse pasa a returned', st7b?.status, 'returned')

    // Contrato: la respuesta del POST trae la venta {id, ticket_number}
    const bodyWithSale = r7b.body as { sale?: { id: number; ticket_number: string } }
    check('e7 POST devuelve sale {id, ticket_number}', [bodyWithSale.sale?.id, typeof bodyWithSale.sale?.ticket_number], [sale7.id, 'string'])

    // Stock: UNA entrada de inventario por devolucion (qty 1 y qty 3)
    const entradas7 = await prisma.inventoryEntry.findMany({
      where:  { business_id: BID, product_id: ctx.productId, entry_type: 'return', notes: { in: created.returns.map(id => `DEVOLUCIÓN #${id}`) } },
      select: { quantity: true, notes: true },
    })
    const qtys7 = entradas7.map(e => Number(e.quantity)).sort((a, b) => a - b)
    check('e7 stock restaurado una vez por devolucion (1 y 3)', qtys7.slice(-2), [1, 3])

    // Ya no queda nada devolvible -> 409
    const r7c = await doReturn(sale7.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId)
    check('e7 tercera devolucion rechazada (409)', r7c.status, 409)

    // -- Escenario 8: sobredevolucion rechazada con 422 --
    const sale8 = await mkSale('T-CONS-OVER', today, 4, 10)
    const r8a = await doReturn(sale8.id, [{ product_id: ctx.productId, qty: 3 }], ctx.cashMethodId)
    check('e8 primera devolucion de 3 aceptada', r8a.status, 201)
    const r8b = await doReturn(sale8.id, [{ product_id: ctx.productId, qty: 2 }], ctx.cashMethodId)
    check('e8 devolver 2 cuando solo queda 1 -> 422', r8b.status, 422)
    const st8 = await prisma.sale.findUnique({ where: { id: sale8.id }, select: { status: true } })
    check('e8 la venta sigue partial_return', st8?.status, 'partial_return')

    // -- Escenario 9: dos devoluciones SIMULTANEAS no sobredevuelven --
    const sale9 = await mkSale('T-CONS-RACE', today, 4, 10)
    const [r9a, r9b] = await Promise.all([
      doReturn(sale9.id, [{ product_id: ctx.productId, qty: 3 }], ctx.cashMethodId),
      doReturn(sale9.id, [{ product_id: ctx.productId, qty: 3 }], ctx.cashMethodId),
    ])
    const codes9 = [r9a.status, r9b.status].sort((a, b) => a - b)
    check('e9 solo una de las dos simultaneas pasa', [codes9[0], codes9[1] >= 400], [201, true])
    const devuelto9 = await prisma.returnItem.aggregate({
      where: { return: { sale_id: sale9.id, status: 'approved' } },
      _sum:  { qty: true },
    })
    check('e9 no se sobredevolvio (3 de 4)', Number(devuelto9._sum.qty ?? 0), 3)

    await agree('e9')

    // ── Escenario 5: venta de AYER devuelta HOY (doble anclaje) ──
    const efectivoAntes5 = (await api<{ turnoStats: { efectivoEsperado: number } }>('/api/cash/status')).turnoStats.efectivoEsperado
    const saleAyer = await mkSale('T-CONS-AYER', yesterday, 4, 10)
    await doReturn(saleAyer.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId)
    const dailyAyer = await api<{ total_usd: number }>(`/api/reports/daily?date=${ymd(yesterday)}`)
    const efectivoDespues5 = (await api<{ turnoStats: { efectivoEsperado: number } }>('/api/cash/status')).turnoStats.efectivoEsperado
    check('e5 el reporte de AYER queda neto', dailyAyer.total_usd, NETO)
    check('e5 el reembolso baja el cajón de HOY', efectivoAntes5 - efectivoDespues5, 1000)

    // ── Escenario 6: línea duplicada del mismo producto ──
    const saleDup = await mkSale('T-CONS-DUP', today, 4, 10, { duplicateLines: true })
    const sinLinea = await doReturn(saleDup.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId)
    check('e6 sin sale_item_id responde 422', sinLinea.status, 422)
    const conLinea = await doReturn(
      saleDup.id,
      [{ product_id: ctx.productId, qty: 1, sale_item_id: saleDup.items[0].id }],
      ctx.cashMethodId,
    )
    check('e6 con sale_item_id es aceptada', conLinea.status, 201)
    const riRow = await prisma.returnItem.findFirst({
      where:  { return_id: conLinea.body.return?.id },
      select: { sale_item_id: true, cost_per_unit_usd: true },
    })
    check('e6 guarda la línea devuelta', riRow?.sale_item_id, saleDup.items[0].id)
    check('e6 guarda el costo de ESA línea (4, no 6)', Number(riRow?.cost_per_unit_usd ?? 0), 4)

    // ── Escenario 10: devolver una línea con VARIANTE restaura su stock ──
    // El stock de una talla vive en product_variants.stock, no en el agregado
    // de inventory_entries del padre (que en un producto con tallas se queda en
    // 0). Si la devolución no lo restaura, la talla queda corta para siempre y
    // el catálogo la pinta agotada.
    const prodVar = await prisma.product.create({
      data: { business_id: BID, name: 'Test Consistencia Variante', price_per_unit_usd: 10, cost_per_unit_usd: 4, active: true, has_variants: true },
      select: { id: true },
    })
    created.products.push(prodVar.id)
    const talla = await prisma.productVariant.create({
      data: { product_id: prodVar.id, tipo: 'talla', valor: 'M', stock: 10 },
      select: { id: true, stock: true },
    })
    created.variants.push(talla.id)
    const saleVar = await prisma.sale.create({
      data: {
        business_id: BID, cashier_id: ctx.userId, ticket_number: 'T-CONS-VAR', status: 'paid',
        total_usd: 20, total_bs: 20 * RATE, rate_used: RATE, sold_at: today,
        items: {
          create: [{
            product_id: prodVar.id, product_name: 'Test Consistencia Variante', sale_mode: 'unit', unit_label: 'und',
            quantity: 2, price_per_unit_usd: 10, cost_per_unit_usd: 4, subtotal_usd: 20, subtotal_bs: 20 * RATE,
            rate_used: RATE, variant_id: talla.id,
          }],
        },
        payments: { create: [{ payment_method_id: ctx.cashMethodId, amount_bs: 20 * RATE, amount_usd: 20, rate_used: RATE }] },
      },
      select: { id: true, items: { select: { id: true } } },
    })
    created.sales.push(saleVar.id)
    const stockVarAntes = (await prisma.productVariant.findUnique({ where: { id: talla.id }, select: { stock: true } }))!.stock
    const retVar = await doReturn(
      saleVar.id,
      [{ product_id: prodVar.id, qty: 1, sale_item_id: saleVar.items[0].id }],
      ctx.cashMethodId,
      { restoresStock: true },
    )
    const stockVarDespues = (await prisma.productVariant.findUnique({ where: { id: talla.id }, select: { stock: true } }))!.stock
    check('e10 devolución de línea con variante aceptada', retVar.status, 201)
    check('e10 restaura product_variants.stock (+1)', stockVarDespues - stockVarAntes, 1)

    // ── Escenario 11: devolución legacy AMBIGUA no borra el ingreso ──
    // Una devolución previa al estándar (sin sale_item_id) de un producto que
    // está en 2 líneas deja esas líneas sin devolvible determinable. Al devolver
    // OTRA línea, la venta NO puede quedar 'returned' (estado excluido del
    // estándar): se perdería el ingreso de lo que nunca se devolvió.
    const prodB = await prisma.product.create({
      data: { business_id: BID, name: 'Test Consistencia B', price_per_unit_usd: 10, cost_per_unit_usd: 4, active: true },
      select: { id: true },
    })
    created.products.push(prodB.id)
    const baseAmb = await snapshot(today, tomorrow)
    const line = (productId: number, cost: number) => ({
      product_id: productId, product_name: 'Test Consistencia', sale_mode: 'unit', unit_label: 'und',
      quantity: 1, price_per_unit_usd: 10, cost_per_unit_usd: cost, subtotal_usd: 10, subtotal_bs: 10 * RATE, rate_used: RATE,
    })
    const saleAmb = await prisma.sale.create({
      data: {
        business_id: BID, cashier_id: ctx.userId, ticket_number: 'T-CONS-AMB', status: 'paid',
        total_usd: 30, total_bs: 30 * RATE, rate_used: RATE, sold_at: today,
        // ctx.productId en DOS líneas (costos distintos) + prodB en una.
        items: { create: [line(ctx.productId, 4), line(ctx.productId, 6), line(prodB.id, 4)] },
        payments: { create: [{ payment_method_id: ctx.cashMethodId, amount_bs: 30 * RATE, amount_usd: 30, rate_used: RATE }] },
      },
      select: { id: true, items: { select: { id: true, product_id: true }, orderBy: { id: 'asc' } } },
    })
    created.sales.push(saleAmb.id)
    // Devolución legacy: aprobada, de 1 unidad del producto duplicado, SIN línea.
    const legacy = await prisma.return.create({
      data: {
        business_id: BID, sale_id: saleAmb.id, reason: 'legacy previa al estandar', status: 'approved',
        total_usd: 10, total_bs: 10 * RATE, rate_used: RATE, restores_stock: false, created_by: ctx.userId,
        items: { create: [{ product_id: ctx.productId, qty: 1, price_usd: 10, total_usd: 10 }] },
      },
      select: { id: true },
    })
    created.returns.push(legacy.id)
    await prisma.sale.update({ where: { id: saleAmb.id }, data: { status: 'partial_return' } })

    const lineB = saleAmb.items.find(i => i.product_id === prodB.id)!
    const retAmb = await doReturn(saleAmb.id, [{ product_id: prodB.id, qty: 1, sale_item_id: lineB.id }], ctx.cashMethodId)
    const stAmb  = await prisma.sale.findUnique({ where: { id: saleAmb.id }, select: { status: true } })
    const nowAmb = await snapshot(today, tomorrow)
    check('e11 devolución de la otra línea aceptada', retAmb.status, 201)
    check('e11 la venta sigue partial_return (no returned)', stAmb?.status, 'partial_return')
    // 30 vendidos - 10 legacy - 10 de esta devolución = 10 que NO se devolvió.
    check('e11 el ingreso no devuelto sigue contando', r2(nowAmb.dailyTotal - baseAmb.dailyTotal), 10)

    // ── Falta el método de reembolso -> 4xx ──
    const saleSinMetodo = await mkSale('T-CONS-NOM', today, 4, 10)
    const resSinMetodo = await fetch(`${BASE}/api/returns`, {
      method: 'POST', headers,
      body: JSON.stringify({ sale_id: saleSinMetodo.id, reason: 'test:consistency', items: [{ product_id: ctx.productId, qty: 1 }] }),
    })
    check('sin refund_payment_method_id responde 4xx', resSinMetodo.status >= 400 && resSinMetodo.status < 500, true)

    // ── e12: costo DESCONOCIDO (cost NULL): el ingreso suma a ventas pero NO es utilidad (ni sube ni baja al devolver) ──
    const baseUnk = await snapshot(today, tomorrow)
    const saleUnk = await mkSale('T-CONS-UNK', today, 4, 10, { unknownCost: true })
    const afterUnk = await snapshot(today, tomorrow)
    check('e12 las ventas netas sí suben (+40)', r2(afterUnk.dailyTotal - baseUnk.dailyTotal), 40)
    check('e12 utilidad (reports/range) no sube', r2(afterUnk.rangeProfit - baseUnk.rangeProfit), 0)
    check('e12 utilidad (dashboard/kpis) no sube', r2(afterUnk.kpisUtilidad - baseUnk.kpisUtilidad), 0)
    check('e12 utilidad bruta (analytics) no sube', r2(afterUnk.sumUtilidad - baseUnk.sumUtilidad), 0)
    check('e12 el COGS no cambia', r2(afterUnk.sumCogs - baseUnk.sumCogs), 0)
    const retUnk = await doReturn(saleUnk.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId)
    check('e12 devolución aceptada (HTTP 201)', retUnk.status, 201)
    const afterRetUnk = await snapshot(today, tomorrow)
    check('e12 devolver baja las ventas (+30 netas)', r2(afterRetUnk.dailyTotal - baseUnk.dailyTotal), 30)
    check('e12 devolver no crea utilidad negativa (range)', r2(afterRetUnk.rangeProfit - baseUnk.rangeProfit), 0)
    check('e12 devolver no crea utilidad negativa (kpis)', r2(afterRetUnk.kpisUtilidad - baseUnk.kpisUtilidad), 0)

    // ── e13: Cashea RECHAZADO cobrado después. Venta $100 = $40 efectivo + $60 Cashea; se rechaza y el cliente abona $60 en efectivo.
    //    El abono es un SaleAbono de la venta ORIGINAL: no duplica el ingreso, solo mueve el efectivo esperado. ──
    const finMethod = await prisma.paymentMethod.create({ data: { business_id: BID, name: 'T-CONS Cashea', type: 'other', is_financing: true, is_active: true }, select: { id: true } })
    created.methods.push(finMethod.id)
    const mkCashea = async (ticket: string) => {
      const s = await mkSale(ticket, today, 1, 100)
      await prisma.salePayment.deleteMany({ where: { sale_id: s.id } })
      await prisma.salePayment.createMany({ data: [
        { sale_id: s.id, payment_method_id: ctx.cashMethodId, amount_bs: 40 * RATE, amount_usd: 40, rate_used: RATE },
        { sale_id: s.id, payment_method_id: finMethod.id,     amount_bs: 60 * RATE, amount_usd: 60, rate_used: RATE },
      ] })
      const o = await prisma.order.create({
        data: { business_id: BID, order_number: `T-${ticket}`, status: 'received', total_usd: 100, total_bs: 100 * RATE, rate_used: RATE, sale_id: s.id, financing_status: 'rejected' },
        select: { id: true },
      })
      created.orders.push(o.id)
      return s
    }
    type CajaOut = { turnoStats: { totalVentasUsd: number; efectivoEsperado: number } }
    const preD   = await snapshot(today, tomorrow)
    const cajaPre = await api<CajaOut>('/api/cash/status')
    const saleD  = await mkCashea('T-CONS-D')
    const afterSaleD = await snapshot(today, tomorrow)
    check('e13 la venta cuenta $100 una sola vez (reports/daily)', r2(afterSaleD.dailyTotal - preD.dailyTotal), 100)

    const abonoRes = await fetch(`${BASE}/api/finanzas/cxc/${saleD.id}/abono`, { method: 'POST', headers, body: JSON.stringify({ payment_method_id: ctx.cashMethodId, amount_usd: 60 }) })
    check('e13 abono de la deuda aceptado (HTTP 201)', abonoRes.status, 201)
    const abonoBody = await abonoRes.json() as { abono?: { amount_bs: number }; paid?: boolean; saldo_usd?: number }
    check('e13 la deuda queda en 0', [abonoBody.paid, abonoBody.saldo_usd], [true, 0])
    const afterAbonoD = await snapshot(today, tomorrow)
    for (const k of ['dayCobrado', 'dailyTotal', 'rangeTotal', 'monthlyTotal', 'kpisCobrado', 'chartsHoy', 'sumVentas'] as const) {
      check(`e13 el abono NO suma ingreso (${k})`, r2(afterAbonoD[k] - afterSaleD[k]), 0)
    }
    checkNear('e13 el abono NO suma ingreso (finanzas/resumen)', r2(afterAbonoD.finVentas - afterSaleD.finVentas), 0)
    const cajaPost = await api<CajaOut>('/api/cash/status')
    checkNear('e13 caja: ventas netas del turno +100', r2(cajaPost.turnoStats.totalVentasUsd - cajaPre.turnoStats.totalVentasUsd), 100)
    checkNear('e13 caja: efectivo esperado = $40 de la inicial + el abono de $60 en efectivo', cajaPost.turnoStats.efectivoEsperado - cajaPre.turnoStats.efectivoEsperado, 40 * RATE + Number(abonoBody.abono?.amount_bs ?? 0))
    const cxcAfter = await api<{ items: { sale_id: number }[] }>('/api/finanzas/cxc?limit=100')
    check('e13 la deuda saldada sale de Cuentas por cobrar', cxcAfter.items.some(i => i.sale_id === saleD.id), false)

    // Devolución posterior: con la deuda saldada se puede reembolsar hasta lo cobrado ($100); con la deuda PENDIENTE, solo lo realmente cobrado ($40).
    const retD = await doReturn(saleD.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId)
    check('e13 devolución total con la deuda saldada (HTTP 201)', retD.status, 201)
    const saleE = await mkCashea('T-CONS-E')
    const retEFull = await doReturn(saleE.id, [{ product_id: ctx.productId, qty: 1 }], ctx.cashMethodId)
    check('e13 reembolso de $100 con $60 de deuda pendiente → 422', retEFull.status, 422)
    const retEPart = await doReturn(saleE.id, [{ product_id: ctx.productId, qty: 0.4 }], ctx.cashMethodId)
    check('e13 reembolso de $40 (lo realmente cobrado) → 201', retEPart.status, 201)
    const retEMore = await doReturn(saleE.id, [{ product_id: ctx.productId, qty: 0.1 }], ctx.cashMethodId)
    check('e13 ya reembolsado lo cobrado: nada más → 422', retEMore.status, 422)

    // -- Escenario 14 (restaurante R4): MESA DIVIDIDA en 2 ventas + propinas (efectivo y tarjeta) --
    // La propina va FUERA de sales.total_usd: las ventas netas no cambian en ninguna superficie; solo la propina en efectivo sube el
    // efectivo esperado de caja (cashTipTotals), la de tarjeta no.
    const preM = await snapshot(today, tomorrow)
    const cajaPreM = await api<CajaOut>('/api/cash/status')
    const cuenta = await prisma.order.create({
      data: { business_id: BID, order_number: 'T-CONS-MESA', status: 'received', origin: 'table', account_status: 'open', total_usd: 50, total_bs: 50 * RATE, rate_used: RATE },
      select: { id: true },
    })
    created.orders.push(cuenta.id)
    const sub1 = await mkSale('T-CONS-M1', today, 1, 30)
    const sub2 = await mkSale('T-CONS-M2', today, 1, 20)
    await prisma.sale.updateMany({ where: { id: { in: [sub1.id, sub2.id] } }, data: { table_order_id: cuenta.id } })
    await prisma.saleTip.createMany({ data: [
      { business_id: BID, sale_id: sub1.id, payment_method_id: ctx.cashMethodId,  is_cash: true,  amount_usd: 5, amount_bs: 5 * RATE, rate_used: RATE, created_by: ctx.userId },
      { business_id: BID, sale_id: sub2.id, payment_method_id: ctx.otherMethodId, is_cash: false, amount_usd: 4, amount_bs: 4 * RATE, rate_used: RATE, created_by: ctx.userId },
    ] })
    const postM = await snapshot(today, tomorrow)
    const cajaPostM = await api<CajaOut>('/api/cash/status')
    for (const k of ['dayCobrado', 'dailyTotal', 'rangeTotal', 'monthlyTotal', 'kpisCobrado', 'chartsHoy', 'sumVentas'] as const) {
      check(`e14 mesa dividida: venta neta $50 sin propinas (${k})`, r2(postM[k] - preM[k]), 50)
    }
    checkNear('e14 finanzas/resumen: $50 sin propinas', r2(postM.finVentas - preM.finVentas), 50)
    check('e14 caja: ventas netas del turno +$50', r2(cajaPostM.turnoStats.totalVentasUsd - cajaPreM.turnoStats.totalVentasUsd), 50)
    // Efectivo esperado: las 2 ventas se cobraron en efectivo ($50) + la propina en efectivo ($5); la de tarjeta ($4) no entra al cajón.
    checkNear('e14 caja: efectivo esperado = ventas en efectivo + propina en efectivo (no la de tarjeta)', cajaPostM.turnoStats.efectivoEsperado - cajaPreM.turnoStats.efectivoEsperado, 55 * RATE)

    // -- Escenario 15 (P1-4 productos): devolver y ANULAR un COMBO repone sus COMPONENTES, no el combo --
    // La venta de un combo descuenta los componentes según la receta congelada en la línea (recipe_snapshot). La devolución con
    // reposición y la anulación deben reponer esos mismos componentes; antes reponían el combo (stock fantasma) y el componente
    // quedaba faltante para siempre.
    const stockDe = async (pid: number): Promise<number> => {
      const a = await prisma.inventoryEntry.aggregate({ where: { business_id: BID, product_id: pid, entry_type: { not: 'reservation' } }, _sum: { quantity: true, waste: true } })
      return Number(a._sum.quantity ?? 0) - Number(a._sum.waste ?? 0)
    }
    const compA = await prisma.product.create({ data: { business_id: BID, name: 'Test Consistencia Componente', price_per_unit_usd: 3, cost_per_unit_usd: 1, active: true }, select: { id: true } })
    created.products.push(compA.id)
    const combo = await prisma.product.create({
      data: { business_id: BID, name: 'Test Consistencia Combo', price_per_unit_usd: 10, cost_per_unit_usd: 2, active: true, product_type: 'combo',
              components: { create: [{ business_id: BID, component_id: compA.id, quantity: 2 }] } },
      select: { id: true },
    })
    created.products.push(combo.id)
    await prisma.inventoryEntry.create({ data: { business_id: BID, product_id: compA.id, quantity: 10, waste: 0, entry_type: 'adjustment', notes: 'T-CONS stock inicial', created_by: ctx.userId } })
    /** Venta pagada de 1 combo, con la misma deducción que hace POST /api/sales (componentes × receta). */
    const mkComboSale = async (ticket: string) => {
      const sale = await prisma.sale.create({
        data: {
          business_id: BID, cashier_id: ctx.userId, ticket_number: ticket, status: 'paid',
          total_usd: 10, total_bs: 10 * RATE, rate_used: RATE, sold_at: today,
          items: { create: [{
            product_id: combo.id, product_name: 'Test Consistencia Combo', sale_mode: 'unit', unit_label: 'und',
            quantity: 1, price_per_unit_usd: 10, cost_per_unit_usd: 2, subtotal_usd: 10, subtotal_bs: 10 * RATE, rate_used: RATE,
            recipe_snapshot: JSON.stringify([{ component_id: compA.id, component_name: 'Test Consistencia Componente', quantity: 2 }]),
          }] },
          payments: { create: [{ payment_method_id: ctx.cashMethodId, amount_bs: 10 * RATE, amount_usd: 10, rate_used: RATE }] },
        },
        select: { id: true, items: { select: { id: true } } },
      })
      created.sales.push(sale.id)
      await prisma.inventoryEntry.create({ data: { business_id: BID, product_id: compA.id, quantity: -2, waste: 0, entry_type: 'sale', notes: `VENTA #${ticket} (componente)`, created_by: ctx.userId } })
      return sale
    }
    const saleCombo = await mkComboSale('T-CONS-COMBO')
    check('e15 la venta del combo descuenta el componente (10 → 8)', await stockDe(compA.id), 8)
    const retCombo = await doReturn(saleCombo.id, [{ product_id: combo.id, qty: 1, sale_item_id: saleCombo.items[0].id }], ctx.cashMethodId, { restoresStock: true })
    check('e15 devolución del combo aceptada', retCombo.status, 201)
    check('e15 devolver el combo repone el componente (8 → 10)', await stockDe(compA.id), 10)
    check('e15 el combo no gana stock fantasma', await stockDe(combo.id), 0)

    const saleVoid = await mkComboSale('T-CONS-COMBO-V')
    const voidRes = await fetch(`${BASE}/api/sales/${saleVoid.id}/void`, { method: 'PATCH', headers, body: JSON.stringify({ reason: 'test:consistency combo anulado' }) })
    check('e15 anulación del combo aceptada', voidRes.status, 200)
    check('e15 anular el combo repone el componente (8 → 10)', await stockDe(compA.id), 10)
    check('e15 anular el combo no le da stock al combo', await stockDe(combo.id), 0)
  } finally {
    // ── Restaurar: borra SOLO lo que creó esta prueba ──
    if (created.returns.length) {
      // Las entradas de inventario creadas por restores_stock se borran por su
      // nota, que lleva el id de la devolucion.
      await prisma.inventoryEntry.deleteMany({
        where: { business_id: BID, entry_type: 'return', notes: { in: created.returns.map(id => `DEVOLUCIÓN #${id}`) } },
      })
      await prisma.returnItem.deleteMany({ where: { return_id: { in: created.returns } } })
      await prisma.return.deleteMany({ where: { id: { in: created.returns } } })
    }
    if (created.orders.length) {
      await prisma.activityLog.deleteMany({ where: { business_id: BID, model_type: 'Order', model_id: { in: created.orders } } })
      await prisma.order.deleteMany({ where: { id: { in: created.orders } } })
    }
    if (created.sales.length) {
      await prisma.saleTip.deleteMany({ where: { sale_id: { in: created.sales } } })
      await prisma.saleAbono.deleteMany({ where: { sale_id: { in: created.sales } } })
      await prisma.salePayment.deleteMany({ where: { sale_id: { in: created.sales } } })
      await prisma.saleItem.deleteMany({ where: { sale_id: { in: created.sales } } })
      await prisma.sale.deleteMany({ where: { id: { in: created.sales } } })
    }
    if (created.registers.length) {
      await prisma.cashRegister.deleteMany({ where: { id: { in: created.registers } } })
    }
    if (created.methods.length) {
      await prisma.paymentMethod.deleteMany({ where: { id: { in: created.methods } } })
    }
    // Variantes antes que productos (FK), productos al final.
    if (created.variants.length) {
      await prisma.productVariant.deleteMany({ where: { id: { in: created.variants } } })
    }
    if (created.products.length) {
      await prisma.inventoryEntry.deleteMany({ where: { business_id: BID, product_id: { in: created.products } } })
      await prisma.productComponent.deleteMany({ where: { OR: [{ parent_id: { in: created.products } }, { component_id: { in: created.products } }] } })
      await prisma.product.deleteMany({ where: { id: { in: created.products } } })
    }
  }

  const failed = results.filter(r => !r.ok)
  for (const r of results) {
    console.log(`${r.ok ? 'OK   ' : 'FALLA'} ${r.label}${r.ok ? '' : ` -> got ${JSON.stringify(r.got)}, want ${JSON.stringify(r.want)}`}`)
  }
  console.log(`\n${results.length - failed.length}/${results.length} OK`)

  if (failed.length > 0) {
    console.error(`\n${failed.length} inconsistencia(s) en el estándar contable.`)
    process.exit(1)
  }
  console.log('Estándar contable consistente en caja, reportes, dashboard, analytics y finanzas.')
}

main()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('test:consistency falló:', err instanceof Error ? err.message : err)
    process.exit(1)
  })
