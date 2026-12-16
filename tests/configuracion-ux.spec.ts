import { test, expect, type Page } from '@playwright/test'
import { sql } from './alta-helpers'
import { MARCAS_DEMO, SLUG_CARTA, SLUG_PREMIUM, asegurarNegocio, sembrarMarcas, sesionAdmin, type NegocioUx } from './helpers/config-ux'

/**
 * Recorrido UX de Configuración (2026-12-16): pestañas sin errores de consola, Marcas en grilla con buscador y Modal,
 * un formulario con BarraGuardar que persiste y un interruptor que guarda al instante. Negocios ZZ propios por slug
 * (zz-config-ux, zz-config-ux-carta); nunca 33, 55 ni 87.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 240_000 })

let premium: NegocioUx
let carta: NegocioUx

const marcas = (): string => sql(`SELECT GROUP_CONCAT(CONCAT(name,':',visible) ORDER BY \`order\` SEPARATOR '|') FROM brands WHERE business_id=${premium.bid}`)

test.beforeAll(() => {
  premium = asegurarNegocio(SLUG_PREMIUM, 'premium')
  carta = asegurarNegocio(SLUG_CARTA, 'carta')
  sembrarMarcas(premium.bid)
})

async function abrir(page: Page, n: NegocioUx, tab: string): Promise<void> {
  await sesionAdmin(page, n, BASE)
  await page.goto('/configuracion')
  await page.locator(`[data-tab="${tab}"]`).first().click()
}

for (const [nombre, getN] of [['premium', () => premium], ['carta', () => carta]] as const) {
  test(`cada pestaña carga sin errores de consola (${nombre})`, async ({ page }) => {
    const errores: string[] = []
    page.on('console', msg => { if (msg.type() === 'error') errores.push(msg.text()) })
    page.on('pageerror', e => errores.push(e.message))
    await sesionAdmin(page, getN(), BASE)
    await page.goto('/configuracion')
    const claves = await page.locator('[data-tab]').evaluateAll(els => els.map(e => e.getAttribute('data-tab') ?? ''))
    expect(claves.length).toBeGreaterThan(5)
    for (const clave of claves) {
      await page.locator(`[data-tab="${clave}"]`).first().click()
      await page.waitForLoadState('networkidle')
      // Las notificaciones push dependen del navegador: su aviso no es un error de la pestaña.
      const propios = errores.filter(e => !/push|service worker|favicon/i.test(e))
      expect(propios, `pestaña ${clave}`).toEqual([])
    }
  })
}

test('Marcas: grilla de 4 columnas a 1440 y 2 a 390', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrir(page, premium, 'marcas')
  const grilla = page.getByTestId('marcas-grilla')
  await expect(grilla.getByTestId('marca-card')).toHaveCount(MARCAS_DEMO.length)
  const columnas = (): Promise<number> => grilla.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  expect(await columnas()).toBe(4)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await columnas()).toBe(2)
  const desborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(desborde).toBeLessThanOrEqual(0)
  // Card compacta: ~120-160 px de alto.
  const alto = await grilla.getByTestId('marca-card').first().evaluate(el => el.getBoundingClientRect().height)
  expect(alto).toBeLessThanOrEqual(160)
})

test('Marcas: buscar, agregar, editar en modal, reordenar, ocultar y eliminar (verificado en la DB)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await abrir(page, premium, 'marcas')
  const cards = page.getByTestId('marca-card')
  await expect(cards).toHaveCount(MARCAS_DEMO.length)

  // Buscar: parcial, sin mayúsculas ni acentos.
  await page.getByRole('searchbox', { name: 'Buscar marca' }).fill('SPEC')
  await expect(cards).toHaveCount(1)
  await expect(cards.first()).toHaveAttribute('data-marca', 'Specialized')
  await page.getByRole('searchbox', { name: 'Buscar marca' }).fill('')
  await expect(cards).toHaveCount(MARCAS_DEMO.length)

  // Agregar (término vacío → usa el nombre).
  await page.getByTestId('marca-agregar').click()
  await page.getByTestId('marca-nombre').fill('ZZ Cannondale')
  await page.getByTestId('marca-guardar').click()
  await expect(cards).toHaveCount(MARCAS_DEMO.length + 1)
  expect(sql(`SELECT CONCAT(search_term,'|',\`order\`) FROM brands WHERE business_id=${premium.bid} AND name='ZZ Cannondale'`)).toBe(`ZZ Cannondale|${MARCAS_DEMO.length}`)

  // Editar en modal.
  const nueva = page.locator('[data-marca="ZZ Cannondale"]')
  await nueva.getByRole('button', { name: 'Más acciones de ZZ Cannondale' }).click()
  await page.getByRole('menuitem', { name: 'Editar' }).click()
  await page.getByTestId('marca-termino').fill('cannondale zz')
  await page.getByTestId('marca-guardar').click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect.poll(() => sql(`SELECT search_term FROM brands WHERE business_id=${premium.bid} AND name='ZZ Cannondale'`)).toBe('cannondale zz')

  // Reordenar: la nueva (última) pasa antes de Maxxis.
  await nueva.getByRole('button', { name: 'Mover ZZ Cannondale antes' }).click()
  await expect.poll(marcas).toContain('ZZ Cannondale:1|Maxxis:1')

  // Ocultar con el ojo: instantáneo.
  await nueva.getByRole('button', { name: 'Ocultar ZZ Cannondale' }).click()
  await expect.poll(marcas).toContain('ZZ Cannondale:0')

  // Eliminar con confirmación.
  await nueva.getByRole('button', { name: 'Más acciones de ZZ Cannondale' }).click()
  await page.getByRole('menuitem', { name: 'Eliminar' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar marca' }).click()
  await expect(cards).toHaveCount(MARCAS_DEMO.length)
  expect(sql(`SELECT COUNT(*) FROM brands WHERE business_id=${premium.bid} AND name='ZZ Cannondale'`)).toBe('0')

  // Persistencia tras recargar: el orden sigue siendo el de la DB.
  await page.reload()
  await page.locator('[data-tab="marcas"]').first().click()
  await expect(cards.first()).toHaveAttribute('data-marca', MARCAS_DEMO[0])
})

test('un formulario con BarraGuardar guarda y persiste (SEO y Analítica)', async ({ page }) => {
  await abrir(page, premium, 'seo')
  const panel = page.getByTestId('seo-analitica')
  await expect(panel).toBeVisible({ timeout: 30_000 })
  await page.waitForLoadState('networkidle') // en dev el efecto de carga corre dos veces: se espera a la última
  // Sin cambios no hay barra; con cambios aparece fija abajo.
  await expect(panel.getByRole('button', { name: 'Guardar' })).toHaveCount(0)
  const titulo = `ZZ Config UX ${Date.now() % 100000}`
  await page.getByLabel('Título para Google').fill(titulo)
  await expect(panel.getByText('Cambios sin guardar')).toBeVisible()
  await panel.getByRole('button', { name: 'Guardar' }).click()
  await expect(panel.getByRole('button', { name: 'Guardar' })).toHaveCount(0)
  await expect.poll(() => sql(`SELECT JSON_UNQUOTE(JSON_EXTRACT(settings,'$.seo_title')) FROM businesses WHERE id=${premium.bid}`)).toBe(titulo)
  await page.reload()
  await page.locator('[data-tab="seo"]').first().click()
  await expect(page.getByLabel('Título para Google')).toHaveValue(titulo)
})

test('un interruptor guarda al instante (ojo de Marcas, sin botón Guardar)', async ({ page }) => {
  sembrarMarcas(premium.bid)
  await abrir(page, premium, 'marcas')
  await expect(page.getByRole('button', { name: 'Guardar' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Ocultar Giant' }).click()
  await expect.poll(() => sql(`SELECT visible FROM brands WHERE business_id=${premium.bid} AND name='Giant'`)).toBe('0')
  await page.getByRole('button', { name: 'Mostrar Giant' }).click()
  await expect.poll(() => sql(`SELECT visible FROM brands WHERE business_id=${premium.bid} AND name='Giant'`)).toBe('1')
})

test('Colecciones: grilla, crear y editar en modal, buscar, cartelera al instante y eliminar', async ({ page }) => {
  sql(`DELETE pc FROM product_collections pc JOIN collections c ON c.id=pc.collection_id WHERE c.business_id=${premium.bid}`)
  sql(`DELETE FROM collections WHERE business_id=${premium.bid}`)
  await abrir(page, premium, 'colecciones')
  await page.waitForLoadState('networkidle')
  for (const nombre of ['ZZ Verano 2027', 'ZZ Invierno']) {
    await page.getByRole('button', { name: 'Nueva colección' }).first().click()
    await page.getByRole('dialog').getByLabel('Nombre').fill(nombre)
    await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
  }
  const cards = page.getByTestId('coleccion-card')
  await expect(cards).toHaveCount(2)
  expect(sql(`SELECT slug FROM collections WHERE business_id=${premium.bid} AND name='ZZ Verano 2027'`)).toBe('zz-verano-2027')

  await page.getByRole('searchbox', { name: 'Buscar colección' }).fill('invi')
  await expect(cards).toHaveCount(1)
  await page.getByRole('searchbox', { name: 'Buscar colección' }).fill('')

  await page.getByRole('button', { name: 'Activar "ZZ Invierno" como cartelera del momento' }).click()
  await expect.poll(() => sql(`SELECT is_cartelera_activa FROM collections WHERE business_id=${premium.bid} AND name='ZZ Invierno'`)).toBe('1')

  await page.getByRole('button', { name: 'Más acciones de ZZ Invierno' }).click()
  await page.getByRole('menuitem', { name: 'Editar' }).click()
  await page.getByRole('dialog').getByLabel('Edición / año (opcional)').fill('2027')
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
  await expect.poll(() => sql(`SELECT year FROM collections WHERE business_id=${premium.bid} AND name='ZZ Invierno'`)).toBe('2027')

  await page.getByRole('button', { name: 'Más acciones de ZZ Verano 2027' }).click()
  await page.getByRole('menuitem', { name: 'Eliminar' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar colección' }).click()
  await expect(cards).toHaveCount(1)
  expect(sql(`SELECT active FROM collections WHERE business_id=${premium.bid} AND name='ZZ Verano 2027'`)).toBe('0')
})

test('Envíos: crear en modal, activar al instante, reordenar y eliminar', async ({ page }) => {
  sql(`DELETE FROM business_shipping_methods WHERE business_id=${premium.bid} AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.ship_metodo_id=business_shipping_methods.id)`)
  await abrir(page, premium, 'envios')
  await page.waitForLoadState('networkidle')
  for (const nombre of ['ZZ MRW oficina', 'ZZ Retiro']) {
    await page.getByTestId('envios-add').click()
    await page.getByTestId('envios-label').fill(nombre)
    await page.getByTestId('envios-save').click()
    await expect(page.getByRole('dialog')).toBeHidden()
  }
  const orden = (): string => sql(`SELECT GROUP_CONCAT(code ORDER BY sort_order, id) FROM business_shipping_methods WHERE business_id=${premium.bid}`)
  expect(orden()).toBe('zz_mrw_oficina,zz_retiro')

  await page.getByRole('button', { name: 'Desactivar ZZ Retiro' }).click()
  await expect.poll(() => sql(`SELECT active FROM business_shipping_methods WHERE business_id=${premium.bid} AND code='zz_retiro'`)).toBe('0')

  await page.getByRole('button', { name: 'Mover ZZ Retiro antes' }).click()
  await expect.poll(orden).toBe('zz_retiro,zz_mrw_oficina')

  await page.getByRole('button', { name: 'Más acciones de ZZ Retiro' }).click()
  await page.getByRole('menuitem', { name: 'Eliminar' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar método' }).click()
  await expect.poll(orden).toBe('zz_mrw_oficina')
})
