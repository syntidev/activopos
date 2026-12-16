import { test, expect, type Page } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { SLUG_CARTA, SLUG_PREMIUM, asegurarNegocio, sembrarMarcas, sesionAdmin, type NegocioUx } from './helpers/config-ux'

/**
 * Capturas de TODAS las pestañas de Configuración a 1440 y 390, para la aprobación visual de Carlos.
 * Solo corre con CAPTURAS=antes|despues → .doc/configuracion-ux/<CAPTURAS>/. Negocios ZZ propios (nunca 33, 55 ni 87).
 *   CAPTURAS=despues TEST_DB=activopos_cloud_tmp E2E_BASE_URL=http://localhost:3001 npx playwright test configuracion-ux-capturas
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const CARPETA = process.env.CAPTURAS

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 600_000 })
test.skip(!CARPETA, 'solo con CAPTURAS=antes|despues')

const ANCHOS = [1440, 390] as const

async function capturar(page: Page, n: NegocioUx, prefijo: string): Promise<void> {
  const dir = path.join(__dirname, '..', '.doc', 'configuracion-ux', CARPETA as string)
  fs.mkdirSync(dir, { recursive: true })
  await sesionAdmin(page, n, BASE)
  for (const ancho of ANCHOS) {
    await page.setViewportSize({ width: ancho, height: ancho === 390 ? 844 : 900 })
    await page.goto('/configuracion')
    const tabs = page.locator('[data-tab]')
    await expect(tabs.first()).toBeAttached({ timeout: 60_000 })
    const claves = await tabs.evaluateAll(els => els.map(e => e.getAttribute('data-tab') ?? ''))
    for (const clave of claves) {
      if (ancho === 390) {
        const volver = page.getByTestId('config-volver')
        if (await volver.isVisible()) await volver.click()
      }
      await page.locator(`[data-tab="${clave}"]`).first().click()
      await page.waitForLoadState('networkidle')
      await expect(page.getByText('Cargando…')).toHaveCount(0, { timeout: 20_000 })
      await page.waitForTimeout(500)
      await page.screenshot({ path: path.join(dir, `${prefijo}-${clave}-${ancho}.png`), fullPage: true })
    }
  }
}

test('capturas premium', async ({ page }) => {
  const n = asegurarNegocio(SLUG_PREMIUM, 'premium')
  sembrarMarcas(n.bid)
  await capturar(page, n, 'premium')
})

test('capturas carta', async ({ page }) => {
  const n = asegurarNegocio(SLUG_CARTA, 'carta')
  await capturar(page, n, 'carta')
})
