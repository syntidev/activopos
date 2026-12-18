/**
 * El aviso del asistente animado (Carlos 2026-12-17, tableta real): entra flotante arriba a la derecha con un resorte y un
 * brillo en el borde, se recoge solo en una píldora a los ~12 s (reloj real: con el reloj falso de Playwright la salida de
 * Framer Motion no termina y el aviso queda a medio encoger, un artefacto de la prueba), la píldora lo vuelve a abrir, «Hecho» registra
 * igual que antes y Marchar / Pedir la cuenta / el total / el buscador / Cobrar quedan libres (elementFromPoint).
 * Movimiento reducido: sin transformaciones. Capturas y GIF (tramos del video de Playwright) en tests/__capturas__/asistente-aviso/.
 * Tenant propio "ZZ Caja Aviso" (slug zzcaja-aviso). Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/asistente-aviso.spec.ts
 */
import { test, expect, request as pwRequest, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { assertCajaTenant } from './helpers/modo-caja'

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const CAPTURAS = path.join(__dirname, '__capturas__', 'asistente-aviso')
const SLUG = 'zzcaja-aviso'
const NAME = 'ZZ Caja Aviso'
const ADMIN_EMAIL = 'zzcaja-aviso-admin@example.test'
const MESERO_EMAIL = 'zzcaja-aviso-mesero@example.test'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const VIEWPORTS = [
  { id: '1280x630', width: 1280, height: 630, teclado: false },
  { id: '1280x300', width: 1280, height: 300, teclado: true },
  { id: '800x1150', width: 800, height: 1150, teclado: false },
  { id: '1194x834', width: 1194, height: 834, teclado: false },
  { id: '390x844', width: 390, height: 844, teclado: false },
] as const

const CATEGORIAS = ['Bebidas calientes', 'Empanadas', 'Postres', 'Jugos naturales']

let businessId = 0
let adminId = 0
let meseroId = 0
let abriCaja = false
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

async function firmar(userId: number, role: string, name: string): Promise<string> {
  assertCajaTenant(businessId)
  return new SignJWT({ userId, businessId, role, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function apiAdmin(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await firmar(adminId, 'admin', 'ZZ Aviso Admin')}` } })
}
async function contexto(browser: Browser, v: { width: number; height: number }, rol: 'mesero' | 'admin', reducido = false, video?: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    baseURL: BASE, viewport: { width: v.width, height: v.height }, hasTouch: true, isMobile: v.width < 768,
    reducedMotion: reducido ? 'reduce' : 'no-preference',
    ...(video ? { recordVideo: { dir: video, size: { width: v.width, height: v.height } } } : {}),
  })
  const token = rol === 'mesero' ? await firmar(meseroId, 'mesero', 'ZZ Mesero Aviso') : await firmar(adminId, 'admin', 'ZZ Aviso Admin')
  await ctx.addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  return { ctx, page: await ctx.newPage() }
}

function limpiarCuentas(): void {
  assertCajaTenant(businessId)
  for (let intento = 0; ; intento++) {
    try {
      sql(`DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${businessId})`)
      sql(`DELETE FROM sale_payments WHERE sale_id IN (SELECT id FROM sales WHERE business_id=${businessId})`)
      sql(`DELETE FROM sales WHERE business_id=${businessId}`)
      break
    } catch (e) {
      if (intento >= 4) throw e
      execFileSync('sleep', ['1'])
    }
  }
  sql(`DELETE FROM servicio_checks WHERE business_id=${businessId}`)
  sql(`DELETE FROM servicio_sugerencias WHERE business_id=${businessId}`)
}

function purgar(): void {
  assertCajaTenant(businessId)
  limpiarCuentas()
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
}

test.beforeAll(async () => {
  fs.mkdirSync(CAPTURAS, { recursive: true })
  sql(`INSERT INTO businesses (name, email, catalog_slug, catalog_active, catalog_title, onboarding_completed, segment, catalog_plan, catalog_template, settings, updated_at)
       SELECT '${NAME}', 'zzcaja-aviso@example.test', '${SLUG}', 0, '${NAME}', 1, 'pruebas', 'negocio_activo', 'generic', '{}', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM businesses WHERE catalog_slug='${SLUG}')`)
  businessId = Number(one(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  assertCajaTenant(businessId)
  for (const [email, nombre, rol] of [[ADMIN_EMAIL, 'ZZ Aviso Admin', 'admin'], [MESERO_EMAIL, 'ZZ Mesero Aviso', 'mesero']]) {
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
  for (const [i, nombre] of CATEGORIAS.entries()) {
    sql(`INSERT INTO categories (business_id, name, sort_order, active, requires_preparation) VALUES (${businessId}, '${nombre}', ${i}, 1, 1)`)
    const cat = Number(one(`SELECT MAX(id) FROM categories WHERE business_id=${businessId} AND name='${nombre}'`))
    for (let k = 1; k <= 3; k++) {
      const r = await api.post('/api/products', { data: { name: `${nombre} ${k}`, price_per_unit_usd: 2 + k, cost_per_unit_usd: 1, stock_quantity: 200, category_id: cat } })
      if (r.status() !== 201) throw new Error(`No se creó ${nombre} ${k}: ${r.status()} ${await r.text()}`)
    }
  }
  abriCaja = await openOwnCashRegister(api)
  await api.dispose()
})

test.afterAll(async () => {
  if (abriCaja) {
    const api = await apiAdmin()
    await closeOwnCashRegister(api)
    await api.dispose()
  }
  purgar()
})

/* ── medidas ── */

/** ¿El elemento está a la vista y un toque en su centro le llega a él (no al aviso)? */
async function libre(page: Page, testId: string): Promise<boolean> {
  const b = page.getByTestId(testId).first()
  if (!(await b.isVisible())) return false
  return b.evaluate(el => {
    const r = el.getBoundingClientRect()
    const puntos: [number, number][] = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.right - 4, r.bottom - 4]]
    return puntos.every(([x, y]) => {
      if (y < 0 || y > window.innerHeight || x < 0 || x > window.innerWidth) return true
      const arriba = document.elementFromPoint(x, y)
      return !!arriba && (arriba === el || el.contains(arriba) || !arriba.closest('[data-testid="antonio-capa"] > *'))
    })
  })
}

/** Caja del aviso o de la píldora en la pantalla. */
async function caja(page: Page, testId: 'antonio' | 'antonio-pildora'): Promise<{ left: number; right: number; top: number; bottom: number; vw: number; vh: number }> {
  return page.getByTestId(testId).evaluate(el => {
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight }
  })
}

/** Abre una cuenta en /mesero con un producto: sale el aviso de «abrir». */
async function cuentaConAviso(page: Page, etiqueta: string): Promise<void> {
  await page.goto('/mesero')
  await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('caja-producto').first()).toBeVisible({ timeout: 20_000 })
  await page.getByTestId('mesero-nueva').click()
  await page.getByTestId('nueva-cuenta-etiqueta').fill(etiqueta)
  await page.getByTestId('nueva-cuenta-crear').click()
  await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(etiqueta)
  await page.getByTestId('caja-buscar').fill('empanadas 1')
  await page.getByTestId('caja-producto').filter({ hasText: 'Empanadas 1' }).first().click()
  await expect(page.getByTestId('mesero-lineas')).toContainText('Empanadas 1')
  await page.getByTestId('caja-buscar').fill('')
  await page.getByTestId('caja-buscar').blur()
  await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 20_000 })
}

/** Un tramo del video de Playwright (cuadros reales a 25 fps) como GIF: la esquina superior derecha, desde `desde` s. */
function gif(video: string, desde: number, dura: number, salida: string): void {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', desde.toFixed(2), '-t', dura.toFixed(2), '-i', video,
    '-vf', 'crop=460:340:in_w-460:0,fps=25,split[a][b];[a]palettegen[p];[b][p]paletteuse', salida])
}

/* ── /mesero en los cinco viewports ── */

for (const v of VIEWPORTS) {
  test(`mesero ${v.id}: el aviso arriba a la derecha sin tapar Marchar, Pedir la cuenta, el total ni el buscador`, async ({ browser }) => {
    limpiarCuentas()
    const { ctx, page } = await contexto(browser, { width: 1194, height: 834 }, 'mesero')
    try {
      await cuentaConAviso(page, `ZZ Mesa ${v.id}`)
      await page.setViewportSize({ width: v.width, height: v.height })
      if (v.width < 768) await page.getByRole('button', { name: /^Productos/ }).click()
      if (v.teclado) {
        await page.getByTestId('caja-buscar').focus()
        await page.getByTestId('caja-buscar').fill('a')
      }
      await page.waitForTimeout(1_400)

      if (v.teclado) {
        // Teclado abierto: solo la píldora, arriba a la derecha.
        await expect(page.getByTestId('antonio')).toHaveCount(0)
        await expect(page.getByTestId('antonio-pildora')).toBeVisible()
        const p = await caja(page, 'antonio-pildora')
        expect(p.vw - p.right, 'pegada al borde derecho').toBeLessThanOrEqual(16)
      } else {
        await expect(page.getByTestId('antonio')).toBeVisible()
        const c = await caja(page, 'antonio')
        expect(c.vw - c.right, 'pegado al borde derecho').toBeLessThanOrEqual(16)
        expect(c.top, 'arriba, no en la mitad de abajo').toBeLessThan(c.vh / 2)
        if (v.width >= 768) expect(c.right - c.left, '≈ 340 px en tableta').toBeLessThanOrEqual(342)
        else expect(c.vw - (c.right - c.left), 'el ancho útil menos márgenes en el teléfono').toBeLessThanOrEqual(26)
      }
      await page.screenshot({ path: path.join(CAPTURAS, `mesero-${v.id}.png`) })
      expect(await libre(page, 'caja-buscar'), 'el buscador libre').toBe(true)
      if (v.width < 768) {
        await page.getByRole('navigation', { name: 'Vistas del modo mesero' }).getByRole('button', { name: /^ZZ Mesa/ }).click()
        await page.waitForTimeout(900)
        await page.screenshot({ path: path.join(CAPTURAS, `mesero-${v.id}-cuenta.png`) })
      }
      expect(await libre(page, 'mesero-marchar'), 'Marchar libre').toBe(true)
      if (!v.teclado) {
        expect(await libre(page, 'mesero-pedir-cuenta'), 'Pedir la cuenta libre').toBe(true)
        expect(await libre(page, 'mesero-total'), 'el total libre').toBe(true)
      }
    } finally {
      await ctx.close()
    }
  })
}

/* ── se recoge en píldora, la píldora lo reabre y «Hecho» registra ── */

test('se recoge solo a los ~12 s en la píldora, la píldora lo reabre y «Hecho» registra el ritual', async ({ browser }) => {
  limpiarCuentas()
  const carpeta = path.join(CAPTURAS, '.video')
  const { ctx, page } = await contexto(browser, { width: 1280, height: 630 }, 'mesero', false, carpeta)
  const t0 = Date.now()
  let tEntrada = 0
  let tRecoge = 0
  try {
    await cuentaConAviso(page, 'ZZ Mesa reloj')
    const primera = await page.getByTestId('antonio').getAttribute('data-regla')
    // Entrada: «Ahora no» saca el primer aviso hacia la derecha y entra el segundo ritual (tramo del video → GIF).
    tEntrada = (Date.now() - t0) / 1000
    await page.getByTestId('antonio-ahora-no').click()
    await page.waitForTimeout(1_500)
    await expect(page.getByTestId('antonio')).toHaveCount(1)
    await expect(page.getByTestId('antonio')).not.toHaveAttribute('data-regla', primera ?? '')
    const regla = await page.getByTestId('antonio').getAttribute('data-regla')
    await page.screenshot({ path: path.join(CAPTURAS, 'aviso-abierto-1280x630.png') })

    // A los 10 s sigue abierto; a los 12 s se recoge en la píldora (reloj real: ver el reporte).
    await page.waitForTimeout(9_000)
    await expect(page.getByTestId('antonio')).toBeVisible()
    tRecoge = (Date.now() - t0) / 1000
    await page.waitForTimeout(2_500)
    await expect(page.getByTestId('antonio-pildora')).toBeVisible()
    await expect(page.getByTestId('antonio')).toHaveCount(0)
    await expect(page.getByTestId('antonio-pildora-cuenta')).toHaveText('1')
    const p = await caja(page, 'antonio-pildora')
    expect(p.vw - p.right).toBeLessThanOrEqual(16)
    expect(p.top).toBeLessThan(140)
    await page.screenshot({ path: path.join(CAPTURAS, 'pildora-1280x630.png') })
    expect(await libre(page, 'mesero-marchar'), 'Marchar libre con la píldora').toBe(true)

    // La píldora lo reabre: mismo aviso.
    await page.getByTestId('antonio-pildora').click()
    await expect(page.getByTestId('antonio')).toBeVisible()
    await expect(page.getByTestId('antonio')).toHaveAttribute('data-regla', regla ?? '')
    await expect(page.getByTestId('antonio-pildora')).toHaveCount(0)

    // «Hecho» registra igual que antes (servicio_checks) y el aviso se va.
    const cuentaId = one(`SELECT id FROM sales WHERE business_id=${businessId} AND status='draft' ORDER BY id DESC LIMIT 1`)
    await page.getByTestId('antonio-hecho').click()
    await expect(page.getByTestId('antonio')).toHaveCount(0)
    await expect.poll(() => one(`SELECT COUNT(*) FROM servicio_checks WHERE business_id=${businessId} AND cuenta_id=${cuentaId} AND estado='hecho'`), { timeout: 10_000 }).toBe('1')
  } finally {
    await ctx.close()
    const video = await page.video()?.path()
    if (video && tEntrada > 0) gif(video, tEntrada - 0.1, 1.6, path.join(CAPTURAS, 'entrada.gif'))
    if (video && tRecoge > 0) gif(video, tRecoge, 2.6, path.join(CAPTURAS, 'recogido.gif'))
    fs.rmSync(carpeta, { recursive: true, force: true })
  }
})

/* ── movimiento reducido: sin deslizar, sin brillo ── */

/** Transformaciones de cada cuadro durante 1 s desde «Ahora no» (sale el aviso y entra el siguiente). */
async function transformacionesAlCambiar(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    const w = window as unknown as { __muestras: string[] }
    w.__muestras = []
    const fin = performance.now() + 1_000
    const mirar = (): void => {
      document.querySelectorAll('[data-testid="antonio-capa"] > *').forEach(el => w.__muestras.push(getComputedStyle(el).transform))
      if (performance.now() < fin) requestAnimationFrame(mirar)
    }
    requestAnimationFrame(mirar)
  })
  await page.getByTestId('antonio-ahora-no').click()
  await page.waitForTimeout(1_300)
  return page.evaluate(() => (window as unknown as { __muestras: string[] }).__muestras)
}

for (const reducido of [false, true]) {
  test(reducido
    ? 'movimiento reducido: el aviso entra y sale solo con opacidad (sin transformación) y sin brillo'
    : 'control: con movimiento normal la medición sí ve el deslizamiento', async ({ browser }) => {
    limpiarCuentas()
    const { ctx, page } = await contexto(browser, { width: 1280, height: 630 }, 'mesero', reducido)
    try {
      await cuentaConAviso(page, reducido ? 'ZZ Mesa quieta' : 'ZZ Mesa control')
      const muestras = await transformacionesAlCambiar(page)
      expect(muestras.length, 'hubo cuadros con aviso').toBeGreaterThan(10)
      const movidas = muestras.filter(t => t !== 'none')
      if (reducido) {
        expect(movidas, 'sin transformación').toEqual([])
        const brillo = await page.getByTestId('antonio').evaluate(el => getComputedStyle(el, '::before').animationName)
        expect(brillo).toBe('none')
      } else {
        expect(movidas.length, 'el resorte transforma').toBeGreaterThan(0)
      }
    } finally {
      await ctx.close()
    }
  })
}

/* ── Modo Caja (cajera): el mismo aviso, Cobrar y Marchar libres ── */

test('Modo Caja 1280×630: el mismo aviso arriba a la derecha; Cobrar, Marchar y el total libres', async ({ browser }) => {
  limpiarCuentas()
  const mesero = await contexto(browser, { width: 1194, height: 834 }, 'mesero')
  try {
    await cuentaConAviso(mesero.page, 'ZZ Mesa caja')
    // El plato se guarda solo en la cuenta (autoguardado): con platos, la caja muestra Marchar y Cobrar.
    await expect.poll(() => one(`SELECT COUNT(*) FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE s.business_id=${businessId}`), { timeout: 15_000 }).not.toBe('0')
  } finally {
    await mesero.ctx.close()
  }
  const { ctx, page } = await contexto(browser, { width: 1280, height: 630 }, 'admin')
  try {
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('cuenta-fila').filter({ hasText: 'ZZ Mesa caja' }).click()
    await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 20_000 })
    await page.waitForTimeout(900)
    // En la caja Marchar va arriba de la columna de la cuenta: el aviso se corre a su izquierda, arriba.
    const c = await caja(page, 'antonio')
    expect(c.top).toBeLessThan(c.vh / 2)
    await page.screenshot({ path: path.join(CAPTURAS, 'modo-caja-1280x630.png') })
    for (const id of ['cuenta-cobrar', 'cuenta-marchar', 'cuenta-total', 'caja-buscar']) expect(await libre(page, id), `${id} libre`).toBe(true)
  } finally {
    await ctx.close()
  }
})

/* ── POS clásico (tienda): el mismo aviso; Cobrar libre en escritorio y en el teléfono ── */

for (const v of [{ id: '1280x630', width: 1280, height: 630 }, { id: '390x844', width: 390, height: 844 }]) {
  test(`POS clásico ${v.id}: el mismo aviso arriba a la derecha y Cobrar libre`, async ({ browser }) => {
    limpiarCuentas()
    assertCajaTenant(businessId)
    const antes = one(`SELECT settings FROM businesses WHERE id=${businessId}`)
    sql(`UPDATE businesses SET settings=JSON_SET(settings, '$.pos_modo_cuentas', false) WHERE id=${businessId}`)
    const { ctx, page } = await contexto(browser, { width: v.width, height: v.height }, 'admin')
    try {
      await page.goto('/pos')
      const box = page.getByPlaceholder('Buscar producto o código...')
      await expect(box).toBeVisible({ timeout: 30_000 })
      await box.fill('Empanadas 1')
      await page.getByTestId('product-card').filter({ hasText: 'Empanadas 1' }).first().click()
      await box.fill('')
      await box.blur()
      await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 20_000 })
      await page.waitForTimeout(900)
      const c = await caja(page, 'antonio')
      expect(c.vw - c.right).toBeLessThanOrEqual(16)
      expect(c.top).toBeLessThan(c.vh / 2)
      await page.screenshot({ path: path.join(CAPTURAS, `pos-clasico-${v.id}.png`) })
      const cobrar = v.width < 768 ? page.getByTestId('pos-cart-bar').getByRole('button', { name: 'Cobrar' }) : page.getByRole('button', { name: 'Procesar Pago', exact: true })
      await expect(cobrar).toBeVisible()
      const libreCobrar = await cobrar.evaluate(el => {
        const r = el.getBoundingClientRect()
        const arriba = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return !!arriba && (arriba === el || el.contains(arriba))
      })
      expect(libreCobrar, 'Cobrar libre').toBe(true)
    } finally {
      await ctx.close()
      sql(`UPDATE businesses SET settings='${antes.replace(/'/g, "''")}' WHERE id=${businessId}`)
    }
  })
}
