import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type APIResponse, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { BASE, CAPTURAS, ensureBusiness, ensureUser, login, sql } from './helpers/restaurante-kds'

/**
 * Restaurante · Lote 4 — tableta compartida con PIN: registro y revocación de tabletas, PIN solo con hash, bloqueo de 5 intentos
 * guardado en la base, lista de nombres solo en una tableta registrada (404 fuera), mismos roles del middleware, entrada por
 * nombre y PIN en pantalla, cierre por inactividad y capturas en 4 viewports. Solo activopos_kds / activopos_rest_tmp.
 */

test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })

const SHOTS = path.join(CAPTURAS, '..', 'restaurante-operable', 'lote-4')
const STATE_FILE = path.join(SHOTS, '.tableta.json')
const VIEWPORTS = [{ w: 375, h: 812 }, { w: 768, h: 1024 }, { w: 1024, h: 768 }, { w: 1280, h: 800 }] as const
const PIN_WAITER = '4821'
const PIN_COOK = '7305'
const PIN_CASHIER = '1960'
const TABLET_COOKIE = 'activopos_tablet'
type Cookie = Awaited<ReturnType<BrowserContext['storageState']>>['cookies'][number]

let A = 0
let B = 0
let admin = 0, waiter = 0, cook = 0, cashier = 0, otherWaiter = 0
let tabletId = 0

type Json = Record<string, unknown>
const call = (ctx: BrowserContext, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, data?: Json): Promise<APIResponse> => ctx.request.fetch(`${BASE}${url}`, { method, data })
const json = async <T>(r: APIResponse): Promise<T> => (await r.json()) as T
const enter = (ctx: BrowserContext, userId: number, pin: string): Promise<APIResponse> => call(ctx, 'POST', '/api/auth/tableta/entrar', { user_id: userId, pin })
const attempts = (uid: number): string => sql(`SELECT CONCAT(failed_count,'|',IF(locked_until IS NULL,'libre','bloqueado')) FROM restaurante_tablet_attempts WHERE user_id=${uid} AND tablet_id=${tabletId}`)

async function adminContext(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext()
  await login(ctx, A, 'admin', admin)
  return ctx
}

/** Contexto nuevo con SOLO la cookie de la tableta (sin sesión): lo que tiene un equipo registrado antes de que alguien entre. */
async function tabletContext(browser: Browser, viewport?: { width: number; height: number }): Promise<BrowserContext> {
  const cookies = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Cookie[]
  return browser.newContext({ storageState: { cookies, origins: [] }, ...(viewport ? { viewport } : {}) })
}

async function noOverflow(page: Page): Promise<void> {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(over).toBeLessThanOrEqual(1)
}

/** Registra una tableta como administrador y guarda su cookie para los demás tests. */
async function registerTablet(browser: Browser, idle: number): Promise<{ boss: BrowserContext; res: APIResponse }> {
  const boss = await adminContext(browser)
  const res = await call(boss, 'POST', '/api/restaurante/tabletas', { name: 'Tableta salón', idle_minutes: idle })
  expect(res.status()).toBe(201)
  tabletId = (await json<{ tablet: { id: number } }>(res)).tablet.id
  const cookies = (await boss.storageState()).cookies.filter(c => c.name === TABLET_COOKIE)
  expect(cookies).toHaveLength(1)
  fs.writeFileSync(STATE_FILE, JSON.stringify(cookies))
  return { boss, res }
}

test.beforeAll(() => {
  A = ensureBusiness('zzkds-e', true)
  B = ensureBusiness('zzkds-d', true)
  admin = ensureUser(A, 'admin', 'Admin Tab')
  waiter = ensureUser(A, 'waiter', 'Mesonero Tab')
  cook = ensureUser(A, 'kitchen', 'Cocina Tab')
  cashier = ensureUser(A, 'cashier', 'Caja Tab')
  otherWaiter = ensureUser(B, 'waiter', 'Mesonero Ajeno')
  sql(`UPDATE users SET is_active=1 WHERE business_id IN (${A},${B})`)
  sql(`UPDATE businesses SET restaurante_enabled=1, active=1, subscription_active=1 WHERE id IN (${A},${B})`)
  sql(`DELETE FROM restaurante_tablets WHERE business_id IN (${A},${B})`)
  sql(`DELETE FROM restaurante_user_pins WHERE business_id IN (${A},${B})`)
  fs.mkdirSync(SHOTS, { recursive: true })
})

test('solo el administrador registra tabletas y asigna PIN; el PIN solo se guarda con hash', async ({ browser }) => {
  const staff = await browser.newContext()
  await login(staff, A, 'waiter', waiter)
  expect((await call(staff, 'POST', '/api/restaurante/tabletas', { name: 'Salón' })).status()).toBe(403)
  expect((await call(staff, 'PUT', '/api/restaurante/tabletas/pin', { user_id: waiter, pin: PIN_WAITER })).status()).toBe(403)
  await staff.close()

  const early = await adminContext(browser)
  expect((await call(early, 'POST', '/api/restaurante/tabletas', { name: '' })).status()).toBe(400)
  await early.close()

  const { boss, res } = await registerTablet(browser, 1)
  const cookie = res.headersArray().find(h => h.name.toLowerCase() === 'set-cookie' && h.value.startsWith(TABLET_COOKIE))?.value ?? ''
  expect(cookie).toMatch(/HttpOnly/i)
  expect(cookie).toMatch(/Secure/i)
  expect(cookie).toMatch(/SameSite=Lax/i)
  // en la base solo hay la huella (sha256 = 64 hex), nunca el token
  const token = /^activopos_tablet=([^;]+)/.exec(cookie)?.[1] ?? ''
  expect(token.length).toBeGreaterThan(30)
  expect(sql(`SELECT token_hash FROM restaurante_tablets WHERE id=${tabletId}`)).toMatch(/^[0-9a-f]{64}$/)
  expect(sql(`SELECT COUNT(*) FROM restaurante_tablets WHERE token_hash='${token}'`)).toBe('0')

  for (const bad of ['123', '12345', 'abcd', '12a4', '']) {
    expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: waiter, pin: bad })).status(), `PIN "${bad}"`).toBe(400)
  }
  expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: admin, pin: '1111' })).status()).toBe(404) // el administrador no entra con PIN
  expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: otherWaiter, pin: '1111' })).status()).toBe(404) // usuario de otro negocio
  for (const [uid, pin] of [[waiter, PIN_WAITER], [cook, PIN_COOK], [cashier, PIN_CASHIER]] as const) {
    expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: uid, pin })).status()).toBe(200)
    const hash = sql(`SELECT pin_hash FROM restaurante_user_pins WHERE user_id=${uid}`)
    expect(hash).toMatch(/^\$2[aby]\$/)
    expect(hash).not.toContain(pin)
  }
  const text = await (await call(boss, 'GET', '/api/restaurante/tabletas/pin')).text()
  expect(text).not.toMatch(/pin_hash|\$2[aby]\$/)
  expect(JSON.parse(text)).toMatchObject({ user_ids: expect.arrayContaining([waiter, cook, cashier]) })
  const tabletsText = await (await call(boss, 'GET', '/api/restaurante/tabletas')).text()
  expect(tabletsText).not.toMatch(/token/)
  expect(JSON.parse(tabletsText).tablets[0]).toMatchObject({ name: 'Tableta salón', current: true })
  await boss.close()
})

test('la lista de nombres solo existe en una tableta registrada: fuera de ella es 404', async ({ browser }) => {
  const stranger = await browser.newContext()
  expect((await call(stranger, 'GET', '/api/auth/tableta/usuarios')).status()).toBe(404)
  await stranger.addCookies([{ name: TABLET_COOKIE, value: 'inventado-0123456789-inventado-0123456789', url: BASE }])
  expect((await call(stranger, 'GET', '/api/auth/tableta/usuarios')).status()).toBe(404)
  expect((await enter(stranger, waiter, PIN_WAITER)).status()).toBe(404) // tampoco se puede probar PIN
  await stranger.close()

  // un administrador con sesión, pero en un equipo que no es tableta, tampoco la ve
  const boss = await adminContext(browser)
  expect((await call(boss, 'GET', '/api/auth/tableta/usuarios')).status()).toBe(404)
  await boss.close()

  const tablet = await tabletContext(browser)
  const res = await call(tablet, 'GET', '/api/auth/tableta/usuarios')
  expect(res.status()).toBe(200)
  const body = await res.text()
  const data = JSON.parse(body) as { users: Array<{ id: number; name: string; role: string }> }
  expect(data.users.map(u => u.id).sort()).toEqual([waiter, cook, cashier].sort())
  expect(data.users.every(u => Object.keys(u).sort().join() === 'id,name,role')).toBe(true) // sin correo, sin hash
  expect(body).not.toMatch(/@zzkds\.test|password|pin/i)
  await tablet.close()
})

test('5 intentos fallidos bloquean 5 minutos, guardado en la base; el PIN correcto no abre mientras dure', async ({ browser }) => {
  const tablet = await tabletContext(browser)
  const other = ensureUser(A, 'waiter', 'Mesonero Dos')
  const boss = await adminContext(browser)
  await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: other, pin: '2468' })
  await boss.close()

  for (let i = 1; i <= 4; i++) expect((await enter(tablet, waiter, '0000')).status(), `intento ${i}`).toBe(401)
  expect(attempts(waiter)).toBe('4|libre')
  const fifth = await enter(tablet, waiter, '0000')
  expect(fifth.status()).toBe(429)
  expect((await json<{ locked_minutes: number }>(fifth)).locked_minutes).toBe(5)
  expect(attempts(waiter)).toMatch(/^5\|bloqueado$/)
  expect(Number(sql(`SELECT TIMESTAMPDIFF(MINUTE, NOW(3), locked_until) FROM restaurante_tablet_attempts WHERE user_id=${waiter}`))).toBeGreaterThanOrEqual(4)

  const correct = await enter(tablet, waiter, PIN_WAITER)
  expect(correct.status()).toBe(429) // ni con el PIN correcto
  expect(JSON.stringify(correct.headersArray())).not.toContain('activopos_session')

  // el bloqueo es de ESE usuario en ESA tableta: otro usuario entra normal
  expect((await enter(tablet, other, '2468')).status()).toBe(200)

  // pasado el tiempo (se adelanta el reloj en la base), el PIN correcto vuelve a abrir y el contador se reinicia
  sql(`UPDATE restaurante_tablet_attempts SET locked_until=DATE_SUB(NOW(3), INTERVAL 1 MINUTE) WHERE user_id=${waiter}`)
  const ok = await enter(tablet, waiter, PIN_WAITER)
  expect(ok.status()).toBe(200)
  expect(attempts(waiter)).toBe('0|libre')
  const okBody = await ok.text()
  expect(okBody).not.toContain(PIN_WAITER)
  expect(JSON.parse(okBody)).toMatchObject({ ok: true, home: '/restaurante/mesas' })
  await tablet.close()
})

test('el administrador levanta un bloqueo reasignando el PIN; usuario de otro negocio o sin PIN no entra', async ({ browser }) => {
  const tablet = await tabletContext(browser)
  const boss = await adminContext(browser)
  for (let i = 0; i < 5; i++) await enter(tablet, cook, '9999')
  expect(attempts(cook)).toMatch(/bloqueado/)
  expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: cook, pin: PIN_COOK })).status()).toBe(200)
  expect(sql(`SELECT COUNT(*) FROM restaurante_tablet_attempts WHERE user_id=${cook}`)).toBe('0')
  expect((await enter(tablet, cook, PIN_COOK)).status()).toBe(200)

  // la tableta es de UN negocio: un usuario de otro negocio (aunque tenga PIN) no entra por ella
  sql(`INSERT INTO restaurante_user_pins (business_id,user_id,pin_hash,updated_at) VALUES (${B},${otherWaiter},'$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012',NOW(3)) ON DUPLICATE KEY UPDATE updated_at=NOW(3)`)
  expect((await enter(tablet, otherWaiter, PIN_WAITER)).status()).toBe(401)
  expect(sql(`SELECT COUNT(*) FROM restaurante_tablet_attempts WHERE user_id=${otherWaiter}`)).toBe('0')
  expect((await enter(tablet, admin, '1111')).status()).toBe(401) // el administrador nunca entra con PIN
  sql(`DELETE FROM restaurante_user_pins WHERE user_id=${otherWaiter}`)
  await boss.close()
  await tablet.close()
})

test('la sesión por PIN respeta los roles de siempre: el mesonero no ve Finanzas aunque escriba la URL', async ({ browser }) => {
  const tablet = await tabletContext(browser)
  expect((await enter(tablet, waiter, PIN_WAITER)).status()).toBe(200)
  const page = await tablet.newPage()
  for (const url of ['/finanzas', '/configuracion', '/usuarios', '/pos']) {
    await page.goto(url)
    await expect(page, url).toHaveURL(/\/restaurante\/mesas/)
  }
  expect((await call(tablet, 'GET', '/api/restaurante/estaciones')).status()).toBe(403)
  expect((await call(tablet, 'GET', '/api/finanzas/resumen')).status()).toBe(403)
  expect((await call(tablet, 'POST', '/api/restaurante/tabletas', { name: 'Intruso' })).status()).toBe(403)
  expect((await call(tablet, 'PUT', '/api/restaurante/tabletas/pin', { user_id: waiter, pin: '0001' })).status()).toBe(403)
  await tablet.close()

  const kitchen = await tabletContext(browser)
  expect((await enter(kitchen, cook, PIN_COOK)).status()).toBe(200)
  const kp = await kitchen.newPage()
  await kp.goto('/finanzas')
  await expect(kp).toHaveURL(/\/kds/)
  await kitchen.close()

  const till = await tabletContext(browser)
  const entered = await enter(till, cashier, PIN_CASHIER)
  expect(entered.status()).toBe(200)
  expect(JSON.parse(await entered.text())).toMatchObject({ home: '/pos' })
  const cp = await till.newPage()
  await cp.goto('/finanzas')
  await expect(cp).toHaveURL(/\/pos/) // la caja sigue sin finanzas
  await till.close()
})

test('el login con correo y contraseña sigue igual: fuera de una tableta sale el formulario de siempre', async ({ browser }) => {
  const plain = await browser.newContext()
  const page = await plain.newPage()
  await page.goto('/login')
  await expect(page.getByLabel('Correo electrónico')).toBeVisible()
  await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible()
  expect((await call(plain, 'POST', '/api/auth/login', { email: 'nadie@zzkds.test', password: 'xxxxxx' })).status()).toBe(401)
  await plain.close()

  const tablet = await tabletContext(browser)
  const tp = await tablet.newPage()
  await tp.goto('/login?correo=1') // en la tableta, el enlace "Entrar con correo" lleva al formulario normal
  await expect(tp.getByLabel('Correo electrónico')).toBeVisible()
  await tablet.close()
})

test('en pantalla: nombre, PIN, entra directo; "Cambiar de usuario" siempre visible; cierre por inactividad', async ({ browser }) => {
  const tablet = await tabletContext(browser)
  const page = await tablet.newPage()
  await page.clock.install()
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Mesonero Tab/ })).toBeVisible()
  await expect(page.getByText('Admin Tab')).toHaveCount(0)
  await page.getByRole('button', { name: /Mesonero Tab/ }).click()
  await expect(page.getByText('Escribe tu PIN de 4 números')).toBeVisible()
  for (const d of '0000') await page.getByRole('button', { name: d, exact: true }).click()
  await expect(page.locator('section [role=alert]')).toContainText('PIN incorrecto')
  for (const d of PIN_WAITER) await page.getByRole('button', { name: d, exact: true }).click()
  await expect(page).toHaveURL(/\/restaurante\/mesas/)
  const switcher = page.getByRole('button', { name: 'Cambiar de usuario' })
  await expect(switcher).toBeVisible()
  expect((await switcher.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)

  await switcher.click()
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible()

  // otra vez dentro y sin tocar nada: la tableta tiene 1 minuto de inactividad
  await page.getByRole('button', { name: /Mesonero Tab/ }).click()
  for (const d of PIN_WAITER) await page.getByRole('button', { name: d, exact: true }).click()
  await expect(page).toHaveURL(/\/restaurante\/mesas/)
  await page.clock.fastForward('01:10')
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible({ timeout: 15_000 })
  await tablet.close()
})

const lockCount = (uid: number): string => sql(`SELECT lock_count FROM restaurante_tablet_attempts WHERE user_id=${uid} AND tablet_id=${tabletId}`)
const expireLock = (uid: number): void => { sql(`UPDATE restaurante_tablet_attempts SET locked_until=DATE_SUB(NOW(3), INTERVAL 1 MINUTE) WHERE user_id=${uid} AND tablet_id=${tabletId} AND locked_until IS NOT NULL`) }

test('ráfaga de intentos justo cuando vence el bloqueo: un solo reinicio, a lo sumo 5 comparaciones y un solo bloqueo contado', async ({ browser }) => {
  const tablet = await tabletContext(browser)
  const boss = await adminContext(browser)
  const burstUser = ensureUser(A, 'waiter', 'Mesonero Tres')
  expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: burstUser, pin: '1357' })).status()).toBe(200)
  // estado justo al vencer: 5 fallos, bloqueo ya pasado, 1 bloqueo seguido
  sql(`INSERT INTO restaurante_tablet_attempts (tablet_id,user_id,failed_count,locked_until,lock_count) VALUES (${tabletId},${burstUser},5,DATE_SUB(NOW(3), INTERVAL 1 SECOND),1)`)

  const burst = await Promise.all(Array.from({ length: 12 }, () => enter(tablet, burstUser, '0000')))
  const statuses = burst.map(r => r.status())
  expect(statuses).not.toContain(200)
  expect(statuses.filter(s => s === 401).length, 'PIN comparados de más en la ráfaga').toBeLessThanOrEqual(5)
  expect(statuses.filter(s => s === 401 || s === 429).length).toBe(12)
  expect(lockCount(burstUser)).toBe('2') // el bloqueo se cuenta una sola vez aunque lleguen 12 a la vez
  expect(attempts(burstUser)).toMatch(/\|bloqueado$/)

  await call(boss, 'DELETE', '/api/restaurante/tabletas/pin', { user_id: burstUser })
  await boss.close()
  await tablet.close()
})

test('3 bloqueos seguidos dejan al usuario bloqueado en esa tableta hasta que el administrador le reinicie el PIN', async ({ browser }) => {
  const tablet = await tabletContext(browser)
  const boss = await adminContext(browser)
  const blocked = ensureUser(A, 'waiter', 'Mesonero Tres')
  expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: blocked, pin: '1357' })).status()).toBe(200)

  for (const cycle of [1, 2, 3]) {
    expireLock(blocked)
    for (let i = 1; i <= 4; i++) expect((await enter(tablet, blocked, '0000')).status(), `ciclo ${cycle} intento ${i}`).toBe(401)
    const fifth = await enter(tablet, blocked, '0000')
    expect(fifth.status(), `ciclo ${cycle}`).toBe(cycle < 3 ? 429 : 423)
    expect(lockCount(blocked)).toBe(String(cycle))
    if (cycle === 3) expect(await json<{ error: string; blocked: boolean }>(fifth)).toEqual({ error: 'Este usuario quedó bloqueado. Pídele al encargado que te dé un PIN nuevo.', blocked: true })
  }
  // aunque pase el tiempo y aunque escriba el PIN correcto, sigue bloqueado
  expireLock(blocked)
  expect((await enter(tablet, blocked, '1357')).status()).toBe(423)
  expect(attempts(blocked)).toMatch(/^5\|/)
  // los demás usuarios de la tableta no se afectan
  expect((await enter(tablet, waiter, PIN_WAITER)).status()).toBe(200)

  // el administrador le reinicia el PIN: borra los intentos y vuelve a entrar
  expect((await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: blocked, pin: '2580' })).status()).toBe(200)
  expect(sql(`SELECT COUNT(*) FROM restaurante_tablet_attempts WHERE user_id=${blocked}`)).toBe('0')
  expect((await enter(tablet, blocked, '2580')).status()).toBe(200)
  expect(lockCount(blocked)).toBe('0')

  await call(boss, 'DELETE', '/api/restaurante/tabletas/pin', { user_id: blocked })
  await boss.close()
  await tablet.close()
})

test('en pantalla: el usuario bloqueado ve el mensaje del encargado', async ({ browser }) => {
  const boss = await adminContext(browser)
  const blocked = ensureUser(A, 'waiter', 'Mesonero Tres')
  await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: blocked, pin: '1357' })
  sql(`INSERT INTO restaurante_tablet_attempts (tablet_id,user_id,failed_count,locked_until,lock_count) VALUES (${tabletId},${blocked},0,NULL,2) ON DUPLICATE KEY UPDATE failed_count=0, locked_until=NULL, lock_count=2`)
  const tablet = await tabletContext(browser)
  const page = await tablet.newPage()
  await page.goto('/login')
  await page.getByRole('button', { name: /Mesonero Tres/ }).click()
  for (let i = 1; i <= 5; i++) for (const d of '0000') await page.getByRole('button', { name: d, exact: true }).click()
  await expect(page.locator('section [role=alert]')).toContainText('Este usuario quedó bloqueado. Pídele al encargado que te dé un PIN nuevo.')
  await call(boss, 'DELETE', '/api/restaurante/tabletas/pin', { user_id: blocked })
  await boss.close()
  await tablet.close()
})

test('"Registrar este equipo" cierra la sesión del administrador y deja la tableta en la pantalla de nombres', async ({ browser }) => {
  const boss = await adminContext(browser)
  const page = await boss.newPage()
  await page.goto('/configuracion?tab=equipo') // Tabletas del local: Equipo y accesos
  await page.getByLabel('Nombre de la tableta').fill('Tableta barra')
  await page.getByRole('button', { name: 'Registrar este equipo' }).click()
  await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
  await expect(page.getByRole('button', { name: /Mesonero Tab/ })).toBeVisible()
  const names = (await boss.cookies()).map(c => c.name)
  expect(names).not.toContain('activopos_session') // la sesión del administrador ya no está
  expect(names).toContain(TABLET_COOKIE)
  const denied = await boss.request.fetch(`${BASE}/api/restaurante/tabletas`, { method: 'GET', maxRedirects: 0 })
  expect(denied.status()).not.toBe(200) // sin sesión no se listan tabletas
  sql(`UPDATE restaurante_tablets SET revoked_at=NOW(3) WHERE business_id=${A} AND name='Tableta barra'`)
  await boss.close()
})

test('el cierre por inactividad no corre en cocina ni en /kds (Despacho); en las demás pantallas sí', async ({ browser }) => {
  // la cocina con PIN queda abierta pasado el tiempo de inactividad (la tableta tiene 1 minuto)
  const kitchenCtx = await tabletContext(browser)
  expect((await enter(kitchenCtx, cook, PIN_COOK)).status()).toBe(200)
  const kitchen = await kitchenCtx.newPage()
  await kitchen.clock.install()
  await kitchen.goto('/kds')
  await expect(kitchen).toHaveURL(/\/kds/)
  await kitchen.clock.fastForward('10:00')
  await kitchen.waitForTimeout(1500)
  await expect(kitchen).toHaveURL(/\/kds/)
  await expect(kitchen.getByRole('button', { name: 'Cambiar de usuario' })).toBeVisible() // el botón sigue a la vista
  expect((await call(kitchenCtx, 'GET', '/api/auth/tableta/estado')).status()).toBe(200) // la sesión sigue activa en el servidor
  await kitchenCtx.close()

  // la caja mirando comandas en /kds (Despacho) tampoco se cierra; en /pos sí
  const cashCtx = await tabletContext(browser)
  expect((await enter(cashCtx, cashier, PIN_CASHIER)).status()).toBe(200)
  const dispatch = await cashCtx.newPage()
  await dispatch.clock.install()
  await dispatch.goto('/kds')
  await dispatch.clock.fastForward('10:00')
  await dispatch.waitForTimeout(1500)
  await expect(dispatch).toHaveURL(/\/kds/)
  await expect(dispatch.getByRole('button', { name: 'Cambiar de usuario' })).toBeVisible()

  const till = await cashCtx.newPage()
  await till.clock.install()
  await till.goto('/pos')
  await till.clock.fastForward('10:00')
  await expect(till.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible({ timeout: 15_000 })
  await cashCtx.close()
})

test('Usuarios: el bloqueado en tableta se ve con su etiqueta y "Reiniciar PIN" lo desbloquea', async ({ browser }) => {
  const boss = await adminContext(browser)
  const blocked = ensureUser(A, 'waiter', 'Mesonero Tres')
  await call(boss, 'PUT', '/api/restaurante/tabletas/pin', { user_id: blocked, pin: '1357' })
  sql(`INSERT INTO restaurante_tablet_attempts (tablet_id,user_id,failed_count,locked_until,lock_count) VALUES (${tabletId},${blocked},5,NULL,3) ON DUPLICATE KEY UPDATE failed_count=5, locked_until=NULL, lock_count=3`)
  const page = await boss.newPage()
  await page.goto('/usuarios') // redirige a Configuración › Equipo y accesos
  await expect(page.getByText('Bloqueado en tableta')).toHaveCount(1)
  const reset = page.getByRole('button', { name: /Reiniciar el PIN de Mesonero Tres/ })
  await expect(reset).toBeVisible()
  expect((await reset.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await reset.click()
  await page.getByLabel('PIN de 4 números').fill('2580')
  await page.getByRole('button', { name: 'Guardar PIN' }).click()
  await expect(page.getByText('Bloqueado en tableta')).toHaveCount(0)
  expect(sql(`SELECT COUNT(*) FROM restaurante_tablet_attempts WHERE user_id=${blocked}`)).toBe('0')
  await call(boss, 'DELETE', '/api/restaurante/tabletas/pin', { user_id: blocked })
  await boss.close()
})

test('guía "Para empezar a usar el salón": a 768 px cada paso se lee en horizontal, no letra por letra', async ({ browser }) => {
  const boss = await adminContext(browser)
  for (const w of [768, 1024, 1280]) {
    const page = await boss.newPage()
    await page.setViewportSize({ width: w, height: 1024 })
    await page.goto('/configuracion?tab=restaurante')
    const guide = page.locator('section[aria-labelledby=rs-guia]')
    await expect(guide).toBeVisible()
    const steps = guide.locator('ol > li')
    for (let i = 0; i < (await steps.count()); i++) {
      const text = steps.nth(i).locator('> span').nth(1)
      const box = await text.boundingBox()
      expect(box?.width ?? 0, `paso ${i + 1} a ${w}px`).toBeGreaterThanOrEqual(200)
      expect((await text.evaluate(el => el.scrollHeight)), `paso ${i + 1} a ${w}px`).toBeLessThanOrEqual(90) // ≤ 3 líneas
    }
    await noOverflow(page)
    if (w === 768) await guide.screenshot({ path: path.join(SHOTS, 'guia-768.png') })
    await page.close()
  }
  await boss.close()
})

test('revocar la tableta: su cookie deja de servir (404) y las sesiones abiertas se cierran', async ({ browser }) => {
  const tablet = await tabletContext(browser)
  expect((await enter(tablet, waiter, PIN_WAITER)).status()).toBe(200)
  expect((await call(tablet, 'GET', '/api/auth/tableta/estado')).status()).toBe(200)

  const boss = await adminContext(browser)
  expect((await call(boss, 'PATCH', `/api/restaurante/tabletas/${tabletId}`, { idle_minutes: 7 })).status()).toBe(200)
  expect((await call(boss, 'PATCH', `/api/restaurante/tabletas/${tabletId}`, { idle_minutes: 0 })).status()).toBe(400)
  expect((await call(boss, 'DELETE', `/api/restaurante/tabletas/${tabletId}`)).status()).toBe(200)
  expect((await call(boss, 'DELETE', `/api/restaurante/tabletas/${tabletId}`)).status()).toBe(404)
  await boss.close()

  expect((await call(tablet, 'GET', '/api/auth/tableta/usuarios')).status()).toBe(404)
  expect((await enter(tablet, cook, PIN_COOK)).status()).toBe(404)
  const open = await tablet.newPage() // la sesión por PIN que seguía abierta ya no entra al salón (se revisa en el servidor)
  await open.goto('/restaurante/mesas')
  await expect(open).toHaveURL(/\/login/)
  const estado = await call(tablet, 'GET', '/api/auth/tableta/estado')
  expect(estado.status()).toBe(401)
  expect((await json<{ ok: boolean }>(estado)).ok).toBe(false) // la sesión ya se cerró en el salto al salón
  await tablet.close()

  // otro negocio no puede tocar una tableta ajena
  const rival = await browser.newContext()
  await login(rival, B, 'admin', 1)
  expect((await call(rival, 'DELETE', `/api/restaurante/tabletas/${tabletId}`)).status()).toBe(404)
  await rival.close()
})

test('capturas: nombres, teclado, salón con "Cambiar de usuario", panel de tabletas y PIN en Usuarios (375, 768, 1024, 1280)', async ({ browser }) => {
  test.setTimeout(120_000) // 4 viewports × 5 pantallas
  const { boss } = await registerTablet(browser, 5) // la anterior se revocó
  await login(boss, A, 'admin', admin)

  for (const v of VIEWPORTS) {
    const size = { width: v.w, height: v.h }
    const tablet = await tabletContext(browser, size)
    const page = await tablet.newPage()
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: '¿Quién eres?' })).toBeVisible()
    await noOverflow(page)
    await page.screenshot({ path: path.join(SHOTS, `nombres-${v.w}.png`) })
    await page.getByRole('button', { name: /Mesonero Tab/ }).click()
    await page.getByRole('button', { name: '4', exact: true }).click()
    await page.getByRole('button', { name: '8', exact: true }).click()
    await noOverflow(page)
    await page.screenshot({ path: path.join(SHOTS, `teclado-${v.w}.png`) })
    await page.getByRole('button', { name: 'Atrás' }).click()
    await page.getByRole('button', { name: /Mesonero Tab/ }).click()
    for (const d of PIN_WAITER) await page.getByRole('button', { name: d, exact: true }).click()
    await expect(page).toHaveURL(/\/restaurante\/mesas/)
    await expect(page.getByRole('button', { name: 'Cambiar de usuario' })).toBeVisible()
    await noOverflow(page)
    await page.screenshot({ path: path.join(SHOTS, `salon-${v.w}.png`) })
    await tablet.close()

    const bossPage = await boss.newPage()
    await bossPage.setViewportSize(size)
    // Las Tabletas del local viven en Configuración › Equipo y accesos (junto a los usuarios y sus PIN).
    await bossPage.goto('/configuracion?tab=equipo')
    await expect(bossPage.getByText('Tableta salón').first()).toBeVisible()
    await bossPage.getByRole('heading', { name: 'Tabletas del local' }).evaluate(el => el.scrollIntoView({ block: 'start' }))
    await noOverflow(bossPage)
    await bossPage.screenshot({ path: path.join(SHOTS, `config-tabletas-${v.w}.png`) })
    await bossPage.goto('/usuarios')
    await bossPage.getByRole('button', { name: /el PIN de Mesonero Tab/ }).click()
    await expect(bossPage.getByLabel('PIN de 4 números')).toBeVisible()
    await bossPage.waitForTimeout(700) // que termine de aparecer el cuadro antes de la captura
    await bossPage.screenshot({ path: path.join(SHOTS, `usuarios-pin-${v.w}.png`) })
    await bossPage.close()
  }
  await boss.close()
  fs.rmSync(STATE_FILE, { force: true })
})
