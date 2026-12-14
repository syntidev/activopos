import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import path from 'path'
import { SignJWT } from 'jose'
import { expect as base, type Page } from '@playwright/test'
import { envValue, sql } from '../alta-helpers'

/**
 * Ayudas de la red de seguridad del catálogo estándar (antes del rediseño 360). Negocio ZZ propio, sembrado por
 * scripts/seed-catalogo-generico-zz.sql. Selectores SOLO por rol y texto accesible: el rediseño cambia clases y estructura.
 */
export const SLUG = 'zzd-catalogo-generico'
export const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
export const HOME = `/catalogo/${SLUG}`
export const RATE = 100

export const expect = base.configure({ timeout: 30_000 }) // next dev compila en frío

export const usd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const bs = (n: number): string => `Bs. ${(n * RATE).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function sembrar(): number {
  execFileSync('mysql', ['-uroot', '-h127.0.0.1', '--default-character-set=utf8mb4', process.env.TEST_DB ?? 'activopos'],
    { input: readFileSync(path.join(__dirname, '..', '..', 'scripts', 'seed-catalogo-generico-zz.sql')) })
  return Number(sql(`SELECT id FROM businesses WHERE catalog_slug='${SLUG}'`))
}

export const productId = (bid: number, name: string): number =>
  Number(sql(`SELECT id FROM products WHERE business_id=${bid} AND name='${name}'`))

export const stock = (bid: number, name: string): number =>
  Number(sql(`SELECT COALESCE(SUM(quantity - waste),0) FROM inventory_entries WHERE business_id=${bid} AND product_id=${productId(bid, name)}`))

export const stockTalla = (bid: number, talla: string): number =>
  Number(sql(`SELECT stock FROM product_variants WHERE product_id=${productId(bid, 'ZZD Franela Dry')} AND valor='${talla}'`))

/** Teléfono distinto por llamada: los topes de pedidos son por teléfono (6/h y 3 abiertos). */
export const telefono = (): string => `0414${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`

/** IP distinta por prueba (la ruta de pedido limita 10 por IP cada 15 min) y WhatsApp capturado en vez de abrirse. */
export async function preparar(page: Page): Promise<void> {
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
  await page.context().setExtraHTTPHeaders({ 'x-real-ip': ip })
  await page.addInitScript(() => {
    const w = window as unknown as { __wa: string[] }
    w.__wa = []
    window.open = (url?: string | URL) => { w.__wa.push(String(url)); return null }
  })
}

export const whatsappAbierto = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __wa: string[] }).__wa)

/** Sesión admin del negocio ZZ: JWT firmado con el JWT_SECRET local, sin tocar claves de usuarios. */
export async function entrarAlPanel(page: Page, bid: number): Promise<void> {
  const userId = Number(sql(`SELECT id FROM users WHERE business_id=${bid} AND role='admin' ORDER BY id LIMIT 1`))
  const token = await new SignJWT({ userId, businessId: bid, role: 'admin', name: 'ZZ D Admin Catalogo' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
}

/** Del catálogo a la lista completa: enlace del encabezado (escritorio) o el menú (móvil). */
export async function irALaLista(page: Page): Promise<void> {
  const enlace = page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('link', { name: 'Catálogo' })
  if (await enlace.isVisible()) await enlace.click()
  else {
    await page.getByRole('button', { name: 'Ver todas las categorías' }).click()
    await page.getByRole('menuitem', { name: 'Catálogo' }).click()
  }
  await expect(page).toHaveURL(/\/productos/)
}

/** Contacto → Entrega (retiro) → Pago, y envía. */
export async function completarPedido(page: Page, nombre: string, fono: string): Promise<void> {
  const dlg = page.getByRole('dialog', { name: 'Completar pedido' })
  await dlg.getByLabel(/^Nombre/).fill(nombre)
  await dlg.getByLabel(/^WhatsApp/).fill(fono)
  await dlg.getByRole('button', { name: /Continuar/ }).click()
  await dlg.getByRole('button', { name: /Retirar en tienda/ }).click()
  await dlg.getByRole('button', { name: /Continuar/ }).click()
  await dlg.getByRole('radiogroup', { name: 'Forma de pago' }).getByRole('radio', { name: 'Bolívares' }).click()
  await dlg.getByRole('button', { name: 'Pago móvil' }).click()
  await dlg.getByRole('button', { name: 'Enviar por WhatsApp' }).click()
}
