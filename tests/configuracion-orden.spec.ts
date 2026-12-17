import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { asegurarNegocio, assertNegocio, nombresDeControles, sesionAdmin, BASE, SLUG_CARTA, SLUG_PREMIUM, type NegocioOrden } from './helpers/config-orden'

/**
 * Configuración ordenada por uso (feat/configuracion-orden-visual). Negocios ZZ propios (helpers/config-orden.ts), nunca
 * 33, 55 ni 87. Verifica: ningún ajuste perdido contra la línea base del menú anterior
 * (fixtures/configuracion-ajustes-antes.json), ids viejos de ?tab=, recarga y atrás, alta de cada rol desde la única
 * sección de equipo, mesero por PIN en una tableta registrada, Métodos divisa solo en $, modal sin autocompletar,
 * buscador de ajustes, barra de guardado única, menú sticky y capturas en 1280/768/375 claro y oscuro.
 */
test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.describe.configure({ mode: 'serial' })
test.setTimeout(480_000)

const SHOTS = path.join(__dirname, '__capturas__', 'configuracion-orden', 'despues')
const ANTES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'configuracion-ajustes-antes.json'), 'utf8')) as Record<'carta' | 'premium', Record<string, string[]>>

/**
 * Controles que cambiaron de NOMBRE (no de función) a propósito. Todo lo demás debe existir con el mismo nombre.
 * El "Teléfono" del negocio ahora dice que es también su WhatsApp (un solo teléfono para todo).
 */
const RENOMBRADOS: Readonly<Record<string, string>> = {
  'Teléfono': 'Teléfono / WhatsApp del negocio',
}

/**
 * Controles que se QUITARON a propósito, con su razón (pedido de Carlos): en «Métodos divisa» los métodos en Bs no cuentan
 * como divisa (esMetodoDivisa los ignora), así que listarlos mentía. Del baseline carta solo salen esos dos.
 */
const QUITADOS: ReadonlySet<string> = new Set(['Pago Móvil', 'Efectivo Bs'])

/** El nombre de un interruptor cambia con su estado (Activar/Desactivar) y el del plan con el plan: se compara lo estable. */
const estable = (n: string): string => n.replace(/^(Activar|Desactivar) /, '').split(':')[0].trim()

let carta: NegocioOrden
let premium: NegocioOrden

async function nuevaPagina(browser: Browser, n: NegocioOrden, width = 1280, height = 900): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width, height } })
  await sesionAdmin(ctx, n)
  return { ctx, page: await ctx.newPage() }
}

async function esperarSeccion(page: Page): Promise<void> {
  // Sin networkidle: Impresión intenta conectar con QZ Tray y Salón y cocina refresca su guía cada 10 s.
  await page.locator('[data-seccion]').waitFor({ state: 'attached' })
  await page.waitForTimeout(600)
  await page.waitForFunction(() => !/Cargando/.test(document.querySelector('[data-seccion]')?.textContent ?? ''), null, { timeout: 30_000 }).catch(() => undefined)
  await page.waitForTimeout(400)
}

test.beforeAll(() => {
  carta = asegurarNegocio(SLUG_CARTA, 'carta')
  premium = asegurarNegocio(SLUG_PREMIUM, 'premium')
  for (const n of [carta, premium]) assertNegocio(n.bid)
  sql(`DELETE FROM users WHERE business_id=${carta.bid} AND email LIKE 'zz-orden-%'`)
  sql(`DELETE FROM restaurante_tablets WHERE business_id=${carta.bid}`)
  fs.mkdirSync(SHOTS, { recursive: true })
})

test.afterAll(() => {
  sql(`DELETE FROM restaurante_user_pins WHERE business_id=${carta.bid}`)
  sql(`DELETE FROM restaurante_tablets WHERE business_id=${carta.bid}`)
  sql(`DELETE FROM users WHERE business_id=${carta.bid} AND email LIKE 'zz-orden-%'`)
})

test('ningún ajuste se pierde: cada control del menú anterior sigue en alguna sección, y hay igual o más', async ({ browser }) => {
  // La línea base se tomó con el plan negocio_activo (Módulos cambia sus interruptores según el plan): mismo plan aquí.
  sql(`UPDATE businesses SET catalog_plan='negocio_activo' WHERE id=${carta.bid}`)
  for (const [tpl, n] of [['carta', carta], ['premium', premium]] as const) {
    const { ctx, page } = await nuevaPagina(browser, n)
    await page.goto('/configuracion?tab=negocio')
    const ids = await page.locator('aside [data-tab]').evaluateAll(els => els.map(e => e.getAttribute('data-tab') as string))
    const despues: string[] = []
    for (const id of ids) {
      await page.goto(`/configuracion?tab=${id}`)
      await esperarSeccion(page)
      despues.push(...await nombresDeControles(page, '[data-seccion]'))
    }
    const antes = Object.values(ANTES[tpl]).flat()
    const hay = new Set(despues.map(estable))
    const faltan = antes.filter(nombre => !QUITADOS.has(nombre) && !hay.has(estable(RENOMBRADOS[nombre] ?? nombre)))
    expect(faltan, `${tpl}: ajustes que ya no aparecen`).toEqual([])
    expect(despues.length, `${tpl}: cantidad de controles`).toBeGreaterThanOrEqual(antes.length - QUITADOS.size)
    await ctx.close()
  }
  sql(`UPDATE businesses SET catalog_plan='operacion' WHERE id=${carta.bid}`)
})

test('menú por uso: 7 grupos en orden, con su color, y cada sección con su ayuda', async ({ browser }) => {
  const { ctx, page } = await nuevaPagina(browser, carta)
  await page.goto('/configuracion?tab=negocio')
  const grupos = await page.locator('aside nav [data-grupo]').evaluateAll(els => els.map(e => e.getAttribute('data-grupo')))
  expect(grupos).toEqual(['negocio', 'vender', 'tickets', 'catalogo', 'salon', 'equipo', 'plan'])
  // Cada grupo pinta su punto con un color propio (no el mismo para todos los vecinos).
  const colores = await page.locator('aside nav [data-grupo] > span > span').evaluateAll(els => els.map(e => getComputedStyle(e).backgroundColor))
  for (let i = 1; i < colores.length; i++) expect(colores[i], `grupo ${i} vs ${i - 1}`).not.toBe(colores[i - 1])
  // Usuarios: UNA sola entrada (Equipo y accesos) y ningún "Usuarios" suelto.
  await expect(page.locator('aside [data-tab="equipo"]')).toHaveCount(1)
  await expect(page.locator('aside [data-tab="usuarios"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Abrir ayuda' }).click()
  await expect(page.getByRole('dialog')).toContainText('Datos del negocio')
  await ctx.close()
})

test('?tab= viejos llegan a la sección nueva; recargar y atrás conservan la sección; /usuarios redirige', async ({ browser }) => {
  const { ctx, page } = await nuevaPagina(browser, carta)
  const casos: Array<[string, string, string]> = [
    ['general', 'punto-venta', 'Punto de venta'], ['empresa', 'negocio', 'Datos del negocio'], ['cobroprecios', 'precios', 'Precios y divisa'],
    ['usuarios', 'equipo', 'Equipo y accesos'], ['tabletas', 'equipo', 'Equipo y accesos'], ['impresion', 'impresion', 'Tickets e impresión'],
    ['restaurante', 'restaurante', 'Salón y cocina'], ['carta', 'carta', 'Carta'],
  ]
  for (const [viejo, nuevo, titulo] of casos) {
    await page.goto(`/configuracion?tab=${viejo}`)
    await expect(page).toHaveURL(new RegExp(`tab=${nuevo}$`))
    await expect(page.getByTestId('config-seccion-titulo')).toHaveText(titulo)
  }
  await page.goto('/usuarios')
  await expect(page).toHaveURL(/\/configuracion\?tab=equipo$/)

  await page.goto('/configuracion?tab=permisos')
  await esperarSeccion(page)
  await page.locator('aside [data-tab="tasa"]').click()
  await expect(page).toHaveURL(/tab=tasa$/)
  await page.reload()
  await expect(page.getByTestId('config-seccion-titulo')).toHaveText('Tasa del dólar')
  await esperarSeccion(page) // que la página termine de hidratarse antes de "atrás"
  await page.goBack()
  await expect(page).toHaveURL(/tab=permisos$/)
  await expect(page.getByTestId('config-seccion-titulo')).toHaveText('Permisos de caja')
  await ctx.close()
})

test('Equipo y accesos: alta de un usuario de CADA rol desde la única sección; el modal no trae credenciales', async ({ browser }) => {
  const { ctx, page } = await nuevaPagina(browser, carta)
  await page.goto('/configuracion?tab=equipo')
  await esperarSeccion(page)
  const roles: Array<[string, string]> = [['cashier', 'Cajero'], ['admin', 'Administrador'], ['mesero', 'Mesero (tableta)'], ['waiter', 'Mesonero'], ['kitchen', 'Cocinero'], ['operador_reservas', 'Operador de reservas']]
  for (const [rol, etiqueta] of roles) {
    await page.getByTestId('equipo-agregar').click()
    const correo = page.getByTestId('equipo-correo')
    const clave = page.getByTestId('equipo-clave')
    await expect(correo).toHaveAttribute('autocomplete', 'off')
    await expect(clave).toHaveAttribute('autocomplete', 'new-password')
    await expect(correo).toHaveValue('')
    await expect(clave).toHaveValue('')
    await expect(page.getByTestId('equipo-rol').locator('option')).toHaveCount(roles.length)
    await page.getByLabel('Nombre completo').fill(`ZZ Orden ${etiqueta}`)
    await correo.fill(`zz-orden-${rol}@zz.test`)
    await clave.fill('zzclave123')
    await page.getByTestId('equipo-rol').selectOption(rol)
    await expect(page.getByTestId('rol-resumen')).toHaveAttribute('data-rol', rol)
    await page.getByRole('button', { name: 'Crear usuario' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(sql(`SELECT role FROM users WHERE business_id=${carta.bid} AND email='zz-orden-${rol}@zz.test'`)).toBe(rol)
  }
  // Filtro por rol: solo meseros.
  await page.getByRole('tab', { name: /^Mesero \(tableta\)/ }).click()
  await expect(page.getByTestId('equipo-lista').locator('li')).toHaveCount(1)
  await page.screenshot({ path: path.join(SHOTS, 'equipo-roles-1280.png') })
  await ctx.close()
})

test('mesero entra por PIN en una tableta registrada y cae en /mesero sin ver nada más', async ({ browser }) => {
  const meseroId = Number(sql(`SELECT id FROM users WHERE business_id=${carta.bid} AND email='zz-orden-mesero@zz.test'`))
  expect(meseroId).toBeGreaterThan(0)
  // PIN desde la sección única (botón PIN del mesero).
  const { ctx: boss, page } = await nuevaPagina(browser, carta)
  await page.goto('/configuracion?tab=equipo')
  await esperarSeccion(page)
  await page.getByRole('button', { name: 'Asignar el PIN de ZZ Orden Mesero (tableta)' }).click()
  await page.getByLabel('PIN de 4 números').fill('4827')
  await page.getByRole('button', { name: 'Guardar PIN' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('li[data-rol="mesero"]')).toContainText('Con PIN')
  // Registrar la tableta (como en restaurante-tableta-pin.spec.ts) y quedarse con su cookie.
  const reg = await boss.request.post(`${BASE}/api/restaurante/tabletas`, { data: { name: 'ZZ Tableta orden', idle_minutes: 5 } })
  expect(reg.status()).toBe(201)
  const tabletCookies = (await boss.storageState()).cookies.filter(c => c.name === 'activopos_tablet')
  await boss.close()

  const tab = await browser.newContext({ storageState: { cookies: tabletCookies, origins: [] }, viewport: { width: 1024, height: 768 } })
  const lista = await tab.request.get(`${BASE}/api/auth/tableta/usuarios`)
  expect(lista.status()).toBe(200)
  const users = (await lista.json() as { users: Array<{ id: number; role: string }> }).users
  expect(users.find(u => u.id === meseroId)?.role).toBe('mesero')
  const entrar = await tab.request.post(`${BASE}/api/auth/tableta/entrar`, { data: { user_id: meseroId, pin: '4827' } })
  expect(entrar.status()).toBe(200)
  expect((await entrar.json() as { home: string }).home).toBe('/mesero')
  const p = await tab.newPage()
  await p.goto('/mesero')
  await expect(p).toHaveURL(/\/mesero$/)
  for (const url of ['/configuracion', '/pos', '/reportes', '/caja']) {
    await p.goto(url)
    await expect(p, `mesero no entra a ${url}`).toHaveURL(/\/mesero$/)
  }
  await p.screenshot({ path: path.join(SHOTS, 'mesero-por-pin-1024.png') })
  await tab.close()
})

test('Métodos divisa lista SOLO métodos en $ (nunca Pago Móvil ni Efectivo Bs)', async ({ browser }) => {
  const { ctx, page } = await nuevaPagina(browser, premium)
  await page.goto('/configuracion?tab=precios')
  await esperarSeccion(page)
  const metodos = page.getByTestId('cp-metodos-divisa')
  await expect(metodos).toContainText('Efectivo USD')
  await expect(metodos).toContainText('Zelle')
  await expect(metodos).not.toContainText('Pago Móvil')
  await expect(metodos).not.toContainText('Efectivo Bs')
  await ctx.close()
})

test('buscador de ajustes: tasa, PIN, logo y mesero saltan a su sección y resaltan el ajuste', async ({ browser }) => {
  const { ctx, page } = await nuevaPagina(browser, carta)
  await page.goto('/configuracion?tab=negocio')
  const casos: Array<[string, string, string]> = [['tasa', 'tasa', 'tasa'], ['PIN', 'equipo', 'pin'], ['logo', 'negocio', 'logo'], ['mesero', 'punto-venta', 'modo-mesero']]
  for (const [q, seccion, ancla] of casos) {
    await page.getByTestId('config-buscar').fill(q)
    const res = page.getByTestId('config-resultados').getByRole('button')
    await expect(res.first()).toBeVisible()
    await res.filter({ has: page.locator(`text=/${ancla === 'pin' ? 'PIN de seguridad' : ancla === 'modo-mesero' ? 'Modo mesero' : ancla === 'logo' ? 'Logo' : 'Tasa'}/`) }).first().click()
    await expect(page).toHaveURL(new RegExp(`tab=${seccion}$`))
    await expect(page.locator(`[data-ajuste="${ancla}"][data-resaltado]`)).toHaveCount(1, { timeout: 8_000 })
  }
  await page.getByTestId('config-buscar').fill('mesero')
  await expect(page.getByTestId('config-resultados')).toContainText('Equipo y accesos')
  await ctx.close()
})

test('una sola barra de guardado por sección, y aviso al salir sin guardar', async ({ browser }) => {
  sql(`UPDATE businesses SET city=NULL, max_discount_pct=0 WHERE id=${premium.bid}`)
  const { ctx, page } = await nuevaPagina(browser, premium)
  await page.goto('/configuracion?tab=negocio')
  await esperarSeccion(page)
  await expect(page.getByTestId('config-barra-guardar')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Guardar/ })).toHaveCount(0)
  await page.getByLabel('Ciudad').fill('ZZ Ciudad')
  await expect(page.getByTestId('config-barra-guardar')).toHaveCount(1)
  // Cambiar de sección con cambios pendientes pide confirmación.
  await page.locator('aside [data-tab="tasa"]').click()
  await expect(page.getByText('Tienes cambios sin guardar en esta sección')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('config-barra-guardar').getByRole('button', { name: 'Guardar cambios' }).click()
  await expect(page.getByTestId('config-barra-guardar')).toHaveCount(0)
  expect(sql(`SELECT city FROM businesses WHERE id=${premium.bid}`)).toBe('ZZ Ciudad')
  // Permisos: dos piezas (precios sin PIN al instante, descuento con la barra), nunca un "Guardar" suelto.
  await page.goto('/configuracion?tab=permisos')
  await esperarSeccion(page)
  await expect(page.getByRole('button', { name: 'Guardar descuento máximo' })).toHaveCount(0)
  await page.getByTestId('max-discount-pct').fill('7')
  await page.getByTestId('config-barra-guardar').getByRole('button', { name: 'Guardar cambios' }).click()
  await expect.poll(() => sql(`SELECT max_discount_pct FROM businesses WHERE id=${premium.bid}`)).toMatch(/^7(\.0+)?$/)
  await ctx.close()
})

test('menú lateral sticky: al bajar en una sección larga el menú sigue a la vista', async ({ browser }) => {
  const { ctx, page } = await nuevaPagina(browser, premium)
  await page.goto('/configuracion?tab=precios')
  await esperarSeccion(page)
  await page.locator('#main-content').evaluate(el => el.scrollTo({ top: 1200 }))
  await page.waitForTimeout(300)
  const caja = await page.locator('aside[aria-label="Secciones de Configuración"]').boundingBox()
  expect(caja?.y ?? -1).toBeGreaterThanOrEqual(0)
  expect(caja?.y ?? 9999).toBeLessThan(120)
  await ctx.close()
})

test('capturas después: cada sección 1280; menú y sección en 768 y 375; claro y oscuro', async ({ browser }) => {
  for (const [tpl, n] of [['carta', carta], ['premium', premium]] as const) {
    const { ctx, page } = await nuevaPagina(browser, n)
    await page.goto('/configuracion?tab=negocio')
    const ids = await page.locator('aside [data-tab]').evaluateAll(els => els.map(e => e.getAttribute('data-tab') as string))
    for (const id of ids) {
      await page.goto(`/configuracion?tab=${id}`)
      await esperarSeccion(page)
      await page.screenshot({ path: path.join(SHOTS, `${tpl}-${id}-1280.png`) })
    }
    for (const [w, h] of [[768, 1024], [375, 812]] as const) {
      await page.setViewportSize({ width: w, height: h })
      await page.goto('/configuracion')
      await esperarSeccion(page)
      await page.screenshot({ path: path.join(SHOTS, `${tpl}-menu-${w}.png`) })
      for (const id of ['punto-venta', 'equipo']) {
        await page.goto(`/configuracion?tab=${id}`)
        await esperarSeccion(page)
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(over, `${tpl} ${id} ${w}: sin scroll horizontal`).toBeLessThanOrEqual(1)
        await page.screenshot({ path: path.join(SHOTS, `${tpl}-${id}-${w}.png`) })
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => localStorage.setItem('activopos-theme', 'dark'))
    for (const id of ['negocio', 'precios', 'equipo']) {
      await page.goto(`/configuracion?tab=${id}`)
      await esperarSeccion(page)
      await page.screenshot({ path: path.join(SHOTS, `${tpl}-${id}-1280-oscuro.png`) })
    }
    await page.evaluate(() => localStorage.setItem('activopos-theme', 'light'))
    await ctx.close()
  }
})
