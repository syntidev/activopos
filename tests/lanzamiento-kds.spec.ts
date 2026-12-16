import { test, expect, type Page } from '@playwright/test'
import { SignJWT } from 'jose'
import fs from 'node:fs'
import path from 'node:path'
import { envValue, sql } from './alta-helpers'
import { zzVacio } from './helpers/own-business-carta'
import {
  ADDON_DISPLAY, BILLING_CYCLES, LEGACY_BILLING_CYCLES, MODULE_DISPLAY, PLAN_DISPLAY, PLAN_FRASE, PLAN_VERB, PRICES_PUBLISHED, WORKING_ADDON_CYCLES, WORKING_BILLING_CYCLES, isLegacyPrice,
} from '../src/lib/plan-limits'
import {
  KDS_COLA_MAX, KDS_ESTACION_AMBAR_MIN, KDS_ESTACION_ROJO_MIN, KDS_FAQ_PREGUNTA, KDS_NOMBRE, KDS_PEDIDOS_NARANJA_MIN, KDS_PEDIDOS_ROJO_MIN, usd,
} from '../src/lib/kds-oferta'

/**
 * Lanzamiento de planes y del KDS (PRICES_PUBLISHED = true). Cubre: el texto del KDS contra el código fuente (si el KDS cambia, esto falla),
 * la sección de la portada y de /planes (1280 y 375, sin scroll horizontal, USD y Bs juntos, nada fiscal, nada de lo que quedó fuera),
 * JSON-LD / llms / FAQ, y la marca settings.legacy_price del tenant propio 217 (panel del cliente, modal admin y web pública).
 * Capturas en .doc/lanzamiento/. Correr con la copia local de la rama: TEST_DB=activopos_kds E2E_BASE_URL=http://localhost:3000.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
// Negocio ZZ vacío propio del spec (antes el 217 vacío y el admin 162 fijos de la PC de Carlos).
const { businessId: BID, adminId: ADMIN } = zzVacio('zzb-lanzamiento', 'ZZ B Lanzamiento')
const OUT = path.join(__dirname, '..', '.doc', 'lanzamiento')
const ROOT = path.join(__dirname, '..')
const VIEWPORTS = [{ n: '1280', w: 1280, h: 900 }, { n: '375', w: 375, h: 812 }]
const INVOICE = 'ZZB-LANZ-001'

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.beforeAll(() => { fs.mkdirSync(OUT, { recursive: true }) })

const leer = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const sinDesborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const FUERA = /impresi[oó]n t[eé]rmica|térmica|calendario|reservas? de mesa|cargo por servicio|whatsapp.{0,40}estaci/i
const FISCAL = /fiscal|seniat|impuesto|\biva\b|factura/i

async function sesion(page: Page, role: 'admin' | 'super_admin'): Promise<void> {
  const token = await new SignJWT({ userId: ADMIN, businessId: BID, role, name: 'ZZ B Pruebas' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().clearCookies()
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
}

test.describe('el texto del KDS dice lo que el código hace', () => {
  test('flag publicado y umbrales iguales a los del código fuente', () => {
    expect(PRICES_PUBLISHED).toBe(true)
    expect(Number(leer('src/app/(dashboard)/kds/KdsLegacy.tsx').match(/OVERFLOW_SECS\s*=\s*(\d+)\s*\*\s*60/)?.[1])).toBe(KDS_PEDIDOS_NARANJA_MIN)
    expect(Number(leer('src/app/(dashboard)/kds/KdsLegacy.tsx').match(/EMERGENCY_SECS\s*=\s*(\d+)\s*\*\s*60/)?.[1])).toBe(KDS_PEDIDOS_ROJO_MIN)
    const schema = leer('prisma/schema.prisma')
    expect(Number(schema.match(/warn_min\s+Int\s+@default\((\d+)\)/)?.[1])).toBe(KDS_ESTACION_AMBAR_MIN)
    expect(Number(schema.match(/critical_min\s+Int\s+@default\((\d+)\)/)?.[1])).toBe(KDS_ESTACION_ROJO_MIN)
    expect(Number(leer('src/app/(dashboard)/kds/EstacionKds.tsx').match(/QUEUE_MAX\s*=\s*(\d+)/)?.[1])).toBe(KDS_COLA_MAX)
  })

  test('cada afirmación tiene su elemento en el código', () => {
    const est = leer('src/app/(dashboard)/kds/EstacionKds.tsx')
    expect(est).toMatch(/DISPARAR CURSO/)                       // cursos con "Disparar"
    expect(est).toMatch(/onAct\(voided, 'visto'\)/)             // anulados con "Visto"
    expect(est).toMatch(/SIN CONEXIÓN/)                         // sin conexión: cola
    expect(est).toMatch(/stations\.map\(s =>/)                  // una pantalla por estación
    const rep = leer('src/app/(dashboard)/restaurante/reportes/ReportesView.tsx')
    expect(rep).toMatch(/wait_p50/); expect(rep).toMatch(/total_p90/) // tiempos p50/p90
    const legacy = leer('src/app/(dashboard)/kds/KdsLegacy.tsx')
    expect(legacy).toMatch(/send_to_kds=true/); expect(legacy).toMatch(/Marcar listo/); expect(legacy).toMatch(/playBeep/)
    const ent = leer('src/lib/entitlements.ts')
    expect(ent).toMatch(/isPaidPlan\(plan\) && isAddon\(key\)/) // el add-on solo sobre un plan de pago
  })
})

for (const vp of VIEWPORTS) {
  test.describe(`web pública @${vp.n}`, () => {
    test.use({ viewport: { width: vp.w, height: vp.h } })

    test('portada: Planes (3 cards compactas) y franja de Cocina en pantalla, sin slider ni toggle ni detalle', async ({ page }) => {
      await page.goto('/')
      // Planes: 3 cards en orden Gratis → Negocio Activo → Operación (destacada), USD y Bs juntos, un CTA por card.
      const planes = page.getByTestId('home-planes')
      await expect(planes).toBeVisible()
      await expect(planes.locator('article')).toHaveCount(3)
      for (const tier of ['gratis', 'negocio_activo', 'operacion'] as const) {
        const card = page.getByTestId(`home-plan-${tier}`)
        await expect(card.getByRole('heading', { level: 3 })).toHaveText(PLAN_DISPLAY[tier])
        await expect(card).toContainText(PLAN_VERB[tier])
        await expect(card).toContainText(PLAN_FRASE[tier])
        await expect(card.getByRole('link')).toHaveCount(1) // un CTA por card
        if (tier !== 'gratis') {
          await expect(card).toContainText(usd(BILLING_CYCLES[tier].mensual.monthlyEquivalent))
          await expect(card).toContainText(/Bs\. [\d.]+,\d{2}/)
        }
      }
      await expect(page.getByTestId('home-plan-operacion')).toContainText('Más completo') // destacada
      await expect(planes.locator('input[type="range"]')).toHaveCount(0)                  // sin slider
      await expect(planes.getByRole('button', { name: /^(USD|Bs)$/ })).toHaveCount(0)      // sin toggle de moneda
      await expect(planes.getByRole('link', { name: /Ver todos los ciclos y detalles/ })).toHaveAttribute('href', '/planes')

      // Cocina en pantalla: franja de una frase, los dos precios en una línea y enlace a /planes#cocina (el detalle vive solo en /planes).
      const franja = page.getByTestId('kds-franja')
      await expect(franja).toBeVisible()
      await expect(franja.getByRole('heading', { level: 2, name: KDS_NOMBRE })).toBeVisible()
      await expect(page.getByTestId('kds-franja-precios')).toContainText(usd(WORKING_ADDON_CYCLES.kds.mensual.totalAmount))
      await expect(page.getByTestId('kds-franja-precios')).toContainText(usd(BILLING_CYCLES.operacion.mensual.totalAmount))
      await expect(page.getByTestId('kds-franja-precios')).toContainText(/Bs\. [\d.]+,\d{2}/)
      await expect(franja.getByRole('link')).toHaveAttribute('href', '/planes#cocina')
      await expect(franja.locator('img')).toHaveCount(0)
      await expect(page.getByTestId('kds-oferta')).toHaveCount(0) // las cards de detalle no están en la portada
      const texto = (await planes.innerText()) + ' ' + (await franja.innerText())
      expect(texto).not.toMatch(FISCAL)
      expect(texto).not.toMatch(FUERA)
      expect(texto).not.toMatch(/Entrada|KDS|[Aa]dd-on|[Mm]ódulo Restaurante/)
      expect(await sinDesborde(page)).toBeLessThanOrEqual(0)
      await planes.screenshot({ path: path.join(OUT, `portada-planes-${vp.n}.png`) })
      await franja.screenshot({ path: path.join(OUT, `portada-kds-${vp.n}.png`) })
    })

    test('/planes#cocina existe y lleva el detalle completo', async ({ page }) => {
      test.setTimeout(120_000) // el optimizador de imágenes de Next compila en frío la primera vez
      await page.goto('/planes#cocina')
      const sec = page.locator('#cocina')
      await expect(sec).toBeVisible()
      for (const img of await sec.locator('img').all()) {
        await img.scrollIntoViewIfNeeded()
        await expect.poll(() => img.evaluate(el => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0), { timeout: 45_000 }).toBe(true)
      }
      for (const t of ['kds-addon', 'kds-operacion']) await expect(page.getByTestId(t)).toContainText(/Bs\. [\d.]+,\d{2}/)
    })

    test(`/planes: escalera con los precios publicados, tarjeta del KDS y fila en la tabla`, async ({ page }) => {
      await page.goto('/planes')
      await expect(page.getByTestId('planes-v2')).toBeVisible()
      expect(await sinDesborde(page)).toBeLessThanOrEqual(0)
      await expect(page.getByTestId('precio-negocio_activo')).toContainText(usd(WORKING_BILLING_CYCLES.negocio_activo.mensual.totalAmount).replace('.00', ''))
      await expect(page.getByTestId('precio-operacion')).toContainText(usd(WORKING_BILLING_CYCLES.operacion.mensual.totalAmount).replace('.00', ''))
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: path.join(OUT, `planes-escalera-${vp.n}.png`) })

      const sec = page.getByTestId('kds-oferta')
      await expect(sec).toBeVisible()
      await expect(sec.getByRole('link', { name: /Ver todos los planes/ })).toHaveCount(0) // ya estás en /planes
      await sec.screenshot({ path: path.join(OUT, `planes-kds-${vp.n}.png`) })

      const tabla = page.getByTestId('planes-tabla')
      const fila = tabla.getByRole('row', { name: new RegExp(`^${KDS_NOMBRE.replace(/[()]/g, '\\$&')}`) })
      await expect(fila.locator('td').nth(0)).toContainText('No incluido')                                // Gratis: sin add-ons
      await expect(fila.locator('td').nth(1)).toContainText(`Complemento ${usd(WORKING_ADDON_CYCLES.kds.mensual.totalAmount)}`) // Entrada
      await expect(fila.locator('td').nth(2)).toContainText('Incluido')                                    // Operación
      await page.getByTestId('instalacion-precio').scrollIntoViewIfNeeded()
      await page.evaluate(() => window.scrollBy(0, -140))
      await page.screenshot({ path: path.join(OUT, `planes-tabla-${vp.n}.png`) })
      const contenido = await page.getByTestId('planes-v2').innerText()
      expect(contenido).not.toMatch(FISCAL)
      expect(contenido).not.toMatch(FUERA)
    })
  })
}

test.describe('consistencia: JSON-LD, FAQ, llms.txt y sitemap leen plan-limits', () => {
  test('JSON-LD de la portada: ofertas de Operación y del add-on con los precios de plan-limits', async ({ page }) => {
    await page.goto('/')
    const ofertas = (await page.locator('script[type="application/ld+json"]').allTextContents())
      .flatMap(b => JSON.parse(b) as Array<{ '@type': string; offers?: Array<{ name: string; price: string }>; mainEntity?: Array<{ name: string; acceptedAnswer: { text: string } }> }>)
    const app = ofertas.find(o => o['@type'] === 'SoftwareApplication')!
    const precio = (n: RegExp): string | undefined => app.offers!.find(o => n.test(o.name))?.price
    expect(precio(/Negocio Activo — Mensual/)).toBe(BILLING_CYCLES.negocio_activo.mensual.totalAmount.toFixed(2))
    expect(precio(/Operación — Mensual/)).toBe(BILLING_CYCLES.operacion.mensual.totalAmount.toFixed(2))
    expect(precio(/Operación — Anual/)).toBe(BILLING_CYCLES.operacion.anual.totalAmount.toFixed(2))
    expect(precio(/complemento\) — Mensual/)).toBe(WORKING_ADDON_CYCLES.kds.mensual.totalAmount.toFixed(2))
    expect(precio(/complemento\) — Anual/)).toBe(WORKING_ADDON_CYCLES.kds.anual.totalAmount.toFixed(2))
    expect(JSON.stringify(app.offers)).not.toMatch(FISCAL)
    const faq = ofertas.find(o => o['@type'] === 'FAQPage')!
    expect(faq.mainEntity!.find(q => q.name === KDS_FAQ_PREGUNTA)!.acceptedAnswer.text).toContain(usd(WORKING_ADDON_CYCLES.kds.mensual.totalAmount))
  })

  test('/planes: JSON-LD con el add-on y FAQ "¿Necesito Operación para el KDS?": no, es un complemento de Negocio Activo', async ({ page }) => {
    await page.goto('/planes')
    const prod = (await page.locator('script[type="application/ld+json"]').allTextContents()).flatMap(b => JSON.parse(b) as Array<{ name: string; offers: Array<{ price: string }> }>)
    const addon = prod.find(p => p.name.includes(KDS_NOMBRE))!
    expect(addon.offers.map(o => o.price)).toEqual((['mensual', 'trimestral', 'semestral', 'anual'] as const).map(c => WORKING_ADDON_CYCLES.kds[c].totalAmount.toFixed(2)))
    const q = page.getByRole('heading', { level: 3, name: KDS_FAQ_PREGUNTA })
    await expect(q).toBeVisible()
    await expect(q.locator('xpath=following-sibling::p[1]')).toContainText(new RegExp(`^No\\. .*complemento de \\${usd(WORKING_ADDON_CYCLES.kds.mensual.totalAmount)} al mes a ${PLAN_DISPLAY.negocio_activo}`))
  })

  test('/faq y llms.txt / llms-full.txt traen Operación, el add-on y los precios vigentes (no $19)', async ({ page, request }) => {
    await page.goto('/faq')
    await expect(page.getByText(KDS_FAQ_PREGUNTA).first()).toBeVisible()
    // Las respuestas del FAQ son un acordeón cerrado: se comprueba el texto del DOM, no que esté visible.
    await expect(page.locator('main')).toContainText(new RegExp(`Negocio Activo por \\$${BILLING_CYCLES.negocio_activo.mensual.monthlyEquivalent}/mes`))
    for (const ruta of ['/llms.txt', '/llms-full.txt']) {
      const txt = await (await request.get(ruta)).text()
      expect(txt, ruta).toContain(`${BILLING_CYCLES.negocio_activo.mensual.monthlyEquivalent} USD/mes`)
      expect(txt, ruta).toContain(`${BILLING_CYCLES.operacion.mensual.monthlyEquivalent} USD/mes`)
      expect(txt, ruta).toContain(`${KDS_NOMBRE} (complemento)`)
      expect(txt, ruta).toContain(`${WORKING_ADDON_CYCLES.kds.mensual.monthlyEquivalent} USD/mes`)
      expect(txt, ruta).not.toContain(`${LEGACY_BILLING_CYCLES.mensual.monthlyEquivalent} USD/mes`)
    }
  })

  test('modelo de nombres: ningún texto público dice "Entrada", "KDS", "add-on" ni "módulo Restaurante"; cada plan con su verbo y su frase', async ({ page, request }) => {
    expect(Object.values(PLAN_DISPLAY).join(' ')).not.toMatch(/\bEntrada\b/)
    expect([PLAN_VERB.gratis, PLAN_VERB.negocio_activo, PLAN_VERB.operacion]).toEqual(['Probar', 'Manejar', 'Coordinar'])
    expect(ADDON_DISPLAY.kds).toBe('Cocina en pantalla')
    expect(MODULE_DISPLAY.restaurante).toBe('Salón y mesas')
    // "Entrada" y "KDS" con mayúscula (la palabra "entrada" suelta existe: "10 y 20 de entrada", curso "entrada, fondo, postre").
    const PROHIBIDO = /\bEntrada\b|\bKDS\b|[Aa]dd-on|[Mm]ódulo Restaurante|plan de pago de entrada/
    for (const ruta of ['/', '/planes', '/faq']) {
      await page.goto(ruta)
      const visible = await page.evaluate(() => document.body.innerText)
      const jsonld = (await page.locator('script[type="application/ld+json"]').allTextContents()).join(' ')
      expect(visible, `texto visible de ${ruta}`).not.toMatch(PROHIBIDO)
      expect(jsonld, `JSON-LD de ${ruta}`).not.toMatch(PROHIBIDO)
    }
    for (const ruta of ['/llms.txt', '/llms-full.txt']) expect(await (await request.get(ruta)).text(), ruta).not.toMatch(PROHIBIDO)
    // Portada: la sección de planes lleva verbo y frase.
    await page.goto('/')
    for (const tier of ['gratis', 'negocio_activo'] as const) {
      await expect(page.getByText(PLAN_VERB[tier], { exact: true }).first()).toBeVisible()
      await expect(page.getByText(PLAN_FRASE[tier]).first()).toBeVisible()
    }
  })

  test('sitemap: /planes con la fecha del lanzamiento', async ({ request }) => {
    const xml = await (await request.get('/sitemap.xml')).text()
    expect(xml).toMatch(/\/planes<\/loc>\s*<lastmod>2026-12-01/)
  })
})

test.describe('precio heredado (settings.legacy_price) en el tenant 217', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })
  let original = { settings: '', plan: '', addons: '' }
  const aSql = (s: string): string => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

  const marcar = (on: boolean): void => {
    const base = original.settings && original.settings !== 'NULL' ? (JSON.parse(original.settings) as Record<string, unknown>) : {}
    const next = { ...base }
    if (on) next.legacy_price = true; else delete next.legacy_price
    sql(`UPDATE businesses SET settings='${aSql(JSON.stringify(next))}' WHERE id=${BID}`)
  }

  test.beforeAll(() => {
    original = {
      settings: sql(`SELECT IFNULL(settings,'NULL') FROM businesses WHERE id=${BID}`),
      plan:     sql(`SELECT IFNULL(catalog_plan,'') FROM businesses WHERE id=${BID}`),
      addons:   sql(`SELECT IFNULL(addons,'') FROM businesses WHERE id=${BID}`),
    }
    expect(original.plan).toBe('negocio_activo')
    sql(`INSERT INTO invoices (business_id,invoice_number,amount_usd,channel,reference,status,created_at) VALUES (${BID},'${INVOICE}',${LEGACY_BILLING_CYCLES.mensual.totalAmount},'pago_movil','ZZ-REF-1','pending_review',NOW(3))`)
  })

  test.afterAll(() => {
    sql(`DELETE FROM invoices WHERE business_id=${BID} AND invoice_number='${INVOICE}'`)
    sql(original.settings === 'NULL' ? `UPDATE businesses SET settings=NULL WHERE id=${BID}` : `UPDATE businesses SET settings='${aSql(original.settings)}' WHERE id=${BID}`)
  })

  test('el helper solo acepta la marca explícita en true', () => {
    expect(isLegacyPrice({ legacy_price: true })).toBe(true)
    for (const v of [null, undefined, 'x', 1, [], {}, { legacy_price: false }, { legacy_price: 'true' }, { legacy_price: 1 }]) expect(isLegacyPrice(v)).toBe(false)
    expect(LEGACY_BILLING_CYCLES.mensual.totalAmount).not.toBe(BILLING_CYCLES.negocio_activo.mensual.totalAmount) // 19 vs 29: la marca sí importa
  })

  // Main ya trae el ToastProvider del panel admin (2f77fef): el modal de aprobar factura abre y lee la tabla según la marca.
  for (const legacy of [false, true]) {
    test(`modal de aprobar factura ${legacy ? 'CON' : 'SIN'} la marca: etiquetas de ciclo ${legacy ? '$19' : '$29'}`, async ({ page }) => {
      marcar(legacy)
      const esperado = legacy ? LEGACY_BILLING_CYCLES : BILLING_CYCLES.negocio_activo
      await sesion(page, 'super_admin')
      await page.goto(`/invoices/${Number(sql(`SELECT id FROM invoices WHERE invoice_number='${INVOICE}'`))}`)
      await page.getByRole('button', { name: 'Aprobar' }).click()
      await expect(page.locator('#review-ciclo option[value="mensual"]')).toHaveText(`Mensual ($${esperado.mensual.totalAmount} · 1 mes)`, { timeout: 30_000 })
      await expect(page.locator('#review-ciclo option[value="anual"]')).toHaveText(`Anual ($${esperado.anual.totalAmount} · 12 meses)`)
      await page.screenshot({ path: path.join(OUT, `modal-factura-${legacy ? 'legacy-19' : 'vigente-29'}-1280.png`) })
    })
  }

  // P1-2: mientras no se sabe si el cliente es heredado (cargando o falló) no se muestra ninguna tabla y no se puede aprobar.
  // La ruta simulada se registra DESPUÉS de que la página de detalle cargó el botón: solo afecta al fetch del modal.
  const detalle = async (page: Page): Promise<void> => {
    await sesion(page, 'super_admin')
    await page.goto(`/invoices/${Number(sql(`SELECT id FROM invoices WHERE invoice_number='${INVOICE}'`))}`)
    await expect(page.getByRole('button', { name: 'Aprobar' })).toBeVisible({ timeout: 30_000 })
  }
  const confirmar = (page: Page) => page.getByRole('button', { name: 'Confirmar aprobación' })

  test('fetch lento: selector de ciclo y Confirmar deshabilitados hasta que llega la marca; luego habilitados con el precio', async ({ page }) => {
    marcar(true)
    await detalle(page)
    await page.route('**/api/admin/invoices/*', async route => {
      if (route.request().method() !== 'GET') return route.continue()
      await new Promise(r => setTimeout(r, 4000))
      await route.continue()
    })
    await page.getByRole('button', { name: 'Aprobar' }).click()
    await expect(page.locator('#review-ciclo')).toBeDisabled()
    await expect(confirmar(page)).toBeDisabled()
    await expect(page.locator('#review-ciclo option[value="mensual"]')).not.toContainText('$')
    await expect(page.locator('#review-ciclo option[value="mensual"]')).toHaveText(`Mensual ($${LEGACY_BILLING_CYCLES.mensual.totalAmount} · 1 mes)`, { timeout: 30_000 })
    await expect(page.locator('#review-ciclo')).toBeEnabled()
    await expect(confirmar(page)).toBeEnabled()
  })

  test('fetch fallido: error visible, Confirmar sigue deshabilitado y nunca cae a la tabla nueva', async ({ page }) => {
    marcar(true)
    await detalle(page)
    await page.route('**/api/admin/invoices/*', route => (route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{}' }) : route.continue()))
    await page.getByRole('button', { name: 'Aprobar' }).click()
    await expect(page.getByTestId('review-precio-error')).toBeVisible({ timeout: 30_000 })
    await expect(confirmar(page)).toBeDisabled()
    await expect(page.locator('#review-ciclo')).toBeDisabled()
    await expect(page.locator('#review-ciclo option[value="mensual"]')).not.toContainText(`$${BILLING_CYCLES.negocio_activo.mensual.totalAmount}`)
    await expect(page.locator('#review-ciclo option[value="mensual"]')).not.toContainText(`$${LEGACY_BILLING_CYCLES.mensual.totalAmount}`)
  })

  test('respuesta sin legacy_price: se trata como fallo (no se asume ninguna tabla)', async ({ page }) => {
    await detalle(page)
    await page.route('**/api/admin/invoices/*', route => (route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"invoice":{"business":{}}}' }) : route.continue()))
    await page.getByRole('button', { name: 'Aprobar' }).click()
    await expect(page.getByTestId('review-precio-error')).toBeVisible({ timeout: 30_000 })
    await expect(confirmar(page)).toBeDisabled()
  })

  for (const legacy of [false, true]) {
    const esperado = legacy ? LEGACY_BILLING_CYCLES : BILLING_CYCLES.negocio_activo
    const etiqueta = legacy ? 'CON la marca' : 'SIN la marca'

    test(`${etiqueta}: panel del cliente y API admin ven ${legacy ? 'los $19' : 'los $29'}; la web pública siempre los $29`, async ({ page, request }) => {
      marcar(legacy)

      // Panel del cliente (Configuración › Tu Plan).
      await sesion(page, 'admin')
      await page.goto('/configuracion')
      await page.locator('[data-tab="plan"]').first().click()
      const api = await page.request.get('/api/plan')
      expect(((await api.json()) as { legacy_price: boolean }).legacy_price).toBe(legacy)
      await expect(page.getByText(`$${esperado.mensual.monthlyEquivalent.toFixed(2)}/mes`)).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText(`Total $${esperado.mensual.totalAmount.toFixed(2)}`)).toBeVisible()
      await page.screenshot({ path: path.join(OUT, `tu-plan-${legacy ? 'legacy-19' : 'vigente-29'}-1280.png`) })

      // Admin: el detalle de la factura trae la marca del negocio (de ahí lee el modal sus ciclos).
      await sesion(page, 'super_admin')
      const invoiceId = Number(sql(`SELECT id FROM invoices WHERE invoice_number='${INVOICE}'`))
      const det = await page.request.get(`/api/admin/invoices/${invoiceId}`)
      expect(((await det.json()) as { invoice: { business: { legacy_price: boolean } } }).invoice.business.legacy_price).toBe(legacy)

      // La web pública muestra los precios nuevos en ambos casos.
      await page.context().clearCookies()
      await page.goto('/planes')
      await expect(page.getByTestId('precio-negocio_activo')).toContainText(`$${WORKING_BILLING_CYCLES.negocio_activo.mensual.totalAmount}`)
      for (const ruta of ['/llms.txt', '/llms-full.txt']) {
        expect(await (await request.get(ruta)).text()).toContain(`${BILLING_CYCLES.negocio_activo.mensual.monthlyEquivalent} USD/mes`)
      }
    })
  }
})
