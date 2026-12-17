import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import path from 'path'
import { SignJWT } from 'jose'
import { test, type Page } from '@playwright/test'
import { envValue, sql } from './alta-helpers'
import { BASE, expect, preparar, telefono, whatsappAbierto } from './helpers/catalogo-generico'

/**
 * Las 5 fallas P1 del catálogo estándar (claude/INFORME_Generico360_F0.md §1: 1, 2, 3, 5, 6) + el horario en Configuración.
 * Negocio ZZ propio 'zzp1-generico-verdad' (scripts/seed-catalogo-generico-p1-zz.sql). Nunca 33, 55 ni 87. Tasa manual 100.
 */
const SLUG = 'zzp1-generico-verdad'
const HOME = `/catalogo/${SLUG}`
test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })

let bid = 0
const sembrar = (): number => {
  execFileSync('mysql', ['-uroot', '-h127.0.0.1', '--default-character-set=utf8mb4', process.env.TEST_DB ?? 'activopos'],
    { input: readFileSync(path.join(__dirname, '..', 'scripts', 'seed-catalogo-generico-p1-zz.sql')) })
  const id = Number(sql(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
  if ([33, 55, 87].includes(id)) throw new Error(`El negocio de pruebas cayó en un id real (${id})`)
  return id
}
const pid = (name: string): number => Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${name}'`))

/** Día de la semana en Caracas (UTC-4 fijo), con las claves de settings.carta_hours. */
const DIAS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'] as const
const diaCaracas = (offset = 0): string => DIAS[(new Date(Date.now() - 4 * 3600_000).getUTCDay() + offset) % 7]
const ponerHorario = (h: Record<string, [string, string][]> | null): void => {
  sql(`UPDATE businesses SET settings='${JSON.stringify(h ? { carta_hours: h } : {})}' WHERE id=${bid}`)
}

test.beforeAll(() => { bid = sembrar() })
test.afterAll(() => { sembrar() })
test.beforeEach(async ({ page }) => { test.setTimeout(150_000); await preparar(page) })

test.describe.configure({ mode: 'serial' })

// ── 1. Punto "Abierto": refleja el horario real ─────────────────────────────────────────
test('sin horario configurado no se muestra estado', async ({ page }) => {
  ponerHorario(null)
  await page.goto(HOME)
  await expect(page.getByRole('link', { name: /Ir al inicio de/ })).toBeVisible()
  await expect(page.getByTestId('catalog-open-status')).toHaveCount(0)
})

test('abierto según el horario → punto verde con "Abierto"', async ({ page }) => {
  ponerHorario({ [diaCaracas()]: [['00:00', '23:59']] })
  await page.goto(HOME + '/productos')
  const punto = page.getByTestId('catalog-open-status')
  await expect(punto).toHaveAttribute('data-open', 'true')
  await expect(punto).toHaveAttribute('aria-label', /^Abierto/)
})

test('cerrado según el horario → sin punto verde', async ({ page }) => {
  ponerHorario({ [diaCaracas(1)]: [['09:00', '10:00']] }) // hoy sin tramos
  await page.goto(HOME)
  const punto = page.getByTestId('catalog-open-status')
  await expect(punto).toHaveAttribute('data-open', 'false')
  await expect(punto).toHaveAttribute('aria-label', /^Cerrado/)
  const color = await punto.evaluate(el => getComputedStyle(el).backgroundColor)
  const verde = await page.evaluate(() => { const d = document.createElement('span'); d.style.color = 'var(--color-success)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c })
  expect(color).not.toBe(verde)
})

// ── 6. Regla "nada solo por SQL": el horario se configura desde el panel del genérico ────
test('Configuración > Empresa del catálogo estándar guarda el horario y el catálogo lo usa', async ({ page }) => {
  ponerHorario(null)
  const userId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' ORDER BY id LIMIT 1`))
  const token = await new SignJWT({ userId, businessId: bid, role: 'admin', name: 'ZZ P1 Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  // El horario semanal del catálogo vive en Catálogo y carta › Textos y horario.
  await page.goto('/configuracion?tab=vitrina')
  const dia = diaCaracas()
  await page.getByTestId('carta-cfg-agregar-' + dia).click()
  const largo = { lun: 'Lunes', mar: 'Martes', mie: 'Miércoles', jue: 'Jueves', vie: 'Viernes', sab: 'Sábado', dom: 'Domingo' }[dia]!
  await page.getByLabel(`${largo} abre, tramo 1`).fill('00:00')
  await page.getByLabel(`${largo} cierra, tramo 1`).fill('23:59')
  await page.getByTestId('config-barra-guardar').getByRole('button', { name: 'Guardar cambios' }).click() // barra única de la sección
  await expect.poll(() => sql(`SELECT JSON_EXTRACT(settings, '$.carta_hours.${dia}') FROM businesses WHERE id=${bid}`)).toContain('23:59')
  await page.context().clearCookies()
  await page.goto(HOME)
  await expect(page.getByTestId('catalog-open-status')).toHaveAttribute('data-open', 'true')
})

// ── 2. Sin estrellas falsas ──────────────────────────────────────────────────────────────
for (const ruta of ['', '/productos']) {
  test(`ninguna tarjeta muestra estrellas ni "Sin reseñas" (${ruta || 'portada'})`, async ({ page }) => {
    await page.goto(HOME + ruta)
    await expect(page.getByRole('article').first()).toBeVisible()
    const texto = await page.locator('body').innerText()
    expect(texto).not.toContain('Sin reseñas')
    expect(texto).not.toMatch(/[☆★]/)
  })
}

// ── 3. Venta por peso ────────────────────────────────────────────────────────────────────
test('por peso: precio /kg en tarjeta y ficha; 0,5 kg → carrito 0,5 kg, total y pedido con 0.5; WhatsApp "0,5 kg"', async ({ page }) => {
  await page.goto(HOME + '/productos')
  const card = page.getByRole('article').filter({ hasText: 'ZZP Queso Blanco' })
  await expect(card).toContainText('$8.00/kg')
  await expect(card).toContainText('Bs. 800,00 /kg')
  // El "+" de la tarjeta lleva a la ficha a elegir los kg (nunca agrega "1" a ciegas).
  await card.getByRole('button', { name: 'Elegir cantidad en kg de ZZP Queso Blanco' }).click()
  await expect(page).toHaveURL(new RegExp(`/p/${pid('ZZP Queso Blanco')}`))
  await expect(page.getByText('/kg').first()).toBeVisible()

  const qty = page.getByTestId('ficha-qty')
  await expect(qty).toHaveText('1 kg')
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Reducir cantidad' }).click()
  await expect(qty).toHaveText('0,5 kg')
  await page.getByRole('button', { name: 'Agregar al carrito' }).click()

  const carrito = page.getByRole('dialog', { name: 'Mi Pedido' })
  await expect(carrito.getByTestId('cart-qty')).toHaveText('0,5 kg')
  await expect(carrito).toContainText('$4.00') // 0,5 × $8.00
  await expect(carrito).toContainText('Bs. 400,00')
  // Paso 0,1 kg en el carrito también
  await carrito.getByRole('button', { name: 'Aumentar cantidad de ZZP Queso Blanco' }).click()
  await expect(carrito.getByTestId('cart-qty')).toHaveText('0,6 kg')
  await carrito.getByRole('button', { name: 'Reducir cantidad de ZZP Queso Blanco' }).click()
  await expect(carrito.getByTestId('cart-qty')).toHaveText('0,5 kg')

  await carrito.getByRole('button', { name: 'Finalizar por WhatsApp' }).click()
  const nombre = `ZZP Peso ${Date.now()}`
  await completar(page, nombre)
  await expect.poll(() => whatsappAbierto(page)).toHaveLength(1)
  expect(Number(sql(`SELECT oi.quantity FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.business_id=${bid} AND o.client_name='${nombre}'`))).toBe(0.5)
  const texto = new URL((await whatsappAbierto(page))[0]).searchParams.get('text') ?? ''
  expect(texto).toContain('ZZP Queso Blanco x0,5 kg: $4.00 / Bs. 400,00')
})

test('API: decimal se acepta solo en productos por peso (por unidad 0,5 → 422, sin pedido)', async ({ request }) => {
  const pedir = async (product_id: number, qty: number): Promise<{ status: number; pedidos: number }> => {
    const nombre = `ZZP Api ${Date.now()} ${Math.random().toString(36).slice(2, 7)}`
    const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
    const res = await request.post(`/api/catalog/${SLUG}/order`, {
      headers: { 'x-real-ip': ip },
      data: { items: [{ product_id, qty }], customer_name: nombre, customer_phone: telefono(), customer_reference: 'x', payment_method: 'Pago móvil' },
    })
    return { status: res.status(), pedidos: Number(sql(`SELECT COUNT(*) FROM orders WHERE business_id=${bid} AND client_name='${nombre}'`)) }
  }
  expect(await pedir(pid('ZZP Galleta Unidad'), 0.5)).toEqual({ status: 422, pedidos: 0 })
  expect(await pedir(pid('ZZP Jamon Ahumado'), 0.5)).toEqual({ status: 201, pedidos: 1 })
})

// ── 5. Bs idéntico en pantalla y en WhatsApp ────────────────────────────────────────────
test('el Bs del carrito es el mismo texto que llega en la URL de wa.me', async ({ page }) => {
  await page.goto(HOME)
  await page.getByRole('button', { name: 'Agregar ZZP Destacado Uno al carrito' }).first().click() // $12.50 × 100
  await page.getByRole('button', { name: /^Carrito —/ }).click()
  const carrito = page.getByRole('dialog', { name: 'Mi Pedido' })
  const enPantalla = 'Bs. 1.250,00'
  await expect(carrito.getByText(enPantalla).first()).toBeVisible()
  await carrito.getByRole('button', { name: 'Finalizar por WhatsApp' }).click()
  await completar(page, `ZZP Bs ${Date.now()}`)
  await expect.poll(() => whatsappAbierto(page)).toHaveLength(1)
  const url = new URL((await whatsappAbierto(page))[0])
  expect(url.hostname).toBe('wa.me')
  const texto = url.searchParams.get('text') ?? ''
  expect(texto).toContain(enPantalla)
  expect(texto).not.toContain('Bs. 1,250.00')
})

// ── 6. AdaptiveGrid: 5 destacados a 1280 sin huérfano a la izquierda ────────────────────
test('1280: los 5 destacados quedan 4 + 1 centrado (sin huérfano a la izquierda)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(HOME)
  const seccion = page.getByRole('region', { name: 'Productos destacados' })
  const cards = seccion.getByRole('article')
  await expect(cards).toHaveCount(5)
  const cajas = await cards.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width } }))
  const filas = Array.from(new Set(cajas.map(c => Math.round(c.y))))
  expect(filas).toHaveLength(2)
  const primera = cajas.filter(c => Math.round(c.y) === filas[0])
  const ultima = cajas.filter(c => Math.round(c.y) === filas[1])
  expect(primera).toHaveLength(4)
  expect(ultima).toHaveLength(1)
  const izq = Math.min(...primera.map(c => c.x))
  const der = Math.max(...primera.map(c => c.x + c.w))
  const centroFila = (izq + der) / 2
  const centroHuerfano = ultima[0].x + ultima[0].w / 2
  expect(Math.abs(centroFila - centroHuerfano)).toBeLessThan(4)
})

test('1280: relacionados de la ficha centrados (sin hueco a un lado)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`${HOME}/p/${pid('ZZP Queso Blanco')}`)
  const links = page.getByRole('heading', { name: 'Productos relacionados' }).locator('xpath=ancestor::section[1]').getByRole('link').filter({ hasText: '$' })
  await expect(links).toHaveCount(2)
  const xs = await links.evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right } }))
  const cont = await page.getByRole('heading', { name: 'Productos relacionados' }).locator('xpath=ancestor::section[1]').evaluate(e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return { l: r.left + parseFloat(s.paddingLeft), r: r.right - parseFloat(s.paddingRight) } })
  const hIzq = Math.min(...xs.map(x => x.l)) - cont.l
  const hDer = cont.r - Math.max(...xs.map(x => x.r))
  expect(Math.abs(hIzq - hDer)).toBeLessThan(4)
})

/** Contacto → retiro → Bolívares / Pago móvil → enviar (mismo flujo de la red de seguridad del genérico). */
async function completar(page: Page, nombre: string): Promise<void> {
  const dlg = page.getByRole('dialog', { name: 'Completar pedido' })
  await dlg.getByLabel(/^Nombre/).fill(nombre)
  await dlg.getByLabel(/^WhatsApp/).fill(telefono())
  await dlg.getByRole('button', { name: /Continuar/ }).click()
  await dlg.getByRole('button', { name: /Retirar en tienda/ }).click()
  await dlg.getByRole('button', { name: /Continuar/ }).click()
  await dlg.getByRole('radiogroup', { name: 'Forma de pago' }).getByRole('radio', { name: 'Bolívares' }).click()
  await dlg.getByRole('button', { name: 'Pago móvil' }).click()
  await dlg.getByRole('button', { name: 'Enviar por WhatsApp' }).click()
}
