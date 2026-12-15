/**
 * Separar cuenta (rama feat/separar-cuenta): elegir qué sale y qué se queda, en el Modo Caja (borradores del POS) y en Mesas,
 * con el MISMO componente (src/components/cuentas/SepararCuenta.tsx).
 * Modo Caja: tenant propio "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/pos-separar-cuenta.spec.ts
 */
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import path from 'path'
import { sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { apiCaja, assertCajaTenant, BASE, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, setModo, type CajaTenant, type Menu } from './helpers/modo-caja'
import { moverMarchado, repartir, SepararError } from '../src/lib/separar-cuenta'
import { calcularMarcha, claveLinea } from '../src/lib/comanda'
import type { ComandaEstado, ComandaLineaEntrada } from '../src/types/comanda'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const r2 = (n: number): number => Math.round(n * 100) / 100

/* ── Lógica pura ──────────────────────────────────────────────────────────────────────────────────────────────── */

const item = (id: number, quantity: number, price: number, discount = 0, sale_mode = 'unit') =>
  ({ id, product_name: `P${id}`, sale_mode, quantity, price_per_unit_usd: price, discount_usd: discount })

test('S01 — repartir: queda + sale = original, descuento proporcional, línea en 0 se borra, errores claros', () => {
  const items = [item(1, 3, 1.75, 0.3), item(2, 1, 8), item(3, 1.25, 4, 0, 'weight')]
  const c = repartir(items, [{ item_id: 1, quantity: 1 }, { item_id: 2, quantity: 1 }, { item_id: 3, quantity: 0.5 }])
  expect(c.find(x => x.id === 1)).toEqual({ id: 1, queda: 2, sale: 1, desc_queda: 0.2, desc_sale: 0.1 })
  expect(c.find(x => x.id === 2)).toMatchObject({ queda: 0, sale: 1 })
  expect(c.find(x => x.id === 3)).toMatchObject({ queda: 0.75, sale: 0.5 })
  // Por debajo de la tolerancia (0,0005) lo que queda se considera 0: sale la línea completa.
  expect(repartir(items, [{ item_id: 3, quantity: 1.25 }])[0]).toMatchObject({ queda: 0, sale: 1.25 })
  const falla = (lineas: Array<{ item_id: number; quantity: number }>): string => {
    try { repartir(items, lineas); return 'sin error' } catch (e) { return e instanceof SepararError ? `${e.status} ${e.message}` : String(e) }
  }
  expect(falla([{ item_id: 1, quantity: 4 }])).toMatch(/^422 .*solo hay 3/)
  expect(falla([{ item_id: 1, quantity: 1.5 }])).toMatch(/^422 .*unidades enteras/)
  expect(falla([{ item_id: 1, quantity: 1 }, { item_id: 1, quantity: 1 }])).toMatch(/^422 .*repetida/)
  expect(falla([{ item_id: 9, quantity: 1 }])).toMatch(/^422 .*no pertenece/)
  expect(falla([{ item_id: 1, quantity: 3 }, { item_id: 2, quantity: 1 }, { item_id: 3, quantity: 1.25 }])).toMatch(/^422 .*Mover/)
})

test('S02 — lo marchado viaja con la cantidad: la nueva no remarcha y la vieja no imprime ANULADO', () => {
  const smash = claveLinea(10, null), huevo = claveLinea(11, 31), coca = claveLinea(12, null)
  const marchado = { [smash]: { q: 1, n: 'Smash Burger', e: false, p: false }, [huevo]: { q: 1, n: 'Huevo', e: true, p: false }, [coca]: { q: 2, n: 'Coca', e: false, p: false } }
  const r = moverMarchado(marchado, {}, [
    { clave: smash, original: 1, sale: 1 }, { clave: huevo, original: 1, sale: 1 }, { clave: coca, original: 3, sale: 1 },
  ])
  expect(r.cambio).toBe(true)
  expect(r.origen).toEqual({ [coca]: { q: 2, n: 'Coca', e: false, p: false } }) // 3 cocas (2 marchadas) → quedan 2, marchadas 2
  expect(r.destino).toEqual({ [smash]: marchado[smash], [huevo]: marchado[huevo] })
  const L = (clave: string, nombre: string, cantidad: number, prep: boolean): ComandaLineaEntrada => ({ clave, product_name: nombre, impreso: nombre, cantidad, peso: false, prep })
  const nueva = calcularMarcha([L(smash, 'Smash Burger', 1, true), L(huevo, 'Extra', 1, false), L(coca, 'Coca', 1, false)], r.destino)
  expect(nueva.nuevas).toHaveLength(0)
  expect(nueva.anuladas).toHaveLength(0)
  const vieja = calcularMarcha([L(coca, 'Coca', 2, true)], r.origen)
  expect(vieja.anuladas).toHaveLength(0)
})

/* ── E2E y API sobre el tenant ZZ ─────────────────────────────────────────────────────────────────────────────── */

let t: CajaTenant
let menu: Menu
let cerveza = 0
let rate = 0
let abriCaja = false
let ajenaId = 0

interface ApiItem { id: number; product_id: number; variant_id: number | null; quantity: string; price_per_unit_usd: string; subtotal_usd: string; unit_price_override: string | null; price_source: string | null }
interface ApiDraft { id: number; draft_label: string | null; notes: string | null; total_usd: string; total_bs: string; items: ApiItem[] }

async function nuevoDraft(api: APIRequestContext, items: Array<Record<string, unknown>>, label: string, notes?: string): Promise<ApiDraft> {
  const c = await api.post('/api/pos/drafts', { data: { items: [] } })
  expect(c.status()).toBe(201)
  const { draft } = await c.json() as { draft: ApiDraft }
  const p = await api.patch(`/api/pos/drafts/${draft.id}`, { data: { items, label, notes } })
  expect(p.status(), await p.text()).toBe(200)
  return (await p.json() as { draft: ApiDraft }).draft
}

const linea = (d: ApiDraft, productId: number, variantId: number | null = null): ApiItem => {
  const l = d.items.find(i => i.product_id === productId && (i.variant_id ?? null) === variantId)
  if (!l) throw new Error(`Línea ${productId}/${variantId} no está en el borrador ${d.id}`)
  return l
}

const separar = (api: APIRequestContext, id: number, data: Record<string, unknown>) => api.post(`/api/pos/cuentas/${id}/separar`, { data })

const buscar = (page: Page) => page.getByTestId('caja-buscar')
async function agregar(page: Page, texto: string, producto: string): Promise<void> {
  await buscar(page).fill(texto)
  const card = page.getByTestId('caja-producto').filter({ hasText: producto }).first()
  await expect(card).toBeVisible({ timeout: 10_000 })
  await card.click()
}

test.describe('E2E', () => {
  test.beforeAll(async () => {
    t = ensureCajaTenant()
    purgeCajaTenant(t.businessId)
    setModo(t.businessId, true)
    const api = await apiCaja(t)
    menu = await seedMenu(api, t.businessId)
    sql(`UPDATE categories SET requires_preparation=1 WHERE business_id=${t.businessId} AND name IN ('Hamburguesas','Acompañantes')`)
    const beb = sql(`SELECT id FROM categories WHERE business_id=${t.businessId} AND name='Bebidas'`)
    const r = await api.post('/api/products', { data: { name: 'Cerveza Polar', price_per_unit_usd: 2, cost_per_unit_usd: 1, stock_quantity: 200, category_id: Number(beb) } })
    expect(r.status()).toBe(201)
    cerveza = (await r.json() as { product: { id: number } }).product.id
    abriCaja = await openOwnCashRegister(api)
    rate = Number((await (await api.get('/api/rates/bcv')).json() as { rate: number }).rate)
    await api.dispose()
  })

  test.afterAll(async () => {
    if (abriCaja) {
      const api = await apiCaja(t)
      await closeOwnCashRegister(api)
      await api.dispose()
    }
    if (ajenaId) {
      sql(`DELETE FROM sales WHERE business_id=${ajenaId}`)
      sql(`DELETE FROM businesses WHERE id=${ajenaId} AND name='ZZ Caja Ajena'`)
    }
    sql(`DELETE FROM users WHERE email='zzcaja-cajero2@example.test'`)
    purgeCajaTenant(t.businessId)
    setModo(t.businessId, false)
  })

  test.beforeEach(() => {
    sql(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft')`)
    sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND status='draft'`)
  })

  test('A01 — 3 cervezas + hamburguesa con extra y nota: sale 1 cerveza + la hamburguesa; precio manual conservado; $ y Bs exactos', async () => {
    const api = await apiCaja(t)
    const huevo = Number(sql(`SELECT id FROM product_variants WHERE product_id=${menu.extra} AND valor='Huevo'`))
    const d = await nuevoDraft(api, [
      { product_id: cerveza, quantity: 3, discount_usd: 0, unit_price_override: 1.75, override_reason: 'Happy hour' },
      { product_id: menu.smash, quantity: 1, discount_usd: 0 },
      { product_id: menu.extra, variant_id: huevo, quantity: 1, discount_usd: 0 },
    ], 'Mesa 4', 'sin cebolla')
    expect(Number(d.total_usd)).toBe(14.25) // 3 × 1.75 + 8 + 1
    const stock = (): string => sql(`SELECT COUNT(*), COALESCE(SUM(quantity),0) FROM inventory_entries WHERE product_id IN (${cerveza},${menu.smash})`)
    const stockAntes = stock()

    const r = await separar(api, d.id, {
      lineas: [
        { item_id: linea(d, cerveza).id, quantity: 1 },
        { item_id: linea(d, menu.smash).id, quantity: 1 },
        { item_id: linea(d, menu.extra, huevo).id, quantity: 1 },
      ],
      destino: 'nueva', etiqueta: 'Mesa 4 · Ana',
    })
    expect(r.status(), await r.text()).toBe(200)
    const { origen, destino } = await r.json() as { origen: ApiDraft; destino: ApiDraft }

    // Vieja: 2 cervezas con su precio manual.
    expect(origen.items).toHaveLength(1)
    expect(Number(linea(origen, cerveza).quantity)).toBe(2)
    expect(Number(linea(origen, cerveza).price_per_unit_usd)).toBe(1.75)
    expect(linea(origen, cerveza).price_source).toBe('manual')
    expect(Number(linea(origen, cerveza).unit_price_override)).toBe(1.75)
    expect(Number(origen.total_usd)).toBe(3.5)
    expect(Number(origen.total_bs)).toBe(r2(3.5 * rate))

    // Nueva: 1 cerveza (precio manual), la hamburguesa y su extra detrás, la nota y la etiqueta.
    expect(destino.draft_label).toBe('Mesa 4 · Ana')
    expect(destino.notes).toBe('sin cebolla')
    expect(destino.items.map(i => i.product_id)).toEqual([cerveza, menu.smash, menu.extra])
    expect(Number(linea(destino, cerveza).price_per_unit_usd)).toBe(1.75)
    expect(linea(destino, cerveza).price_source).toBe('manual')
    expect(Number(linea(destino, menu.extra, huevo).quantity)).toBe(1)
    expect(Number(destino.total_usd)).toBe(10.75)
    expect(Number(destino.total_bs)).toBe(r2(10.75 * rate))
    expect(r2(Number(origen.total_usd) + Number(destino.total_usd))).toBe(14.25)

    // Bitácora: quién, de qué cuenta a cuál, líneas y cantidades.
    const log = JSON.parse(sql(`SELECT new_values FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_cuenta_separada' AND model_id=${d.id}`)) as { desde: number; hacia: number; lineas: Array<{ product_id: number; sale: number; queda: number }> }
    expect(log.desde).toBe(d.id)
    expect(log.hacia).toBe(destino.id)
    expect(log.lineas.find(l => l.product_id === cerveza)).toMatchObject({ sale: 1, queda: 2 })
    expect(sql(`SELECT user_id FROM activity_logs WHERE business_id=${t.businessId} AND action='pos_cuenta_separada' AND model_id=${d.id}`)).toBe(String(t.adminId))
    // Los borradores no tocan stock.
    expect(stock()).toBe(stockAntes)

    // Validaciones: dejar "Se queda" vacío es mover la cuenta entera → 422; más de lo que hay → 422.
    const todo = await separar(api, origen.id, { lineas: [{ item_id: linea(origen, cerveza).id, quantity: 2 }], destino: 'nueva', etiqueta: 'X' })
    expect(todo.status()).toBe(422)
    expect((await separar(api, origen.id, { lineas: [{ item_id: linea(origen, cerveza).id, quantity: 3 }], destino: 'nueva' })).status()).toBe(422)
    await api.dispose()
  })

  test('A02 — marchado: la hamburguesa marchada que sale no se vuelve a marchar; la vieja no imprime ANULADO', async () => {
    const api = await apiCaja(t)
    const huevo = Number(sql(`SELECT id FROM product_variants WHERE product_id=${menu.extra} AND valor='Huevo'`))
    const d = await nuevoDraft(api, [
      { product_id: menu.smash, quantity: 1, discount_usd: 0 },
      { product_id: menu.extra, variant_id: huevo, quantity: 1, discount_usd: 0 },
      { product_id: menu.papas, quantity: 2, discount_usd: 0 },
      { product_id: cerveza, quantity: 2, discount_usd: 0 },
    ], 'Mesa 5')
    const itemsApi = (x: ApiDraft) => x.items.map(i => ({ product_id: i.product_id, variant_id: i.variant_id, quantity: Number(i.quantity) }))
    const m = await api.post(`/api/pos/cuentas/${d.id}/comanda`, { data: { accion: 'marchar', items: itemsApi(d), etiqueta: 'Mesa 5' } })
    expect(m.status()).toBe(200)
    expect((await m.json() as { comanda: unknown }).comanda).not.toBeNull()

    const r = await separar(api, d.id, {
      lineas: [{ item_id: linea(d, menu.smash).id, quantity: 1 }, { item_id: linea(d, menu.extra, huevo).id, quantity: 1 }, { item_id: linea(d, menu.papas).id, quantity: 1 }],
      destino: 'nueva', etiqueta: 'Mesa 5 · Luis',
    })
    expect(r.status(), await r.text()).toBe(200)
    const { origen, destino } = await r.json() as { origen: ApiDraft; destino: ApiDraft }

    // Estado que lee la pantalla: nada pendiente en ninguna de las dos (el botón Marchar no aparece).
    const estado = async (id: number): Promise<ComandaEstado> => (await api.get(`/api/pos/cuentas/${id}/comanda`)).json() as Promise<ComandaEstado>
    const [eo, ed] = [await estado(origen.id), await estado(destino.id)]
    expect(ed.veces).toBe(0)
    expect(eo.veces).toBe(1)
    expect(ed.marchado[claveLinea(menu.smash, null)]?.q).toBe(1)
    expect(eo.marchado[claveLinea(menu.papas, null)]?.q).toBe(1)
    expect(eo.marchado[claveLinea(menu.smash, null)]).toBeUndefined()

    // Marchar en las dos: la nueva no tiene nada que marchar y la vieja tampoco (ni ANULADO).
    for (const x of [destino, origen]) {
      const mm = await api.post(`/api/pos/cuentas/${x.id}/comanda`, { data: { accion: 'marchar', items: itemsApi(x), etiqueta: x.draft_label ?? 'X' } })
      expect((await mm.json() as { comanda: unknown }).comanda).toBeNull()
    }
    // Una papa más en la vieja SÍ se marcha (y solo esa).
    const mas = itemsApi(origen).map(i => (i.product_id === menu.papas ? { ...i, quantity: 2 } : i))
    const m2 = await api.post(`/api/pos/cuentas/${origen.id}/comanda`, { data: { accion: 'marchar', items: mas, etiqueta: 'Mesa 5' } })
    const c2 = (await m2.json() as { comanda: { nuevas: Array<{ plato: { cantidad: number; nombre: string } }>; anuladas: unknown[] } }).comanda
    expect(c2.nuevas).toEqual([expect.objectContaining({ plato: expect.objectContaining({ cantidad: 1, nombre: 'Papas Rústicas' }) })])
    expect(c2.anuladas).toHaveLength(0)
    await api.dispose()
  })

  test('A03 — pasar a otra cuenta abierta del mismo cajero OK; de otro cajero o de otro negocio → 404', async () => {
    const api = await apiCaja(t)
    const a = await nuevoDraft(api, [{ product_id: cerveza, quantity: 3, discount_usd: 0 }, { product_id: menu.coca, quantity: 1, discount_usd: 0 }], 'Mesa 6')
    const b = await nuevoDraft(api, [{ product_id: cerveza, quantity: 1, discount_usd: 0 }], 'Mesa 7')
    const ok = await separar(api, a.id, { lineas: [{ item_id: linea(a, cerveza).id, quantity: 2 }], destino: { draft_id: b.id } })
    expect(ok.status(), await ok.text()).toBe(200)
    const { origen, destino } = await ok.json() as { origen: ApiDraft; destino: ApiDraft }
    expect(destino.id).toBe(b.id)
    expect(Number(linea(destino, cerveza).quantity)).toBe(3) // se suma a la línea que ya tenía
    expect(Number(destino.total_usd)).toBe(6)
    expect(Number(linea(origen, cerveza).quantity)).toBe(1)
    expect(Number(origen.total_usd)).toBe(4)

    // Otro cajero del mismo negocio: su borrador no es destino válido.
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, 'ZZ Cajero 2', 'zzcaja-cajero2@example.test', '!no-login', 'cashier', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='zzcaja-cajero2@example.test')`)
    const otroId = Number(sql(`SELECT id FROM users WHERE email='zzcaja-cajero2@example.test'`))
    const api2 = await apiCaja({ businessId: t.businessId, adminId: otroId })
    const ajeno = await (await api2.post('/api/pos/drafts', { data: { items: [{ product_id: cerveza, quantity: 1, discount_usd: 0 }] } })).json() as { draft: ApiDraft }
    expect((await separar(api, origen.id, { lineas: [{ item_id: linea(origen, menu.coca).id, quantity: 1 }], destino: { draft_id: ajeno.draft.id } })).status()).toBe(404)
    // …ni puede separar la cuenta de otro cajero.
    expect((await separar(api2, origen.id, { lineas: [{ item_id: linea(origen, menu.coca).id, quantity: 1 }], destino: 'nueva', etiqueta: 'X' })).status()).toBe(404)
    await api2.dispose()

    // Otro negocio (ZZ Caja Ajena, creado y borrado aquí): 404 aunque el cajero sea el mismo usuario.
    sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, settings, updated_at)
         SELECT 'ZZ Caja Ajena', 'zzajena@example.test', 'zzcaja-ajena', 0, 'ZZ Caja Ajena', 1, 'pruebas', '{}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='zzcaja-ajena')`)
    ajenaId = Number(sql(`SELECT id FROM businesses WHERE catalog_slug='zzcaja-ajena'`))
    assertCajaTenant(ajenaId)
    sql(`INSERT INTO sales (business_id, cashier_id, ticket_number, status, origin, total_usd, total_bs, rate_used, updated_at)
         VALUES (${ajenaId}, ${t.adminId}, 'DRF-AJENA', 'draft', 'pos', 0, 0, 1, NOW(3))`)
    const ajenaDraft = Number(sql(`SELECT id FROM sales WHERE business_id=${ajenaId} AND ticket_number='DRF-AJENA'`))
    expect((await separar(api, origen.id, { lineas: [{ item_id: linea(origen, menu.coca).id, quantity: 1 }], destino: { draft_id: ajenaDraft } })).status()).toBe(404)
    // Nada cambió en la cuenta de origen tras los rechazos.
    expect(Number(sql(`SELECT total_usd FROM sales WHERE id=${origen.id}`))).toBe(4)
    await api.dispose()
  })

  for (const [ancho, alto] of [[1440, 900], [390, 844]] as const) {
    test(`U${ancho} — Modo Caja: ⋯ › Dividir cuenta → sale 1 cerveza + la hamburguesa → [Cobrar ahora] cobra solo eso; la vieja sigue abierta`, async ({ page }) => {
      await page.setViewportSize({ width: ancho, height: alto })
      sql(`DELETE FROM sale_payments WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${t.businessId} AND status='paid')`)
      sql(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${t.businessId} AND status='paid')`)
      sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND status='paid'`)
      await loginCaja(page, t)
      await page.goto('/pos')
      await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 20_000 })
      for (let i = 0; i < 3; i++) await agregar(page, 'polar', 'Cerveza Polar')
      await agregar(page, 'smash', 'Smash Burger')
      await buscar(page).fill('huevo')
      await page.getByTestId('aviso-extra').getByRole('button', { name: /Huevo/ }).click()
      if (ancho < 768) await page.getByTestId('tab-cuenta').dispatchEvent('click')
      await page.getByTestId('cuenta-titulo').click()
      await page.getByTestId('cuenta-etiqueta').fill('Mesa 4')
      await page.getByRole('button', { name: 'Guardar' }).click()
      await expect(page.getByTestId('cuenta-total')).toHaveText('$15.00')

      await page.getByTestId('cuenta-mas').click()
      await page.getByTestId('cuenta-dividir').click()
      const modal = page.getByRole('dialog', { name: /Separar cuenta/ })
      await expect(modal.getByTestId('separar-cuenta')).toBeVisible({ timeout: 10_000 })
      await expect(modal.getByTestId('separar-cobrar')).toBeDisabled() // nada sale todavía
      await modal.getByRole('button', { name: 'Pasar uno de Cerveza Polar a Sale' }).click()
      await modal.getByRole('button', { name: /^Pasar 1 de Smash Burger a Sale/ }).click()
      if (ancho < 640) await modal.getByRole('tab', { name: /Sale \(2\)/ }).click()
      const sale = modal.getByTestId('separar-sale')
      await expect(sale).toContainText('+ Huevo') // el extra viaja con su plato
      await expect(modal.getByTestId('separar-total-sale')).toContainText('$11.00')
      await expect(modal.getByTestId('separar-total-queda')).toContainText('$4.00')
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      for (const id of ['separar-cobrar', 'separar-nueva', 'separar-otra']) expect((await modal.getByTestId(id).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await page.waitForTimeout(300)
      await page.screenshot({ path: path.join(CAPTURAS, `separar-cuenta-${ancho}.png`) })

      await modal.getByTestId('separar-cobrar').click()
      const cobro = page.getByRole('dialog', { name: 'Procesar Pago' })
      await expect(cobro).toBeVisible({ timeout: 10_000 })
      await expect(cobro).toContainText('11.00')
      await cobro.getByText('Efectivo USD').click()
      await cobro.getByRole('button', { name: 'Confirmar Venta' }).click()
      await expect(page.getByText('¡Venta registrada!')).toBeVisible({ timeout: 15_000 })

      const pagada = sql(`SELECT id, total_usd FROM sales WHERE business_id=${t.businessId} AND status='paid'`).split('\t')
      expect(Number(pagada[1])).toBe(11)
      expect(sql(`SELECT GROUP_CONCAT(CONCAT(product_id, 'x', CAST(quantity AS DOUBLE)) ORDER BY id) FROM sale_items WHERE sale_id=${pagada[0]}`))
        .toBe(`${cerveza}x1,${menu.smash}x1,${menu.extra}x1`)
      // La vieja sigue abierta con 2 cervezas.
      const vieja = sql(`SELECT id, total_usd FROM sales WHERE business_id=${t.businessId} AND status='draft' AND draft_label='Mesa 4'`).split('\t')
      expect(Number(vieja[1])).toBe(4)
      expect(sql(`SELECT CAST(quantity AS DOUBLE) FROM sale_items WHERE sale_id=${vieja[0]}`)).toBe('2')
    })
  }
})
