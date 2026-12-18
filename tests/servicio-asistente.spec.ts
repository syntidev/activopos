/**
 * Servicio — nombre y tono del asistente (rama feat/servicio-asistente-nombre).
 * El dueño elige en Configuración › Servicio › Nombre y tono una de 3 versiones (Antonio cercano y tú, Sofía cercana y tú,
 * Asistente formal y usted, sin nombre) y un nombre propio opcional (máx. 20) que mantiene el tono. Se prueba:
 *  - el valor por defecto sigue siendo Antonio (settings sin las claves nuevas);
 *  - la tarjeta en /mesero y en el Modo Caja muestra el nombre y el tono elegidos;
 *  - "usted" en la versión formal: rituales de plantilla, "Mi turno", avisos del dueño;
 *  - los rituales que el dueño escribió a mano no se tocan (DB y lo que ve el equipo);
 *  - el nombre propio se valida con Zod (21 caracteres o símbolos → 400).
 * Corre en el tenant "ZZ Caja Pruebas" con una mesera ZZ. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/servicio-asistente.spec.ts
 */
import { test, expect, request as pwRequest, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import path from 'path'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, purgeCajaTenant, seedMenu, type CajaTenant, type Menu } from './helpers/modo-caja'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 180_000 })

const CAPTURAS = path.join(__dirname, '__capturas__')
const MESERO_EMAIL = 'zzcaja-mesero-asistente@example.test'
/** Plantilla de comida (momento "abrir") en tú y en usted. */
const SALUDO = { tu: 'Ofrece algo de tomar mientras deciden', usted: 'Ofrezca algo de tomar mientras deciden' }
const AGUA = { tu: 'Lleva agua y servilletas', usted: 'Lleve agua y servilletas' }
/** Ritual escrito a mano por el dueño (tutea): ninguna versión lo cambia. */
const A_MANO = 'Ofrece el pan de la casa ZZ'

let t: CajaTenant
let meseroId = 0
let menu: Menu

const one = (q: string): string => sql(q).split('\n')[0] ?? ''

function settings(servicio: Record<string, unknown>): void {
  assertCajaTenant(t.businessId)
  const s = { pos_modo_cuentas: true, pos_modo_mesero: true, servicio_tips: { activo: true, chequeo_min: 5, quieta_min: 25, max_por_cuenta: 5, usuarios_off: [], tipos_categoria: {}, ...servicio } }
  sql(`UPDATE businesses SET settings='${JSON.stringify(s)}' WHERE id=${t.businessId}`)
}
const ajuste = (clave: string): string => one(`SELECT JSON_UNQUOTE(JSON_EXTRACT(settings, '$.servicio_tips.${clave}')) FROM businesses WHERE id=${t.businessId}`)
const textos = (): string[] => sql(`SELECT texto FROM servicio_rituales WHERE business_id=${t.businessId} ORDER BY orden`).split('\n').filter(Boolean)

/** Rituales en DB: los 2 de "abrir" de la plantilla (en tú, como los dejó F1) y el escrito a mano. */
function rituales(): void {
  assertCajaTenant(t.businessId)
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  ;[[SALUDO.tu, 'abrir'], [AGUA.tu, 'abrir'], [A_MANO, 'marchar']].forEach(([texto, momento], i) => sql(
    `INSERT INTO servicio_rituales (business_id, texto, momento, activo, orden, updated_at) VALUES (${t.businessId}, '${texto}', '${momento}', 1, ${i}, NOW(3))`))
}

function limpiarCuentas(): void {
  assertCajaTenant(t.businessId)
  const ids = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND status='draft'`).split('\n').filter(Boolean)
  if (ids.length > 0) {
    sql(`DELETE FROM sale_items WHERE sale_id IN (${ids.join(',')})`)
    sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ids.join(',')})`)
  }
  sql(`DELETE FROM servicio_checks WHERE business_id=${t.businessId}`)
}

async function tokenMesero(): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId: meseroId, businessId: t.businessId, role: 'mesero', name: 'ZZ Mesera Eva' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function tableta(browser: Browser, viewport: { width: number; height: number }): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport, hasTouch: true })
  await ctx.addCookies([{ name: 'activopos_session', value: await tokenMesero(), url: BASE }])
  return { ctx, page: await ctx.newPage() }
}

test.beforeAll(async () => {
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  purgeCajaTenant(t.businessId)
  settings({})
  sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
       SELECT ${t.businessId}, 'ZZ Mesera Eva', '${MESERO_EMAIL}', '!no-login', 'mesero', NOW(3)
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${MESERO_EMAIL}')`)
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))
  const api = await apiCaja(t)
  menu = await seedMenu(api, t.businessId)
  await api.dispose()
})

test.afterAll(async () => {
  if (!t) return
  limpiarCuentas()
  sql(`DELETE FROM servicio_rituales WHERE business_id=${t.businessId}`)
  purgeCajaTenant(t.businessId)
  sql(`DELETE FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`)
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='{}' WHERE id=${t.businessId}`)
})

/* ── helpers de pantalla ── */

async function nuevaCuenta(page: Page, etiqueta: string): Promise<void> {
  await page.goto('/mesero')
  await expect(page.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
  const boton = page.getByTestId('mesero-nueva')
  if (!(await boton.isVisible())) {
    const cuentas = page.getByTestId('mesero-boton-cuentas')
    if (await cuentas.isVisible()) await cuentas.click()
    else await page.getByRole('button', { name: /^Cuentas/ }).last().click()
  }
  await boton.click()
  await page.getByTestId('nueva-cuenta-etiqueta').fill(etiqueta)
  await page.getByTestId('nueva-cuenta-crear').click()
  await expect(page.getByTestId('mesero-cuenta-titulo')).toHaveText(etiqueta)
}

/** La tarjeta de /mesero: nombre, trato y texto del primer ritual de "abrir". Captura en 1194 y 390. */
async function tarjetaMesero(browser: Browser, nombre: string, trato: 'tu' | 'usted', texto: string, captura: string): Promise<void> {
  for (const v of [{ n: '1194', w: 1194, h: 834 }, { n: '390', w: 390, h: 844 }]) {
    limpiarCuentas()
    const { ctx, page } = await tableta(browser, { width: v.w, height: v.h })
    try {
      await nuevaCuenta(page, `ZZ Mesa ${v.n}`)
      await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 15_000 })
      await expect(page.getByTestId('antonio-nombre')).toHaveText(nombre)
      await expect(page.getByTestId('antonio-nombre')).toHaveAttribute('data-trato', trato)
      await expect(page.getByTestId('antonio-texto')).toHaveText(texto)
      await expect(page.getByTestId('antonio')).toHaveAttribute('aria-label', `${nombre}: ${texto}`)
      await page.waitForTimeout(450) // la tarjeta termina de entrar
      await page.screenshot({ path: path.join(CAPTURAS, `servicio-asistente-${captura}-${v.n}.png`) })
      // Sin desborde horizontal en el teléfono.
      if (v.n === '390') expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    } finally {
      await ctx.close()
    }
  }
}

/** La tarjeta del Modo Caja (dueño, 1440): nombre y texto. */
async function tarjetaCaja(page: Page, nombre: string, texto: string): Promise<void> {
  limpiarCuentas()
  await page.setViewportSize({ width: 1440, height: 900 })
  await loginCaja(page, t)
  const api = await apiCaja(t)
  const abri = await openOwnCashRegister(api)
  try {
    expect((await api.post('/api/pos/drafts', { data: { label: 'ZZ Barra 1', items: [{ product_id: menu.coca, quantity: 1 }] } })).status()).toBe(201)
    await page.goto('/pos')
    await expect(page.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
    await page.getByTestId('cuenta-fila').filter({ hasText: 'ZZ Barra 1' }).click()
    await expect(page.getByTestId('antonio')).toHaveCount(1, { timeout: 15_000 })
    await expect(page.getByTestId('antonio-nombre')).toHaveText(nombre)
    await expect(page.getByTestId('antonio-texto')).toHaveText(texto)
  } finally {
    if (abri) await closeOwnCashRegister(api)
    await api.dispose()
  }
}

async function abrirConfig(page: Page): Promise<void> {
  await loginCaja(page, t)
  await page.goto('/configuracion?tab=servicio')
  await expect(page.getByTestId('tab-servicio')).toBeVisible({ timeout: 30_000 })
}
async function guardar(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Guardar servicio' }).click()
  await expect(page.getByText('Servicio guardado')).toBeVisible({ timeout: 10_000 })
}
async function contextoMesero(): Promise<{ asistente: { version: string; nombre: string | null; trato: string; genero: string }; rituales: Array<{ texto: string }> }> {
  const api = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await tokenMesero()}` } })
  try {
    const r = await api.get('/api/servicio/contexto')
    expect(r.status()).toBe(200)
    return await r.json() as Awaited<ReturnType<typeof contextoMesero>>
  } finally { await api.dispose() }
}

/* ── Pruebas ── */

test('A01 — por defecto sigue siendo Antonio (tú): settings sin las claves nuevas, tarjeta y configuración', async ({ page, browser }) => {
  settings({})
  rituales()
  const ctx = await contextoMesero()
  expect(ctx.asistente).toEqual({ version: 'antonio', nombre: 'Antonio', genero: 'm', trato: 'tu' })
  expect(ctx.rituales.map(r => r.texto)).toEqual([SALUDO.tu, AGUA.tu, A_MANO])

  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirConfig(page)
  await expect(page.getByTestId('servicio-version-antonio')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Encender a Antonio' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('servicio-vista-previa').getByTestId('antonio-nombre')).toHaveText('Antonio')
  await expect(page.getByTestId('servicio-vista-previa').getByTestId('antonio-contexto')).toContainText('Estoy atento a tus clientes')

  await tarjetaMesero(browser, 'Antonio', 'tu', SALUDO.tu, 'antonio')
})

test('A02 — Sofía (cercana, tú, femenino): se elige en Configuración, se guarda y sale en /mesero y Modo Caja', async ({ page, browser }) => {
  settings({})
  rituales()
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirConfig(page)
  await page.getByTestId('servicio-version-sofia').click()
  await expect(page.getByTestId('servicio-version-sofia')).toHaveAttribute('aria-pressed', 'true')
  const vista = page.getByTestId('servicio-vista-previa')
  await expect(vista.getByTestId('antonio-nombre')).toHaveText('Sofía')
  await expect(vista.getByTestId('antonio-contexto')).toContainText('Estoy atenta a tus clientes')
  await expect(vista.getByTestId('antonio-texto')).toHaveText(SALUDO.tu)
  // Concordancia en Configuración: "Encender a Sofía", "para quien no la necesite".
  await expect(page.getByRole('button', { name: 'Encender a Sofía' })).toBeVisible()
  await expect(page.getByText('Apaga a Sofía para quien no la necesite.', { exact: false })).toBeVisible()
  await vista.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-asistente-config-sofia-1440.png') })
  await guardar(page)
  expect(ajuste('asistente_version')).toBe('sofia')
  expect(ajuste('asistente_nombre')).toBe('')
  // Mismo trato (tú): los rituales no cambian.
  expect(textos()).toEqual([SALUDO.tu, AGUA.tu, A_MANO])

  const ctx = await contextoMesero()
  expect(ctx.asistente).toEqual({ version: 'sofia', nombre: 'Sofía', genero: 'f', trato: 'tu' })
  await tarjetaMesero(browser, 'Sofía', 'tu', SALUDO.tu, 'sofia')
  await tarjetaCaja(page, 'Sofía', SALUDO.tu)
})

test('A03 — Asistente (formal, usted, sin nombre): plantilla a usted, lo escrito a mano intacto, Mi turno y avisos en usted', async ({ page, browser }) => {
  settings({ asistente_version: 'sofia' })
  rituales()
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirConfig(page)
  await page.getByTestId('servicio-version-asistente').click()
  const vista = page.getByTestId('servicio-vista-previa')
  await expect(vista.getByTestId('antonio-nombre')).toHaveText('Asistente')
  await expect(vista.getByTestId('antonio-contexto')).toHaveText('Buen día. Soy su asistente de servicio. Estoy atento a sus clientes y le recuerdo lo que corresponde.')
  await expect(vista.getByTestId('antonio-texto')).toHaveText(SALUDO.usted)
  await expect(page.getByRole('button', { name: 'Encender al asistente' })).toBeVisible()
  // En el formulario: los rituales de plantilla pasan a usted; el escrito a mano queda igual.
  const lista = page.getByTestId('servicio-rituales')
  await expect(lista.getByRole('textbox').nth(0)).toHaveValue(SALUDO.usted)
  await expect(lista.getByRole('textbox').nth(1)).toHaveValue(AGUA.usted)
  await expect(lista.getByRole('textbox').nth(2)).toHaveValue(A_MANO)
  // La plantilla de comida no se vuelve a ofrecer por estar en otro trato.
  await expect(page.getByTestId('servicio-plantilla')).toBeEnabled() // faltan 5 de los 7
  await vista.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(CAPTURAS, 'servicio-asistente-config-asistente-1440.png') })
  await guardar(page)
  expect(ajuste('asistente_version')).toBe('asistente')
  expect(textos()).toEqual([SALUDO.usted, AGUA.usted, A_MANO])

  // Al aplicar la plantilla ahora, entra en usted (y no duplica los 2 que ya están).
  await page.getByTestId('servicio-plantilla').click()
  await expect(lista.locator('li')).toHaveCount(3 + 5)
  await expect(lista.getByRole('textbox').nth(3)).toHaveValue('Lleve salsas y cubiertos')
  await expect(lista.getByRole('textbox').nth(7)).toHaveValue('Despídase e invítelos a volver')
  await guardar(page)
  expect(textos().slice(0, 3)).toEqual([SALUDO.usted, AGUA.usted, A_MANO])

  const ctx = await contextoMesero()
  expect(ctx.asistente).toEqual({ version: 'asistente', nombre: null, genero: 'n', trato: 'usted' })
  expect(ctx.rituales.map(r => r.texto)).toContain(A_MANO)

  await tarjetaMesero(browser, 'Asistente', 'usted', SALUDO.usted, 'asistente')
  await tarjetaCaja(page, 'Asistente', SALUDO.usted)

  // Mi turno de la mesera: en usted y nombrando al asistente sin nombre propio.
  const { ctx: c2, page: tab } = await tableta(browser, { width: 1194, height: 834 })
  try {
    await tab.goto('/mi-turno')
    await expect(tab.getByTestId('mi-turno-datos')).toBeVisible({ timeout: 30_000 })
    await expect(tab.getByText('Buen día, ZZ Mesera Eva.', { exact: false })).toBeVisible()
    await expect(tab.getByTestId('mt-rituales')).toContainText('Marque los rituales en el checklist de cada mesa.')
    await expect(tab.getByTestId('mt-sugerencias')).toContainText('Cuando el asistente sugiera algo, agréguelo con un toque.')
    await expect(tab.getByTestId('mt-opinion')).toContainText('Opinión de sus mesas')
    await tab.screenshot({ path: path.join(CAPTURAS, 'servicio-asistente-miturno-usted-1194.png') })
  } finally { await c2.close() }

  // Avisos del dueño: el consejo del día en usted y la cabecera con el nombre.
  const api = await apiCaja(t)
  try {
    const r = await api.get('/api/servicio/avisos')
    expect(r.status()).toBe(200)
    const d = await r.json() as { asistente: { trato: string }; tip: { texto: string } | null }
    expect(d.asistente.trato).toBe('usted')
    expect(d.tip).not.toBeNull()
    expect(d.tip?.texto).not.toMatch(/\b(te|tus|atiende)\b|tu contador/i)
  } finally { await api.dispose() }
  await page.goto('/escritorio')
  await expect(page.getByTestId('antonio-dueno')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('#antonio-dueno-titulo')).toHaveText('Asistente')
  await expect(page.locator('#antonio-dueno-titulo')).toHaveAttribute('data-trato', 'usted')
})

test('A04 — nombre propio: reemplaza el nombre y conserva el tono; Zod rechaza 21 caracteres y símbolos', async ({ page, browser }) => {
  settings({ asistente_version: 'asistente' })
  rituales()
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirConfig(page)
  const campo = page.getByTestId('servicio-asistente-nombre')
  await expect(campo).toHaveAttribute('maxlength', '20')
  await campo.fill('ZZ Carmen')
  const vista = page.getByTestId('servicio-vista-previa')
  await expect(vista.getByTestId('antonio-nombre')).toHaveText('ZZ Carmen')
  await expect(vista.getByTestId('antonio-contexto')).toHaveText('Buen día. Soy ZZ Carmen, su asistente. Estoy atento a sus clientes y le recuerdo lo que corresponde.')
  await expect(page.getByRole('button', { name: 'Encender a ZZ Carmen' })).toBeVisible()
  await guardar(page)
  expect(ajuste('asistente_version')).toBe('asistente')
  expect(ajuste('asistente_nombre')).toBe('ZZ Carmen')
  await tarjetaMesero(browser, 'ZZ Carmen', 'usted', SALUDO.usted, 'nombre-propio-usted')

  // Con Sofía y otro nombre: vuelve el tú, femenino.
  await page.getByTestId('servicio-version-sofia').click()
  await campo.fill('ZZ Valentina')
  await expect(vista.getByTestId('antonio-contexto')).toContainText('Soy ZZ Valentina. Estoy atenta a tus clientes')
  await guardar(page)
  expect(textos()).toEqual([SALUDO.tu, AGUA.tu, A_MANO])
  await tarjetaMesero(browser, 'ZZ Valentina', 'tu', SALUDO.tu, 'nombre-propio-tu')

  // Zod en la API: más de 20 caracteres o símbolos → 400 y no se guarda.
  const api = await apiCaja(t)
  try {
    const cfg = await (await api.get('/api/servicio/config')).json() as { ajustes: Record<string, unknown>; rituales: Array<{ id: number; texto: string; momento: string; activo: boolean }> }
    const enviar = (nombre: string) => api.put('/api/servicio/config', { data: { ajustes: { ...cfg.ajustes, asistente_nombre: nombre }, rituales: cfg.rituales } })
    expect((await enviar('ZZ Nombre Demasiado L')).status()).toBe(400) // 21
    expect((await enviar('<b>ZZ</b>')).status()).toBe(400)
    expect((await enviar('ZZ Nombre Exacto Vei')).status()).toBe(200) // 20
    expect(ajuste('asistente_nombre')).toBe('ZZ Nombre Exacto Vei')
  } finally { await api.dispose() }
})

test('A05 — volver a Antonio: sin nombre propio todo queda como siempre (y el escrito a mano, intacto)', async ({ page }) => {
  settings({ asistente_version: 'asistente', asistente_nombre: 'ZZ Carmen' })
  rituales()
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrirConfig(page)
  await page.getByTestId('servicio-version-antonio').click()
  await page.getByTestId('servicio-asistente-nombre').fill('')
  await guardar(page)
  expect(ajuste('asistente_version')).toBe('antonio')
  expect(ajuste('asistente_nombre')).toBe('')
  expect(textos()).toEqual([SALUDO.tu, AGUA.tu, A_MANO])
  const ctx = await contextoMesero()
  expect(ctx.asistente).toEqual({ version: 'antonio', nombre: 'Antonio', genero: 'm', trato: 'tu' })
})
