import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { sql } from './alta-helpers'
import { zzbId } from './helpers/own-business-carta'
import { NAV, navPara, NAV_NEGOCIO_BASE, type NavLink } from '../src/lib/catalog/nav'

/**
 * Navegación única del catálogo (lib/catalog/nav.ts), pie nuevo y páginas de ayuda.
 * 1) Sin servidor: ningún archivo de navegación enlaza rutas a mano; una ruta agregada a NAV sale en menú, pie, barra y sitemap.
 * 2) Con servidor + base temporal (TEST_DB=..._tmp): negocio 217 (zzb-pruebas, premium) con "Formas de pago" cargada y "Envíos" vacía.
 */
const ROOT = path.join(__dirname, '..')
const BASE = process.env.E2E_BASE_URL ?? ''
const HOME = '/catalogo-premium/zzb-pruebas'
const BIZ = zzbId() // "ZZ B Pruebas" (zzb-pruebas); era el 217 fijo de la PC de Carlos
const OUT = path.join(ROOT, '.doc', 'capturas', 'nav-legal')

// Lista blanca: estos son los ÚNICOS sitios de navegación; ahí no se escribe una ruta interna literal.
const SUPERFICIES = [
  'src/app/catalogo-premium/[slug]/NavCatalogo.tsx',
  'src/app/catalogo-premium/[slug]/MobileTabBar.tsx',
  'src/app/catalogo-premium/[slug]/CatalogFooter.tsx',
  'src/components/catalog/PlatformCredit.tsx',
  'src/lib/catalog-sitemap.ts',
  'src/app/catalogo/[slug]/v2/Pie.tsx',
]
const RUTA_A_MANO = /(?:href|entry|toUrl)\(\s*(?:'\/[^']*'|"\/[^"]*"|`\/[^`$]*`)/

test.describe('sin servidor', () => {
  for (const f of SUPERFICIES) {
    test(`${f} no enlaza rutas internas a mano`, () => {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
      expect(RUTA_A_MANO.test(src), `${f}: usa lib/catalog/nav.ts en vez de escribir la ruta`).toBe(false)
    })
  }

  test('una ruta agregada a NAV sale en menú, pie, barra y sitemap sin tocar otros archivos', () => {
    const nueva: NavLink = {
      id: 'prueba', etiqueta: 'Prueba', ruta: '/prueba', grupo: 'tienda', mostrarEn: ['menu', 'pie', 'barra', 'sitemap'],
      sitemap: { freq: 'weekly', prioridad: 0.5 }, visible: () => true,
    }
    NAV.push(nueva)
    try {
      for (const donde of ['menu', 'pie', 'barra', 'sitemap'] as const) {
        expect(navPara(donde, NAV_NEGOCIO_BASE).map(l => l.id), donde).toContain('prueba')
      }
    } finally {
      NAV.pop()
    }
  })

  test('páginas de ayuda sin texto no aparecen', () => {
    const ids = (paginas: Array<'pagos' | 'envios' | 'cambios'>): string[] => navPara('pie', { ...NAV_NEGOCIO_BASE, paginas }, 'legal').map(l => l.id)
    expect(ids([])).toEqual(['terminos', 'privacidad'])
    expect(ids(['pagos'])).toContain('pagos')
    expect(ids(['pagos'])).not.toContain('envios')
  })
})

test.describe('con servidor', () => {
  test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
  test.describe.configure({ mode: 'serial', timeout: 90_000 })
  let previo = { plantilla: '', legal: '', rif: '' }

  test.beforeAll(() => {
    if (!BASE || !process.env.TEST_DB?.endsWith('_tmp')) throw new Error('catalogo-nav-unica.spec: requiere E2E_BASE_URL y TEST_DB=..._tmp')
    fs.mkdirSync(OUT, { recursive: true })
    previo = {
      plantilla: sql(`SELECT catalog_template FROM businesses WHERE id=${BIZ}`),
      legal: sql(`SELECT IFNULL(legal_name,'') FROM businesses WHERE id=${BIZ}`),
      rif: sql(`SELECT IFNULL(rif,'') FROM businesses WHERE id=${BIZ}`),
    }
    sql(`UPDATE businesses SET catalog_template='premium', legal_name='ZZB Pruebas C.A.', rif='J-12345678-9',
         settings=JSON_SET(COALESCE(settings,JSON_OBJECT()),'$.paginas_legales',JSON_OBJECT('pagos','## Divisas\\n- Zelle y efectivo en USD','envios','','cambios','')) WHERE id=${BIZ}`)
  })

  test.afterAll(() => {
    sql(`UPDATE businesses SET catalog_template='${previo.plantilla}', legal_name=NULLIF('${previo.legal}',''), rif=NULLIF('${previo.rif}',''),
         settings=JSON_REMOVE(COALESCE(settings,JSON_OBJECT()),'$.paginas_legales') WHERE id=${BIZ}`)
  })

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('activopos:cookies-ok:zzb-pruebas', '1'))
  })

  test('1280: el pie muestra las secciones de nav.ts, razón social y RIF, nota de precios y crédito', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
    const pie = page.locator('footer')
    await pie.scrollIntoViewIfNeeded()
    const cols = pie.getByTestId('footer-cols')
    await expect(cols).toContainText('Tienda')
    await expect(cols).toContainText('Ayuda y legal')
    await expect(cols.getByRole('link', { name: 'Formas de pago' })).toBeVisible()
    await expect(cols.getByRole('link', { name: 'Envíos y retiro' })).toHaveCount(0)
    await expect(cols.getByRole('link', { name: 'Cambios y garantía' })).toHaveCount(0)
    await expect(cols.getByRole('link', { name: 'Términos' })).toBeVisible()
    await expect(cols.getByRole('link', { name: 'Privacidad y cookies' })).toBeVisible()
    await expect(pie.getByTestId('footer-empresa')).toContainText('ZZB Pruebas C.A. · RIF: J-12345678-9')
    await expect(pie.getByTestId('footer-precios')).toContainText('tasa oficial del BCV del día')
    await expect(pie.getByTestId('platform-credit')).toBeVisible()
    await pie.screenshot({ path: path.join(OUT, 'pie-1280.png') })
  })

  test('1280: "Búsqueda" del pie abre la búsqueda de verdad (no es un botón de adorno)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
    // Antes de hidratar, la acción no está registrada y el botón navega a la ruta de nav.ts: se reintenta hasta que la página responde.
    await expect(async () => {
      await page.locator('footer').getByRole('button', { name: 'Búsqueda' }).click()
      await expect(page.getByTestId('catalog-search-desktop').locator('input')).toBeFocused({ timeout: 1500 })
    }).toPass({ timeout: 20_000 })
  })

  test('390: columnas del pie como acordeón y barra inferior desde nav.ts', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${HOME}/productos`, { waitUntil: 'networkidle' })
    const barra = page.locator('nav[class*="mobileTabBar"]')
    for (const t of ['Inicio', 'Tienda', 'Buscar', 'Carrito', 'Info']) await expect(barra.getByText(t, { exact: true })).toBeVisible()
    const pie = page.locator('footer')
    await pie.scrollIntoViewIfNeeded()
    const pagos = pie.getByRole('link', { name: 'Formas de pago' })
    await expect(pagos).toBeHidden()
    await page.screenshot({ path: path.join(OUT, 'pie-390-cerrado.png') })
    await pie.getByRole('button', { name: /Ayuda y legal/ }).click()
    await expect(pagos).toBeVisible()
    await page.screenshot({ path: path.join(OUT, 'pie-390-abierto.png') })
    await pie.getByRole('button', { name: /Ayuda y legal/ }).click()
    await expect(pagos).toBeHidden()
  })

  test('páginas de ayuda: la cargada se publica; la vacía da 404; el sitemap solo lista la publicada', async ({ page, request }) => {
    await page.goto(`${HOME}/pagos`)
    await expect(page.getByRole('heading', { name: 'Formas de pago' })).toBeVisible()
    await expect(page.getByText('Zelle y efectivo en USD')).toBeVisible()
    expect((await request.get(`${HOME}/envios`)).status()).toBe(404)
    expect((await request.get(`${HOME}/cambios`)).status()).toBe(404)
    const xml = await (await request.get('/c/zzb-pruebas/sitemap.xml')).text()
    expect(xml).toContain('/c/zzb-pruebas/pagos')
    expect(xml).not.toContain('/c/zzb-pruebas/envios')
    expect(xml).toContain('/c/zzb-pruebas/terminos')
  })
})
