/**
 * Modo mesero y login en TABLETA REAL (prueba de Carlos 2026-12-17, Android 10" con Chrome).
 * Reproduce su escenario: 18 categorías, productos con y sin foto, el asistente con un tip abierto, y mide en los seis
 * viewports del encargo (horizontal, vertical y "teclado abierto" = poca altura):
 *   - sin desborde horizontal;
 *   - filas de productos visibles sin hacer scroll (≥ 1; ≥ 3 en 800×1150);
 *   - Marchar visible y tocable (elementFromPoint);
 *   - la tarjeta del asistente no tapa productos ni categorías;
 *   - las categorías en UNA fila;
 *   - login y entrada por PIN de la tableta: el botón de entrar alcanzable.
 * ETAPA=antes solo mide y captura (estado de origin/main); ETAPA=despues (por defecto) además exige.
 * Tenant propio "ZZ Caja Tableta" (slug zzcaja-tableta). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 ETAPA=despues npx playwright test tests/mesero-tableta-real.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { assertCajaTenant } from './helpers/modo-caja'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const ETAPA = process.env.ETAPA === 'antes' ? 'antes' : 'despues'
const EXIGE = ETAPA === 'despues'
const CAPTURAS = path.join(__dirname, '__capturas__', 'mesero-tableta-real')
const SLUG = 'zzcaja-tableta'
const NAME = 'ZZ Caja Tableta'
const ADMIN_EMAIL = 'zzcaja-tableta-admin@example.test'
const MESERO_EMAIL = 'zzcaja-tableta-mesero@example.test'
const PIN = '4826'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 240_000 })

const VIEWPORTS = [
  { id: '1280x630', width: 1280, height: 630, teclado: false },
  { id: '1280x300', width: 1280, height: 300, teclado: true },
  { id: '800x1150', width: 800, height: 1150, teclado: false },
  { id: '800x700', width: 800, height: 700, teclado: true },
  { id: '1194x834', width: 1194, height: 834, teclado: false },
  { id: '390x844', width: 390, height: 844, teclado: false },
] as const

/** Las 18 categorías del café de Carlos (nombres largos incluidos) y 3 productos cada una; la mitad con foto. */
const CATEGORIAS = ['Banquetes', 'Bebidas calientes', 'Bebidas frías', 'Batidos', 'Cafés especiales', 'Desayunos', 'Empanadas',
  'Ensaladas', 'Hamburguesas', 'Jugos naturales', 'Panadería', 'Pastelería', 'Pizzas', 'Postres', 'Sándwiches', 'Sopas',
  'Tequeños y pasapalos', 'Vinos y cervezas']
const FOTOS = ['/segments/panaderia-hero.webp', '/segments/tecnologia-hero.webp', '/segments/muebleria-hero.webp']

let businessId = 0
let adminId = 0
let meseroId = 0
let abriCaja = false
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

interface Medida {
  viewport: string
  desborde: number
  filasProductos: number
  filasCategorias: number
  marcharLibre: boolean
  asistenteTapa: boolean | null
  barrasArriba: number
}
interface MedidaLogin { viewport: string; correoEntrar: boolean; tabletaEntrar: boolean; desborde: number }
const medidas: Medida[] = []
const medidasLogin: MedidaLogin[] = []

async function firmar(userId: number, role: string, name: string): Promise<string> {
  assertCajaTenant(businessId)
  return new SignJWT({ userId, businessId, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function apiAdmin(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await firmar(adminId, 'admin', 'ZZ Tableta Admin')}` } })
}
async function tableta(browser: Browser, v: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: v.width, height: v.height }, hasTouch: true, isMobile: v.width < 768 })
  await ctx.addCookies([{ name: 'activopos_session', value: await firmar(meseroId, 'mesero', 'Atencion Cliente'), url: BASE }])
  return { ctx, page: await ctx.newPage() }
}

function purgar(): void {
  assertCajaTenant(businessId)
  const ventas = sql(`SELECT id FROM sales WHERE business_id=${businessId}`).split('\n').filter(Boolean)
  if (ventas.length > 0) {
    sql(`DELETE FROM sale_payments WHERE sale_id IN (${ventas.join(',')})`)
    sql(`DELETE FROM sale_items WHERE sale_id IN (${ventas.join(',')})`)
    sql(`DELETE FROM sales WHERE business_id=${businessId}`)
  }
  sql(`DELETE FROM servicio_checks WHERE business_id=${businessId}`)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${businessId}`)
  sql(`DELETE FROM activity_logs WHERE business_id=${businessId}`)
  sql(`DELETE FROM notifications WHERE business_id=${businessId}`)
  const prods = sql(`SELECT id FROM products WHERE business_id=${businessId}`).split('\n').filter(Boolean)
  if (prods.length > 0) {
    sql(`DELETE FROM inventory_entries WHERE product_id IN (${prods.join(',')})`)
    sql(`DELETE FROM product_variants WHERE product_id IN (${prods.join(',')})`)
    sql(`DELETE FROM products WHERE business_id=${businessId}`)
  }
  sql(`DELETE FROM categories WHERE business_id=${businessId}`)
  sql(`DELETE FROM restaurante_user_pins WHERE business_id=${businessId}`)
  sql(`DELETE FROM restaurante_tablets WHERE business_id=${businessId}`)
}

test.beforeAll(async () => {
  fs.mkdirSync(CAPTURAS, { recursive: true })
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT '${NAME}', 'zzcaja-tableta@example.test', '${SLUG}', 0, '${NAME}', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${SLUG}')`)
  businessId = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  assertCajaTenant(businessId)
  for (const [email, nombre, rol] of [[ADMIN_EMAIL, 'ZZ Tableta Admin', 'admin'], [MESERO_EMAIL, 'Atencion Cliente', 'mesero']]) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${businessId}, '${nombre}', '${email}', '!no-login', '${rol}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  }
  adminId = Number(one(`SELECT id FROM users WHERE email='${ADMIN_EMAIL}' AND business_id=${businessId}`))
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${businessId}`))
  sql(`UPDATE users SET is_active=1 WHERE business_id=${businessId}`)
  sql(`INSERT INTO payment_methods (business_id, name, type, is_active, is_financing, sort_order)
       SELECT ${businessId}, 'Efectivo USD', 'cash', 1, 0, 1 WHERE NOT EXISTS (SELECT 1 FROM payment_methods WHERE business_id=${businessId})`)
  purgar()
  sql(`UPDATE businesses SET restaurante_enabled=1, catalog_plan='operacion', active=1, subscription_active=1, settings='${JSON.stringify({
    pos_modo_cuentas: true, pos_modo_mesero: true,
    servicio_tips: { activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 5, usuarios_off: [], tipos_categoria: {} },
  })}' WHERE id=${businessId}`)
  sql(`INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, updated_at) VALUES
       (${businessId}, 'Saluda y preséntate', 'abrir', 1, 0, NOW(3)), (${businessId}, 'Lleva agua y servilletas', 'abrir', 1, 1, NOW(3))`)

  const api = await apiAdmin()
  let n = 0
  for (const [i, nombre] of CATEGORIAS.entries()) {
    sql(`INSERT INTO categories (business_id, name, sort_order, active, requires_preparation) VALUES (${businessId}, '${nombre}', ${i}, 1, 1)`)
    const cat = Number(one(`SELECT MAX(id) FROM categories WHERE business_id=${businessId} AND name='${nombre}'`))
    for (let k = 1; k <= 3; k++) {
      const r = await api.post('/api/products', { data: { name: `${nombre} ${k}`, price_per_unit_usd: 2 + k, cost_per_unit_usd: 1, stock_quantity: 200, category_id: cat } })
      if (r.status() !== 201) throw new Error(`No se creó ${nombre} ${k}: ${r.status()} ${await r.text()}`)
      const { product } = await r.json() as { product: { id: number } }
      if (n++ % 2 === 0) sql(`UPDATE products SET images='${JSON.stringify([FOTOS[n % FOTOS.length]])}' WHERE id=${product.id} AND business_id=${businessId}`)
    }
  }
  abriCaja = await openOwnCashRegister(api)
  // Tableta del local registrada + PIN del mesero: para la entrada por PIN (TabletaEntrada).
  const reg = await api.post('/api/restaurante/tabletas', { data: { name: 'ZZ Tableta salón', idle_minutes: 30 } })
  expect(reg.status()).toBe(201)
  const cookie = reg.headersArray().find(h => h.name.toLowerCase() === 'set-cookie' && h.value.startsWith('activopos_tablet='))?.value ?? ''
  fs.mkdirSync(CAPTURAS, { recursive: true })
  fs.writeFileSync(path.join(CAPTURAS, '.tablet-cookie'), /^activopos_tablet=([^;]+)/.exec(cookie)?.[1] ?? '')
  expect((await api.put('/api/restaurante/tabletas/pin', { data: { user_id: meseroId, pin: PIN } })).status()).toBe(200)
  await api.dispose()
})

test.afterAll(async () => {
  if (abriCaja) {
    const api = await apiAdmin()
    await closeOwnCashRegister(api)
    await api.dispose()
  }
  purgar()
  fs.rmSync(path.join(CAPTURAS, '.tablet-cookie'), { force: true })
  fs.writeFileSync(path.join(CAPTURAS, `medidas-${ETAPA}.json`), JSON.stringify({ mesero: medidas, login: medidasLogin }, null, 2))
})

/* ── medidas ── */

async function desborde(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
}

/** Filas de productos COMPLETAMENTE visibles (dentro de su contenedor con scroll y del viewport), sin hacer scroll. */
async function filasVisibles(page: Page): Promise<number> {
  return page.evaluate(() => {
    const grilla = document.querySelector('[data-testid="caja-grilla"]')
    if (!grilla) return 0
    const marco = (grilla.parentElement as HTMLElement).getBoundingClientRect()
    const bajo = Math.min(marco.bottom, window.innerHeight)
    const alto = Math.max(marco.top, 0)
    const tops = new Set<number>()
    grilla.querySelectorAll('[data-testid="caja-producto"]').forEach(el => {
      const r = el.getBoundingClientRect()
      if (r.height > 0 && r.top >= alto - 1 && r.bottom <= bajo + 1 && r.right <= window.innerWidth + 1) tops.add(Math.round(r.top))
    })
    return tops.size
  })
}

async function filasCategorias(page: Page): Promise<number> {
  return page.evaluate(() => {
    const tops = new Set<number>()
    document.querySelectorAll('[role="group"][aria-label="Categorías"] button').forEach(el => {
      const r = el.getBoundingClientRect()
      if (r.height > 0) tops.add(Math.round(r.top))
    })
    return tops.size
  })
}

async function libre(page: Page, testId: string): Promise<boolean> {
  const b = page.getByTestId(testId)
  if (!(await b.isVisible())) return false
  await b.scrollIntoViewIfNeeded().catch(() => undefined)
  return b.evaluate(el => {
    const r = el.getBoundingClientRect()
    if (r.bottom > window.innerHeight + 1 || r.top < -1) return false
    const arriba = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return !!arriba && (arriba === el || el.contains(arriba))
  })
}

/** ¿La tarjeta del asistente cae encima de la columna de productos (grilla o categorías)? null = no hay tarjeta. */
async function asistenteTapa(page: Page): Promise<boolean | null> {
  return page.evaluate(() => {
    const t = document.querySelector('[data-testid="antonio"]')
    if (!t) return null
    const a = t.getBoundingClientRect()
    // La grilla vive en un contenedor con scroll: lo que cuenta es su marco visible, no el alto total de la lista.
    const zonas = [document.querySelector('[data-testid="caja-grilla"]')?.parentElement ?? null, document.querySelector('[role="group"][aria-label="Categorías"]')]
    return zonas.some(z => {
      if (!z) return false
      const b = z.getBoundingClientRect()
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    })
  })
}

async function barrasArriba(page: Page): Promise<number> {
  // Alto ocupado arriba por las barras antes del cuerpo (cinta del shell + barra navy).
  return page.evaluate(() => {
    const cuerpo = document.querySelector('[data-testid="modo-mesero"] section[aria-label="Productos"]')
    return cuerpo ? Math.round(cuerpo.getBoundingClientRect().top) : -1
  })
}

/* ── /mesero ── */

for (const v of VIEWPORTS) {
  test(`mesero ${v.id}${v.teclado ? ' (teclado abierto)' : ''}`, async ({ browser }) => {
    assertCajaTenant(businessId)
    // El guardado automático de la cuenta del test anterior puede llegar tarde: se reintenta el borrado.
    for (let intento = 0; ; intento++) {
      try {
        sql(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${businessId} AND status='draft')`)
        sql(`DELETE FROM sales WHERE business_id=${businessId} AND status='draft'`)
        break
      } catch (e) {
        if (intento >= 4) throw e
        await new Promise(r => setTimeout(r, 1_000))
      }
    }
    sql(`DELETE FROM servicio_checks WHERE business_id=${businessId}`)
    // La cuenta se arma en un viewport cómodo (mismo contexto, mismo almacenamiento) y luego se mide en el de la prueba.
    const { ctx, page } = await tableta(browser, { width: 1194, height: 834 })
    try {
      await page.goto('/mesero')
      await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
      await expect(page.getByTestId('caja-producto').first()).toBeVisible({ timeout: 20_000 })
      await page.getByTestId('mesero-nueva').click()
      await page.getByTestId('nueva-cuenta-etiqueta').fill(`ZZ Mesa ${v.id}`)
      await page.getByTestId('nueva-cuenta-crear').click()
      await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(`ZZ Mesa ${v.id}`)
      await page.getByTestId('caja-buscar').fill('empanadas 1')
      await page.getByTestId('caja-producto').filter({ hasText: 'Empanadas 1' }).first().click()
      await expect(page.getByTestId('mesero-lineas')).toContainText('Empanadas 1')
      await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 20_000 })

      await page.setViewportSize({ width: v.width, height: v.height })
      if (v.width < 768) await page.getByRole('button', { name: /^Productos/ }).click()
      await page.getByTestId('caja-buscar').blur()
      await page.waitForTimeout(700)
      if (v.teclado) {
        // Teclado abierto: el buscador tiene el foco y hay resultados.
        await page.getByTestId('caja-buscar').focus()
        await page.getByTestId('caja-buscar').fill('a')
        await expect(page.getByTestId('caja-producto').first()).toBeVisible({ timeout: 10_000 })
        await page.waitForTimeout(500)
      }
      const m: Medida = {
        viewport: v.id,
        desborde: await desborde(page),
        filasProductos: await filasVisibles(page),
        filasCategorias: v.teclado ? -1 : await filasCategorias(page),
        marcharLibre: false,
        asistenteTapa: await asistenteTapa(page),
        barrasArriba: await barrasArriba(page),
      }
      await page.screenshot({ path: path.join(CAPTURAS, `${ETAPA}-mesero-${v.id}.png`) })
      if (v.width < 768) {
        await page.getByRole('navigation', { name: 'Vistas del modo mesero' }).getByRole('button', { name: /^ZZ Mesa/ }).click()
        await page.waitForTimeout(400)
        await page.screenshot({ path: path.join(CAPTURAS, `${ETAPA}-mesero-${v.id}-cuenta.png`) })
      }
      m.marcharLibre = await libre(page, 'mesero-marchar')
      medidas.push(m)
      console.log(`[${ETAPA}] ${JSON.stringify(m)}`)

      if (EXIGE) {
        expect(m.desborde, 'sin desborde horizontal').toBeLessThanOrEqual(1)
        expect(m.filasProductos, 'filas de productos visibles sin scroll').toBeGreaterThanOrEqual(v.id === '800x1150' ? 3 : 1)
        if (!v.teclado) expect(m.filasCategorias, 'categorías en una sola fila').toBe(1)
        else expect(await page.locator('[role="group"][aria-label="Categorías"]').isVisible(), 'con el teclado abierto las categorías se esconden').toBe(false)
        expect(m.marcharLibre, 'Marchar visible y tocable').toBe(true)
        // Desde 2026-12-18 (aviso animado) el asistente flota arriba a la derecha y su regla es no tapar Marchar, Pedir la
        // cuenta, el total ni el buscador (tests/asistente-aviso.spec.ts); con el teclado abierto queda solo la píldora.
        if (v.height <= 520) await expect(page.getByTestId('antonio-pildora'), 'con poca altura, solo la píldora').toBeVisible()
        else if (v.width >= 768) await expect(page.getByTestId('antonio').or(page.getByTestId('antonio-pildora')), 'el asistente se ve en la tableta').toBeVisible()
      }
    } finally {
      await ctx.close()
    }
  })
}

/* ── categorías: indicador de que hay más ── */

test('categorías: una fila con indicador «hay más» que desliza', async ({ browser }) => {
  test.skip(!EXIGE, 'solo después')
  const { ctx, page } = await tableta(browser, { width: 1280, height: 630 })
  try {
    await page.goto('/mesero')
    await expect(page.getByTestId('caja-producto').first()).toBeVisible({ timeout: 30_000 })
    const mas = page.getByTestId('categorias-mas')
    await expect(mas).toBeVisible()
    const grupo = page.locator('[role="group"][aria-label="Categorías"]')
    const antes = await grupo.evaluate(el => el.scrollLeft)
    await mas.click()
    await expect.poll(() => grupo.evaluate(el => el.scrollLeft)).toBeGreaterThan(antes)
    await expect(page.getByTestId('categorias-menos')).toBeVisible()
    // «Favoritos» y «Todo» al inicio de la fila.
    await expect(grupo.locator('button').nth(0)).toContainText('Favoritos')
    await expect(grupo.locator('button').nth(1)).toHaveText('Todo')
  } finally {
    await ctx.close()
  }
})

/* ── una sola barra arriba (rol mesero) ── */

test('una sola barra arriba: Salir y el usuario en la barra navy', async ({ browser }) => {
  test.skip(!EXIGE, 'solo después')
  const { ctx, page } = await tableta(browser, { width: 1280, height: 630 })
  try {
    await page.goto('/mesero')
    await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
    const barra = page.getByRole('banner')
    await expect(barra).toHaveCount(1)
    await expect(barra).toContainText('Atencion Cliente')
    await expect(page.getByTestId('mesero-salir')).toBeVisible()
    expect(await barrasArriba(page)).toBeLessThanOrEqual(80)
  } finally {
    await ctx.close()
  }
})

/* ── login y entrada por PIN ── */

for (const v of VIEWPORTS.filter(x => x.id !== '1280x300')) {
  test(`login ${v.id}`, async ({ browser }) => {
    // Correo y contraseña.
    const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: v.width, height: v.height }, hasTouch: true })
    const page = await ctx.newPage()
    let correoEntrar = false
    let tabletaEntrar = false
    let over = 0
    try {
      await page.goto('/login')
      await expect(page.getByRole('heading', { name: 'Bienvenido de vuelta' })).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(900)
      await page.screenshot({ path: path.join(CAPTURAS, `${ETAPA}-login-${v.id}.png`) })
      await page.locator('#email').fill('alguien@negocio.test')
      await page.locator('#password').fill('clave-de-prueba')
      const entrar = page.getByRole('button', { name: 'Ingresar' })
      await entrar.scrollIntoViewIfNeeded()
      correoEntrar = await entrar.evaluate(el => {
        const r = el.getBoundingClientRect()
        const arriba = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return r.bottom <= window.innerHeight + 1 && !!arriba && (arriba === el || el.contains(arriba))
      })
      over = await desborde(page)
    } finally {
      await ctx.close()
    }

    // Tableta registrada: ¿quién eres? → PIN.
    const token = fs.readFileSync(path.join(CAPTURAS, '.tablet-cookie'), 'utf8')
    const tctx = await browser.newContext({ baseURL: BASE, viewport: { width: v.width, height: v.height }, hasTouch: true })
    await tctx.addCookies([{ name: 'activopos_tablet', value: token, url: BASE }])
    const tpage = await tctx.newPage()
    try {
      await tpage.goto('/login')
      await expect(tpage.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible({ timeout: 30_000 })
      await expect(tpage.getByRole('link', { name: 'Entrar con correo y contraseña' })).toBeVisible()
      await tpage.getByRole('button', { name: /Atencion Cliente/ }).click()
      await expect(tpage.getByRole('heading', { name: /Hola, Atencion Cliente/ })).toBeVisible()
      await tpage.waitForTimeout(300)
      await tpage.screenshot({ path: path.join(CAPTURAS, `${ETAPA}-tableta-pin-${v.id}.png`) })
      const borrar = tpage.getByRole('button', { name: 'Borrar el último número' })
      await borrar.scrollIntoViewIfNeeded()
      tabletaEntrar = await borrar.evaluate(el => {
        const r = el.getBoundingClientRect()
        const arriba = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return r.bottom <= window.innerHeight + 1 && !!arriba && (arriba === el || el.contains(arriba))
      })
      over = Math.max(over, await desborde(tpage))
    } finally {
      await tctx.close()
    }
    medidasLogin.push({ viewport: v.id, correoEntrar, tabletaEntrar, desborde: over })
    console.log(`[${ETAPA}] login ${JSON.stringify({ viewport: v.id, correoEntrar, tabletaEntrar, desborde: over })}`)
    if (EXIGE) {
      expect(correoEntrar, '«Ingresar» alcanzable').toBe(true)
      expect(tabletaEntrar, 'el teclado del PIN completo alcanzable').toBe(true)
      expect(over).toBeLessThanOrEqual(1)
    }
  })
}
