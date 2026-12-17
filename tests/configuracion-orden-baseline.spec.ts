import fs from 'node:fs'
import path from 'node:path'
import { test } from '@playwright/test'
import { asegurarNegocio, nombresDeControles, sesionAdmin, BASE, SLUG_CARTA, SLUG_PREMIUM } from './helpers/config-orden'

/**
 * Línea base del orden visual de Configuración: SOLO se corre una vez sobre el menú VIEJO (antes del cambio) con
 * BASELINE=1. Guarda los nombres de todos los controles de cada pestaña (tests/fixtures/configuracion-ajustes-antes.json)
 * y las capturas "antes". configuracion-orden.spec.ts compara contra ese archivo: ningún ajuste se pierde.
 */
test.use({ storageState: { cookies: [], origins: [] }, baseURL: BASE })
test.skip(!process.env.BASELINE, 'Solo con BASELINE=1 (línea base del menú anterior)')
test.setTimeout(600_000)

const SHOTS = path.join(__dirname, '__capturas__', 'configuracion-orden', 'antes')
const FIXTURE = path.join(__dirname, 'fixtures', 'configuracion-ajustes-antes.json')

test('línea base: controles y capturas de cada pestaña del menú anterior', async ({ browser }) => {
  fs.mkdirSync(SHOTS, { recursive: true })
  fs.mkdirSync(path.dirname(FIXTURE), { recursive: true })
  const salida: Record<string, Record<string, string[]>> = {}
  for (const [slug, tpl] of [[SLUG_CARTA, 'carta'], [SLUG_PREMIUM, 'premium']] as const) {
    const n = asegurarNegocio(slug, tpl)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await sesionAdmin(ctx, n)
    const page = await ctx.newPage()
    await page.goto('/configuracion', { waitUntil: 'networkidle' })
    const tabs = await page.locator('aside [data-tab]').evaluateAll(els => els.map(e => e.getAttribute('data-tab') as string))
    salida[tpl] = {}
    for (const tab of tabs) {
      await page.locator(`aside [data-tab="${tab}"]`).click()
      await page.waitForLoadState('networkidle')
      await page.waitForTimeout(1500)
      await page.waitForFunction(() => !/Cargando/.test(document.querySelector('main main')?.textContent ?? ''), null, { timeout: 30_000 }).catch(() => undefined)
      await page.waitForTimeout(500)
      salida[tpl][tab] = await nombresDeControles(page, 'main main')
      await page.screenshot({ path: path.join(SHOTS, `${tpl}-${tab}-1280.png`), fullPage: false })
    }
    for (const w of [768, 375] as const) {
      await page.setViewportSize({ width: w, height: w === 375 ? 812 : 1024 })
      await page.goto('/configuracion', { waitUntil: 'networkidle' })
      await page.screenshot({ path: path.join(SHOTS, `${tpl}-menu-${w}.png`) })
    }
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => localStorage.setItem('activopos-theme', 'dark'))
    await page.goto('/configuracion', { waitUntil: 'networkidle' })
    await page.screenshot({ path: path.join(SHOTS, `${tpl}-menu-1280-oscuro.png`) })
    await ctx.close()
  }
  fs.writeFileSync(FIXTURE, JSON.stringify(salida, null, 2) + '\n')
})
