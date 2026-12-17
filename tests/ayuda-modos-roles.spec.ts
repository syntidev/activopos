/**
 * Ayuda al día: modos (POS clásico, Modo Caja, Modo mesero), roles y puertas de entrada, plantillas (rama feat/ayuda-modos-roles).
 *   1. src/lib/roles-info.ts coincide con el CÓDIGO: `home` de cada rol restringido en middleware.ts, la entrada por correo de
 *      login/page.tsx y la entrada con PIN de lib/tableta.ts. Si alguien cambia esos sitios y no la ayuda, esto falla.
 *   2. /ayuda muestra las tarjetas nuevas y el bot responde "modo mesero".
 *   3. El aviso de modos del POS sale al admin con los modos apagados, NO al cajero, y no vuelve tras descartarlo.
 *   4. La línea de rol en Usuarios cambia al cambiar el rol.
 *   5. HelpButton abre la guía `mesero` en /mesero, con el encabezado "Modo mesero — tomas pedidos, la caja cobra".
 * Tenant: "ZZ Caja Pruebas" (tests/helpers/modo-caja.ts). Usuarios de prueba ZZ. Nunca toca 33, 55 ni 87.
 * Correr: TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test tests/ayuda-modos-roles.spec.ts
 */
import fs from 'fs'
import path from 'path'
import { test, expect, type Page } from '@playwright/test'
import { request as pwRequest } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { closeOwnCashRegister, openOwnCashRegister } from './cash-helpers'
import { BASE, apiCaja, assertCajaTenant, ensureCajaTenant, loginCaja, type CajaTenant } from './helpers/modo-caja'
import { ROLES_INFO, ROLES_ORDEN, MODO_MESERO_INFO } from '../src/lib/roles-info'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 120_000 })

const RAIZ = path.join(__dirname, '..')
const CAPTURAS = path.join(__dirname, '__capturas__', 'ayuda-modos-roles')
const leer = (rel: string): string => fs.readFileSync(path.join(RAIZ, rel), 'utf8')
const CAJERO_EMAIL = 'zzcaja-cajero-ayuda@example.test'
const MESERO_EMAIL = 'zzcaja-mesero-ayuda@example.test'
const one = (q: string): string => sql(q).split('\n')[0] ?? ''

let t: CajaTenant
let cajeroId = 0
let meseroId = 0
let settingsOriginal = '{}'
const cajasAbiertas: Array<'admin' | 'cashier'> = []

async function token(userId: number, role: 'admin' | 'cashier' | 'mesero', name: string): Promise<string> {
  assertCajaTenant(t.businessId)
  return new SignJWT({ userId, businessId: t.businessId, role, name, onboardingCompleted: true })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
}
async function entrarComo(page: Page, userId: number, role: 'cashier' | 'mesero', name: string): Promise<void> {
  await page.context().addCookies([{ name: 'activopos_session', value: await token(userId, role, name), url: BASE }])
}
function settings(modoCaja: boolean, modoMesero: boolean): void {
  assertCajaTenant(t.businessId)
  sql(`UPDATE businesses SET settings='${JSON.stringify({ pos_modo_cuentas: modoCaja, pos_modo_mesero: modoMesero })}' WHERE id=${t.businessId}`)
}
const captura = (page: Page, nombre: string): Promise<Buffer> => page.screenshot({ path: path.join(CAPTURAS, `${nombre}.png`), fullPage: false })

test.beforeAll(async () => {
  fs.mkdirSync(CAPTURAS, { recursive: true })
  t = ensureCajaTenant()
  assertCajaTenant(t.businessId)
  settingsOriginal = one(`SELECT settings FROM businesses WHERE id=${t.businessId}`) || '{}'
  for (const [email, name, role] of [[CAJERO_EMAIL, 'ZZ Cajera Ana', 'cashier'], [MESERO_EMAIL, 'ZZ Mesero Pedro', 'mesero']] as const) {
    sql(`INSERT INTO users (business_id, name, email, password, role, updated_at)
         SELECT ${t.businessId}, '${name}', '${email}', '!no-login', '${role}', NOW(3)
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE email='${email}')`)
  }
  cajeroId = Number(one(`SELECT id FROM users WHERE email='${CAJERO_EMAIL}' AND business_id=${t.businessId}`))
  meseroId = Number(one(`SELECT id FROM users WHERE email='${MESERO_EMAIL}' AND business_id=${t.businessId}`))
  // Caja abierta para admin y cajero (sin caja el POS muestra la apertura, no la pantalla de venta).
  const admin = await apiCaja(t)
  if (await openOwnCashRegister(admin)) cajasAbiertas.push('admin')
  await admin.dispose()
  const cajero = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(cajeroId, 'cashier', 'ZZ Cajera Ana')}` } })
  if (await openOwnCashRegister(cajero)) cajasAbiertas.push('cashier')
  await cajero.dispose()
})

test.afterAll(async () => {
  for (const quien of cajasAbiertas) {
    const api = quien === 'admin'
      ? await apiCaja(t)
      : await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${await token(cajeroId, 'cashier', 'ZZ Cajera Ana')}` } })
    await closeOwnCashRegister(api)
    await api.dispose()
  }
  assertCajaTenant(t.businessId)
  // Lo que dejaron los usuarios ZZ del spec (el POS del cajero crea su ticket en curso; la caja que abrió). Solo en el tenant ZZ.
  const ids = [cajeroId, meseroId].filter(n => n > 0).join(',')
  if (ids) {
    const ventas = sql(`SELECT id FROM sales WHERE business_id=${t.businessId} AND cashier_id IN (${ids})`).split('\n').filter(Boolean)
    if (ventas.length > 0) {
      sql(`DELETE FROM sale_payments WHERE sale_id IN (${ventas.join(',')})`)
      sql(`DELETE FROM sale_items WHERE sale_id IN (${ventas.join(',')})`)
      sql(`DELETE FROM sales WHERE business_id=${t.businessId} AND id IN (${ventas.join(',')})`)
    }
    sql(`DELETE FROM cash_movements WHERE business_id=${t.businessId} AND created_by IN (${ids})`)
    sql(`DELETE FROM cash_registers WHERE business_id=${t.businessId} AND cashier_id IN (${ids})`)
    sql(`DELETE FROM activity_logs WHERE business_id=${t.businessId} AND user_id IN (${ids})`)
  }
  sql(`DELETE FROM users WHERE business_id=${t.businessId} AND email IN ('${CAJERO_EMAIL}','${MESERO_EMAIL}')`)
  sql(`UPDATE businesses SET settings='${settingsOriginal.replace(/'/g, "''")}' WHERE id=${t.businessId}`)
})

/* ── 1. roles-info.ts = el código ── */

test('roles-info coincide con el home real del middleware, el login y la tableta', () => {
  const mw = leer('src/middleware.ts')
  const bloque = mw.slice(mw.indexOf('const RESTRICTED_ROLES'), mw.indexOf('function restrictedAllows'))
  const homes = Object.fromEntries([...bloque.matchAll(/(\w+):\s*\{\s*rules:\s*\w+,\s*home:\s*'([^']+)'/g)].map(m => [m[1], m[2]]))
  expect(Object.keys(homes).sort()).toEqual(['kitchen', 'mesero', 'operador_reservas', 'waiter'])
  for (const [rol, home] of Object.entries(homes)) expect(ROLES_INFO[rol as keyof typeof ROLES_INFO].entra, `home de ${rol}`).toBe(home)

  // Correo y clave: super_admin → /businesses, el resto → /escritorio (el middleware luego manda a los restringidos a su home).
  const login = leer('src/app/(auth)/login/page.tsx')
  const m = login.match(/router\.push\(data\.user\?\.role === 'super_admin' \? '([^']+)' : '([^']+)'\)/)
  expect(m, 'redirect del login').not.toBeNull()
  expect(ROLES_INFO.super_admin.entra).toBe(m?.[1])
  expect(ROLES_INFO.admin.entra).toBe(m?.[2])
  expect(ROLES_INFO.cashier.entra).toBe(m?.[2])

  // PIN en la tableta del local.
  const tableta = leer('src/lib/tableta.ts')
  const pin = tableta.match(/HOME_BY_ROLE[^=]*=\s*\{([^}]+)\}/)?.[1] ?? ''
  const pinHomes = Object.fromEntries([...pin.matchAll(/(\w+):\s*'([^']+)'/g)].map(x => [x[1], x[2]]))
  for (const [rol, home] of Object.entries(pinHomes)) expect(ROLES_INFO[rol as keyof typeof ROLES_INFO].entraPin, `PIN de ${rol}`).toBe(home)

  // Todos los roles del enum de Prisma están explicados.
  const schema = leer('prisma/schema.prisma')
  const enumRole = schema.slice(schema.indexOf('enum Role {'), schema.indexOf('}', schema.indexOf('enum Role {')))
  const roles = [...enumRole.matchAll(/^\s+([a-z_]+)\s*$/gm)].map(x => x[1]).sort()
  expect([...ROLES_ORDEN].sort()).toEqual(roles)
})

/* ── 2. /ayuda: tarjetas nuevas y bot ── */

test('/ayuda muestra Modo mesero, Roles y accesos y Plantillas, y el bot responde "modo mesero"', async ({ page }) => {
  await loginCaja(page, t)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/ayuda')
  await page.waitForLoadState('networkidle')
  for (const titulo of ['Modo mesero', 'Roles y accesos', 'Plantillas del catálogo']) {
    await expect(page.getByRole('heading', { name: titulo, exact: true })).toBeVisible()
  }
  await page.getByRole('button', { name: /Roles y accesos/ }).click()
  const modal = page.getByRole('dialog', { name: 'Ayuda: Roles y accesos' })
  await expect(modal).toBeVisible()
  // La guía sale de roles-info.ts: cada rol con su entrada real.
  for (const rol of ROLES_ORDEN) await expect(modal).toContainText(`Entra en: ${ROLES_INFO[rol].entra}`)
  await captura(page, 'ayuda-accesos-1280')
  await page.getByRole('button', { name: 'Cerrar ayuda' }).click()

  await page.getByRole('button', { name: /Modo mesero/ }).first().click()
  await expect(page.getByRole('dialog', { name: 'Ayuda: Modo mesero' })).toContainText('Configuración › Vender y cobrar › Punto de venta')
  await page.getByRole('button', { name: 'Cerrar ayuda' }).click()

  await page.getByRole('button', { name: 'Abrir asistente virtual' }).click()
  await page.getByRole('textbox', { name: 'Escribe tu pregunta' }).fill('cómo activo el modo mesero')
  await page.getByRole('button', { name: 'Enviar' }).click()
  const chat = page.getByRole('dialog', { name: 'Asistente virtual' })
  await expect(chat).not.toContainText('Consultando...', { timeout: 20_000 })
  await expect(chat).toContainText(/modo mesero/i)
  await expect(chat).not.toContainText('No encontré información sobre eso')

  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: 'Cerrar asistente' }).click()
  await page.getByRole('button', { name: /Plantillas del catálogo/ }).click()
  await expect(page.getByRole('dialog', { name: 'Ayuda: Plantillas del catálogo' })).toBeVisible()
  await captura(page, 'ayuda-plantillas-375')
})

/* ── 3. Aviso de modos en el POS ── */

test('el aviso de modos sale al admin con los modos apagados, no al cajero, y no vuelve tras descartarlo', async ({ browser }) => {
  settings(false, false)
  const admin = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 800 } })
  const pa = await admin.newPage()
  await loginCaja(pa, t)
  await pa.goto('/pos')
  const aviso = pa.getByTestId('aviso-modos')
  await expect(aviso).toBeVisible({ timeout: 30_000 })
  await expect(aviso).toContainText('Modo Caja')
  await expect(aviso).toContainText('Modo mesero')
  await expect(aviso.getByRole('link', { name: 'Configuración' })).toHaveAttribute('href', '/configuracion')
  const caja = await aviso.boundingBox()
  expect(caja?.height ?? 0).toBeGreaterThanOrEqual(44)
  await captura(pa, 'pos-aviso-modos-1280')
  await pa.getByTestId('aviso-modos-cerrar').click()
  await expect(aviso).toBeHidden()
  await pa.reload()
  await expect(pa.getByRole('button', { name: 'Abrir ayuda' })).toBeVisible({ timeout: 30_000 })
  await pa.waitForTimeout(1500)
  await expect(pa.getByTestId('aviso-modos')).toHaveCount(0)
  await admin.close()

  // Móvil (otro navegador, sin el descarte): el aviso queda sobre la barra inferior.
  const movil = await browser.newContext({ baseURL: BASE, viewport: { width: 375, height: 812 }, hasTouch: true })
  const pm = await movil.newPage()
  await loginCaja(pm, t)
  await pm.goto('/pos')
  await expect(pm.getByTestId('aviso-modos')).toBeVisible({ timeout: 30_000 })
  await captura(pm, 'pos-aviso-modos-375')
  await movil.close()

  const cajero = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 800 } })
  const pc = await cajero.newPage()
  await entrarComo(pc, cajeroId, 'cashier', 'ZZ Cajera Ana')
  await pc.goto('/pos')
  await expect(pc.getByRole('button', { name: 'Abrir ayuda' })).toBeVisible({ timeout: 30_000 })
  await pc.waitForTimeout(1500)
  await expect(pc.getByTestId('aviso-modos')).toHaveCount(0)
  await cajero.close()
})

/* ── 4. Línea de rol en Usuarios ── */

test('la línea "Entra en · Puede · No puede" cambia al cambiar el rol', async ({ page }) => {
  settings(true, true)
  await loginCaja(page, t)
  await page.setViewportSize({ width: 1280, height: 900 })
  // /usuarios redirige a Configuración › Equipo y accesos (una sola sección de usuarios).
  await page.goto('/usuarios')
  await expect(page).toHaveURL(/tab=equipo$/)
  await page.getByTestId('equipo-agregar').click()
  const linea = page.getByTestId('rol-resumen')
  await expect(linea).toHaveAttribute('data-rol', 'cashier')
  await expect(linea).toContainText(`Entra en: ${ROLES_INFO.cashier.entra} (con PIN: ${ROLES_INFO.cashier.entraPin})`)
  await expect(linea).toContainText(ROLES_INFO.cashier.noPuede)
  await page.getByTestId('equipo-rol').selectOption('admin')
  await expect(linea).toHaveAttribute('data-rol', 'admin')
  await expect(linea).toContainText(`Entra en: ${ROLES_INFO.admin.entra}`)
  await expect(linea).toContainText(ROLES_INFO.admin.puede)
  await captura(page, 'usuarios-linea-rol-1280')
  await page.keyboard.press('Escape')

  // El rol Mesero (con el Modo mesero activo) también trae su línea, en la misma sección.
  await page.goto('/configuracion?tab=equipo')
  await page.getByTestId('equipo-agregar').click()
  const lineaConfig = page.getByTestId('rol-resumen')
  await expect(lineaConfig).toHaveAttribute('data-rol', 'cashier')
  await page.getByTestId('equipo-rol').selectOption('mesero')
  await expect(lineaConfig).toHaveAttribute('data-rol', 'mesero')
  await expect(lineaConfig).toContainText(`Entra en: ${ROLES_INFO.mesero.entra}`)
  await expect(lineaConfig).toContainText(ROLES_INFO.mesero.noPuede)
  await page.setViewportSize({ width: 375, height: 812 })
  await captura(page, 'config-usuarios-mesero-375')
})

/* ── 4b. Configuración › Punto de venta: explicación + Ver ayuda junto a cada interruptor ── */

test('Configuración › Punto de venta explica cada modo y abre su ayuda', async ({ page }) => {
  settings(true, false)
  await loginCaja(page, t)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/configuracion?tab=punto-venta')
  const pv = page.getByTestId('config-punto-venta')
  await expect(pv.getByTestId('explica-modo-caja')).toBeVisible({ timeout: 30_000 })
  await pv.getByTestId('explica-modo-mesero').getByTestId('ver-ayuda-mesero').click()
  await expect(page.getByRole('dialog', { name: 'Ayuda: Modo mesero' })).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar ayuda' }).click()
  await pv.getByTestId('explica-modo-caja').getByTestId('ver-ayuda-pos').click()
  await expect(page.getByRole('dialog', { name: 'Ayuda: Punto de Venta' })).toContainText('Modo Caja')
  await page.getByRole('button', { name: 'Cerrar ayuda' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await pv.scrollIntoViewIfNeeded()
  await captura(page, 'config-punto-venta-1280')
})

/* ── 5. /mesero: HelpButton y encabezado ── */

test('HelpButton abre la guía del Modo mesero en /mesero, con su encabezado', async ({ browser }) => {
  settings(true, true)
  // Admin dentro del panel.
  const admin = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 800 } })
  const pa = await admin.newPage()
  await loginCaja(pa, t)
  await pa.goto('/mesero')
  await expect(pa.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
  await expect(pa.getByTestId('mesero-encabezado')).toContainText(`${MODO_MESERO_INFO.encabezado} — ${MODO_MESERO_INFO.lema}`)
  await pa.getByTestId('modo-mesero').getByRole('button', { name: 'Abrir ayuda' }).click()
  const guia = pa.getByRole('dialog', { name: 'Ayuda: Modo mesero' })
  await expect(guia).toBeVisible()
  await expect(guia).toContainText('Qué NO puede hacer el mesero')
  await pa.waitForTimeout(500)
  await captura(pa, 'mesero-ayuda-1280')
  await admin.close()

  // Rol mesero en su shell mínimo, teléfono.
  const mesero = await browser.newContext({ baseURL: BASE, viewport: { width: 375, height: 812 }, hasTouch: true })
  const pm = await mesero.newPage()
  await entrarComo(pm, meseroId, 'mesero', 'ZZ Mesero Pedro')
  await pm.goto('/mesero')
  await expect(pm.getByTestId('modo-mesero')).toBeVisible({ timeout: 30_000 })
  await expect(pm.getByRole('banner').first()).toContainText(`${MODO_MESERO_INFO.encabezado} — ${MODO_MESERO_INFO.lema}`)
  await expect(pm.getByRole('button', { name: 'Abrir ayuda' })).toBeVisible()
  const ayuda = await pm.getByRole('button', { name: 'Abrir ayuda' }).boundingBox()
  expect(ayuda?.width ?? 0).toBeGreaterThanOrEqual(44)
  await captura(pm, 'mesero-encabezado-375')
  await mesero.close()

  // Modo Caja también trae su HelpButton en la barra (módulo pos).
  const caja = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 800 } })
  const pc = await caja.newPage()
  await loginCaja(pc, t)
  await pc.goto('/pos')
  await expect(pc.getByTestId('modo-caja')).toBeVisible({ timeout: 30_000 })
  await pc.getByTestId('modo-caja').getByRole('button', { name: 'Abrir ayuda' }).click()
  await expect(pc.getByRole('dialog', { name: 'Ayuda: Punto de Venta' })).toBeVisible()
  await caja.close()
})
