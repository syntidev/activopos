import { test, expect } from '@playwright/test'
import { SignJWT } from 'jose'
import { envValue, sql } from './alta-helpers'
import { ownBusiness } from './helpers/own-business'

/**
 * Panel admin: el layout (admin) debe proveer ToastProvider. InvoiceReviewModal usa useToast; sin proveedor lanzaba
 * "useToast must be used inside ToastProvider" al abrir el modal de aprobar factura.
 *
 * Tenant propio ZZA (CLI-A = 216): crea una factura pendiente 'ZZA-TOAST-*' y la borra al final. NO confirma la aprobación
 * (eso tocaría la suscripción): solo abre el modal. E2E_BASE_URL obligatoria (servidor de ESTA carpeta).
 */
const BASE = process.env.E2E_BASE_URL ?? ''
if (!BASE) throw new Error('admin-toast.spec: falta E2E_BASE_URL (servidor de ESTA carpeta, p. ej. http://localhost:3001).')
const { businessId: BID, adminId: ADMIN } = ownBusiness()
const NUM = `ZZA-TOAST-${String(Date.now()).slice(-6)}`

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.setTimeout(180_000) // la primera visita compila la ruta en dev

test.beforeAll(() => {
  sql(`INSERT INTO invoices (business_id, invoice_number, amount_usd, channel, status) VALUES (${BID}, '${NUM}', 1.00, 'zza-test', 'pending_review')`)
})
test.afterAll(() => {
  sql(`DELETE FROM invoices WHERE business_id=${BID} AND invoice_number='${NUM}'`)
})

test('abrir el modal de aprobar factura no lanza "useToast must be used inside ToastProvider"', async ({ browser }) => {
  const jwt = await new SignJWT({ userId: ADMIN, businessId: BID, role: 'super_admin', name: 'ZZA Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  const context = await browser.newContext({ baseURL: BASE })
  await context.addCookies([{ name: 'activopos_session', value: jwt, url: BASE }])
  const page = await context.newPage()

  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })

  await page.goto('/invoices')
  const row = page.getByRole('row', { name: new RegExp(NUM) })
  await expect(row).toBeVisible({ timeout: 60_000 })
  await row.getByRole('button', { name: 'Aprobar' }).click()

  await expect(page.getByText('Aprobar factura').first(), `errores de página: ${errors.join(' | ')}`).toBeVisible()
  await page.waitForTimeout(500)
  expect(errors.filter(e => /useToast|ToastProvider/.test(e))).toEqual([])
  await context.close()
})
