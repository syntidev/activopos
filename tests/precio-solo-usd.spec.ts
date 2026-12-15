import { test, expect } from '@playwright/test'
import { sql } from './alta-helpers'
import { BASE, SLUG, sembrarCarta, limpiarCarta, ajustarSettings, urlCarta, plato, usd, bs, redondeo, tasaBcv } from './carta-helpers'
import { buildWhatsAppMessage } from '../src/lib/whatsapp-message'
import { readCobroEffective, cobroPatchSchema, readCobroPrecios } from '../src/lib/cobro-precios'

/**
 * settings.cobro_precios.catalog_price_display: 'both' (ausente) vs 'usd_total_bs'.
 * Con 'usd_total_bs': cada plato solo en $; carrito/barra con total en $ y Bs; la Carta deja la tasa BCV junto a "Cómo pagas".
 */
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ timeout: 60_000, mode: 'serial' })

const TEQUENOS = 'Tequeños de Queso'

test.beforeAll(() => { sembrarCarta({ slug: SLUG }) })
test.afterAll(() => { limpiarCarta(SLUG) })

test.describe('lib', () => {
  test('ausente = both; usd_total_bs se lee; el parche lo valida', () => {
    expect(readCobroEffective({}).bsSoloTotal).toBe(false)
    expect(readCobroEffective({ cobro_precios: { catalog_price_display: 'both' } }).bsSoloTotal).toBe(false)
    expect(readCobroEffective({ cobro_precios: { catalog_price_display: 'usd_total_bs' } }).bsSoloTotal).toBe(true)
    expect(readCobroPrecios({ settings: { cobro_precios: { catalog_price_display: 'usd_total_bs' } } } as never).catalog_price_display).toBe('usd_total_bs')
    expect(cobroPatchSchema.safeParse({ catalog_price_display: 'usd_total_bs' }).success).toBe(true)
    expect(cobroPatchSchema.safeParse({ catalog_price_display: 'otro' }).success).toBe(false)
  })

  test('WhatsApp: líneas solo en $ y total en $ y Bs con tasa; sin flag, como siempre', () => {
    const base = { kind: 'pedido' as const, audience: 'business' as const, orderNumber: 'ZZ-1', lines: [{ name: 'Tequeños', qty: 2, subtotalUsd: 14 }], totalUsd: 14, rate: 100 }
    const solo = buildWhatsAppMessage({ ...base, bsSoloTotal: true })
    expect(solo).toContain('- Tequeños x2: $14.00\n')
    expect(solo).toContain('*Total: $14.00*')
    expect(solo).toMatch(/Bs[^\n]*1[.,]?400[.,]00 \(tasa BCV 100\.00\)/)
    const ambos = buildWhatsAppMessage(base)
    expect(ambos).toMatch(/- Tequeños x2: \$14\.00 \/ Bs/)
  })
})

test.describe('carta', () => {
  test("'both' (ausente): plato con $ y Bs, sin franja de tasa extra", async ({ page }) => {
    await page.goto(urlCarta())
    const card = page.getByTestId('carta-plato').filter({ hasText: TEQUENOS })
    await expect(card).toContainText(usd(plato(TEQUENOS).precio))
    await expect(card).toContainText('Bs')
  })

  test("'usd_total_bs': plato solo en $, tasa BCV visible, total del carrito en $ y Bs", async ({ page }) => {
    ajustarSettings(SLUG, { cobro_precios: { catalog_price_display: 'usd_total_bs' } })
    const precio = plato(TEQUENOS).precio
    await page.goto(urlCarta())
    const card = page.getByTestId('carta-plato').filter({ hasText: TEQUENOS })
    await expect(card).toContainText(usd(precio))
    await expect(card).not.toContainText('Bs')
    await expect(page.getByTestId('carta-tasa-bcv').first()).toContainText('tasa BCV')

    await card.getByTestId('carta-plato-nombre').click()
    await expect(page.getByTestId('carta-ficha')).toBeVisible()
    await expect(page.getByTestId('carta-ficha')).not.toContainText('Bs.')
    await page.getByTestId('carta-ficha-agregar').click()
    await page.goto(urlCarta())
    await expect(page.getByTestId('carta-barra-total-usd')).toHaveText(usd(precio))
    await expect(page.getByTestId('carta-barra-total-bs')).toHaveText(bs(redondeo(precio * tasaBcv())))
    await page.getByTestId('carta-barra-pedido').click()
    const carrito = page.getByTestId('carta-carrito')
    await expect(carrito.getByTestId('carta-total-bs')).toHaveText(bs(redondeo(precio * tasaBcv())))
    await expect(carrito.getByTestId('carta-linea-total')).toHaveText(usd(precio))
    await expect(carrito.getByText('Bs.')).toHaveCount(1) // solo el total
  })

  test('apagar el flag devuelve el comportamiento de siempre', async ({ page }) => {
    sql(`UPDATE businesses SET settings=JSON_REMOVE(settings,'$.cobro_precios.catalog_price_display') WHERE catalog_slug='${SLUG}'`)
    await page.goto(urlCarta())
    await expect(page.getByTestId('carta-plato').filter({ hasText: TEQUENOS })).toContainText('Bs')
  })
})
