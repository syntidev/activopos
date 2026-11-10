import { test, expect } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusiness } from './helpers/own-business-carta'

/**
 * Configuración de un negocio con plantilla Carta (negocio propio 217): ve la pestaña "Carta" y NO las premium
 * (Tema Visual, Landing, Colecciones, Marcas, Envíos); guarda preset y horario; en 375 px la barra de pestañas es una sola fila.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ timeout: 120_000 })

let bid = 0
const q = (query: string): string => sql(query.replace(/@BID/g, String(bid)))

test.beforeAll(() => { bid = ensureOwnBusiness() })
test.afterAll(() => { ensureOwnBusiness() }) // repone preset y horario del seed

test('negocio carta: ve "Carta" y no las pestañas premium; guarda preset y horario; móvil sin desborde', async ({ page, context }) => {
  const admin = Number(q("SELECT id FROM users WHERE business_id=@BID AND role='admin' ORDER BY id LIMIT 1"))
  const token = await new SignJWT({ userId: admin, businessId: bid, role: 'admin', name: 'ZZB Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await context.addCookies([{ name: 'activopos_session', value: token, url: BASE }])

  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/configuracion')
  const barra = page.locator('[class*="configSidebar"]')
  const pestana = (nombre: string) => barra.getByRole('button', { name: nombre, exact: true })
  await expect(pestana('Carta')).toBeVisible()
  for (const premium of ['Tema Visual', 'Landing', 'Colecciones', 'Marcas', 'Envíos']) await expect(pestana(premium)).toHaveCount(0)

  // Móvil: una sola fila de chips (ninguna debajo de otra) y sin desborde de la página.
  const ys = await barra.getByRole('button').evaluateAll(els => Array.from(new Set(els.map(e => Math.round(e.getBoundingClientRect().top)))))
  expect(ys.length, 'todas las pestañas en una sola fila').toBe(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

  await pestana('Carta').click()
  await expect(page.getByTestId('carta-cfg-preset-mar')).toBeVisible()
  await expect(page.getByTestId('carta-cfg-preset-mar')).toHaveCSS('min-height', '44px')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

  await page.getByTestId('carta-cfg-preset-mar').click()
  await expect.poll(() => q("SELECT JSON_UNQUOTE(JSON_EXTRACT(settings,'$.carta_preset')) FROM businesses WHERE id=@BID")).toBe('mar')

  const lunes = page.getByTestId('carta-cfg-dia-lun')
  const horas = lunes.locator('input[type="time"]')
  const antes = await horas.count()
  await page.getByTestId('carta-cfg-agregar-lun').click()
  await expect(horas).toHaveCount(antes + 2)
  await horas.nth(antes).fill('05:00')
  await horas.nth(antes + 1).fill('06:30')
  await page.getByTestId('carta-cfg-guardar-horario').click()
  await expect.poll(() => q("SELECT JSON_EXTRACT(settings,'$.carta_hours.lun') FROM businesses WHERE id=@BID")).toContain('06:30')
})
