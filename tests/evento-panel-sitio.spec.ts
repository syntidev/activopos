import path from 'path'
import { mkdirSync, rmSync } from 'fs'
import { test, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { expect } from './helpers/expect'
import { SignJWT } from 'jose'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'
import { servirStorage } from './helpers/storage-publico'

/**
 * Recorrido del panel Evento › Sitio (L1): cifras, imágenes con srcset, puntos, marcas, publicar por acuerdo,
 * vista previa. SOLO en base temporal: TEST_DB = la base del servidor, sin antesala. Capturas a 1280 y 390.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const DB = process.env.TEST_DB ?? ''
const BID = ensureOwnBusinessA({ guardarEnv: false }).businessId
const CAPTURAS = path.join('.doc', 'evento-200k', 'capturas', 'L1', 'panel')

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 900 } })
test.describe.configure({ mode: 'serial', timeout: 240_000 })

let token = ''
let slug = ''
let eventoId = 0
let admin: APIRequestContext
let carpetaImagenes = ''

/** Captura la pantalla a 1280 y a 390 (mismo estado) y vuelve a 1280. */
async function foto(page: Page, nombre: string): Promise<void> {
  mkdirSync(CAPTURAS, { recursive: true })
  for (const [w, h] of [[1280, 900], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h })
    await page.waitForTimeout(250)
    await page.screenshot({ path: path.join(CAPTURAS, `${nombre}-${w}.png`), fullPage: true })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

async function abrirSitio(page: Page): Promise<void> {
  await page.goto('/configuracion?tab=evento', { waitUntil: 'networkidle' })
  await page.getByRole('navigation', { name: 'Evento' }).getByRole('button', { name: 'Sitio' }).click()
  await expect(page.getByText('Imágenes del sitio')).toBeVisible()
}

const png = (ancho: number, alto: number, r: number, g: number, b: number): Promise<Buffer> =>
  sharp({ create: { width: ancho, height: alto, channels: 3, background: { r, g, b } } }).png().toBuffer()

let quitarStorage: () => void = () => {}
test.beforeAll(() => { quitarStorage = servirStorage() })
test.afterAll(() => { quitarStorage() })

test.beforeAll(async () => {
  test.setTimeout(120_000)
  if (!DB || DB === 'activopos') throw new Error('Este spec escribe: define TEST_DB con una base TEMPORAL')
  slug = sql(`SELECT catalog_slug FROM businesses WHERE id=${BID} AND name LIKE 'ZZ%'`)
  if (!slug) throw new Error(`El negocio ${BID} no es de pruebas`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET catalog_active=1, active=1, evento_enabled=1, phone='0414-0000000' WHERE id=${BID}`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,tema,updated_at) VALUES (${BID},'${slug}','ZZ Panel Gran Fondo',2027,'2027-09-08','vdv2027',NOW(3))`)
  eventoId = Number(sql(`SELECT id FROM eventos WHERE business_id=${BID}`))
  carpetaImagenes = path.join('storage', 'tenants', String(BID), 'evento')

  const userId = Number(sql(`SELECT id FROM users WHERE business_id=${BID} AND role='admin' ORDER BY id LIMIT 1`))
  token = await new SignJWT({ userId, businessId: BID, role: 'admin', name: 'ZZ B Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('2h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  admin = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
  for (const empresa of ['ZZ Marca Alfa', 'ZZ Marca Beta']) {
    const res = await admin.post(`/api/evento/${eventoId}/patrocinios`, { data: { empresa, contacto_nombre: 'ZZ Contacto', telefono: '04143954211', modalidad: 'temporada', precio_usd: 100 } })
    expect(res.ok(), await res.text()).toBe(true)
  }
})

test.afterAll(() => {
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0 WHERE id=${BID}`)
  rmSync(carpetaImagenes, { recursive: true, force: true })
})

test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: 'activopos_session', value: token, url: BASE }])
})

test('Evento: cifras (km, ciclistas, ediciones) se guardan y salen en la landing', async ({ page }) => {
  await page.goto('/configuracion?tab=evento', { waitUntil: 'networkidle' })
  await expect(page.getByLabel('Kilómetros')).toBeVisible()
  await foto(page, '01-evento-cifras-antes')
  await page.getByLabel('Kilómetros').fill('210')
  await page.getByLabel('Ciclistas').fill('500')
  await page.getByLabel('Ediciones').fill('5')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('Evento guardado.')).toBeVisible()
  expect(JSON.parse(sql(`SELECT cifras FROM eventos WHERE id=${eventoId}`))).toEqual({ kilometros: 210, ciclistas: '500', ediciones: '5' })
  await foto(page, '02-evento-cifras-guardadas')

  await page.goto(`/evento/${slug}`, { waitUntil: 'networkidle' })
  const cifras = page.getByTestId('cifras')
  await expect(cifras).toContainText('210')
  await expect(cifras).toContainText('500')
  await expect(cifras).toContainText('ediciones')

  // Kilómetros inválidos: el navegador no deja enviar y no cambia nada.
  await page.goto('/configuracion?tab=evento', { waitUntil: 'networkidle' })
  await page.getByLabel('Kilómetros').fill('0')
  await page.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByLabel('Kilómetros')).toHaveJSProperty('validity.valid', false)
  expect(JSON.parse(sql(`SELECT cifras FROM eventos WHERE id=${eventoId}`)).kilometros).toBe(210)
})

test('Sitio: subir portada y kit; la landing las sirve con srcset 768/1280/1920', async ({ page }) => {
  await abrirSitio(page)
  await foto(page, '03-sitio-imagenes-vacio')
  await page.locator('#img-portada').setInputFiles({ name: 'portada.png', mimeType: 'image/png', buffer: await png(2400, 1400, 142, 43, 43) })
  await expect(page.getByAltText('Foto de portada')).toBeVisible()
  await page.locator('#img-kit').setInputFiles({ name: 'kit.png', mimeType: 'image/png', buffer: await png(2000, 1500, 217, 138, 50) })
  await expect(page.getByAltText('Foto del kit')).toBeVisible()
  await foto(page, '04-sitio-imagenes-subidas')

  const publico = await page.context().newPage()
  await publico.goto(`/evento/${slug}`, { waitUntil: 'networkidle' })
  for (const dentro of ['seccion-portada', 'seccion-kit']) {
    const img = publico.getByTestId(dentro).locator('img').first()
    const srcset = (await img.getAttribute('srcset')) ?? ''
    const candidatos = srcset.split(',').map(s => s.trim().split(' '))
    expect(candidatos.map(c => c[1])).toEqual(['768w', '1280w', '1920w'])
    for (const [url] of candidatos) {
      const res = await publico.request.get(url)
      expect(res.status(), url).toBe(200)
    }
    await expect(img).toHaveJSProperty('complete', true)
  }
  await expect(publico.getByTestId('muy-pronto')).toHaveCount(0)
  await foto(publico, '05-landing-con-imagenes')
  await publico.close()

  // Quitar la foto del kit: vuelve "Muy pronto" y se borran sus archivos.
  const antes = sql(`SELECT JSON_UNQUOTE(JSON_EXTRACT(imagenes,'$.kit')) FROM eventos WHERE id=${eventoId}`)
  await page.getByRole('button', { name: 'Quitar' }).nth(1).click()
  await expect(page.getByAltText('Foto del kit')).toHaveCount(0)
  expect(sql(`SELECT JSON_EXTRACT(imagenes,'$.kit') FROM eventos WHERE id=${eventoId}`)).toMatch(/NULL|^$/i)
  await expect.poll(async () => (await page.request.get(antes.replace('.webp', '-768.webp'))).status()).toBe(404)
})

test('Patrocinantes: interruptor "Publicar por acuerdo del organizador"', async ({ page }) => {
  await page.goto('/configuracion?tab=evento', { waitUntil: 'networkidle' })
  await page.getByRole('navigation', { name: 'Evento' }).getByRole('button', { name: 'Patrocinantes' }).click()
  const tarjeta = page.getByTestId('patrocinante').filter({ hasText: 'ZZ Marca Alfa' })
  await tarjeta.getByRole('button', { name: 'Logo y activos' }).click()
  await expect(page.getByText('Publicar por acuerdo del organizador')).toBeVisible()
  await foto(page, '06-publicar-por-acuerdo-apagado')

  // Sin nota no se guarda (el servidor la exige).
  await page.getByLabel('Mostrar su logo sin pago registrado').check()
  await page.getByRole('button', { name: 'Guardar publicación' }).click()
  await expect.poll(() => sql(`SELECT publicado_organizador FROM patrocinios WHERE evento_id=${eventoId} AND empresa='ZZ Marca Alfa'`)).toBe('0')

  await page.getByLabel('Nota (quién lo autorizó)').fill('Acuerdo verbal con el organizador')
  await page.getByRole('button', { name: 'Guardar publicación' }).click()
  await expect.poll(() => sql(`SELECT CONCAT(publicado_organizador,'|',publicado_nota) FROM patrocinios WHERE evento_id=${eventoId} AND empresa='ZZ Marca Alfa'`)).toBe('1|Acuerdo verbal con el organizador')
  await foto(page, '07-publicar-por-acuerdo-encendido')

  // Apagar y volver a encender (queda encendido para la prueba de puntos).
  await page.getByLabel('Mostrar su logo sin pago registrado').uncheck()
  await page.getByRole('button', { name: 'Guardar publicación' }).click()
  await expect.poll(() => sql(`SELECT publicado_organizador FROM patrocinios WHERE evento_id=${eventoId} AND empresa='ZZ Marca Alfa'`)).toBe('0')
  await page.getByLabel('Mostrar su logo sin pago registrado').check()
  await page.getByLabel('Nota (quién lo autorizó)').fill('Acuerdo verbal con el organizador')
  await page.getByRole('button', { name: 'Guardar publicación' }).click()
  await expect.poll(() => sql(`SELECT publicado_organizador FROM patrocinios WHERE evento_id=${eventoId} AND empresa='ZZ Marca Alfa'`)).toBe('1')
})

test('Puntos: crear, editar, ordenar, asignar marcas y principal', async ({ page }) => {
  await abrirSitio(page)
  const crear = async (nombre: string, km: string, lugar: string, servicio: string): Promise<void> => {
    await page.getByRole('button', { name: 'Nuevo punto' }).click()
    await page.getByLabel('Nombre', { exact: true }).fill(nombre)
    await page.getByLabel('Kilómetro').fill(km)
    await page.getByLabel('Lugar').fill(lugar)
    await page.getByLabel(servicio).check()
    await page.getByLabel('Visible en el sitio').check()
    await page.getByRole('button', { name: 'Guardar punto' }).click()
    await expect(page.getByTestId('punto-panel').filter({ hasText: nombre })).toBeVisible()
  }
  await foto(page, '08-puntos-vacio')
  await crear('ZZ Punto Uno', '40', 'Pampatar', 'Agua')
  await crear('ZZ Punto Dos', '90', 'La Asunción', 'Médico')
  await crear('ZZ Punto Tres', '150', 'Juangriego', 'Gel')
  await foto(page, '09-puntos-creados')

  // Editar el segundo: otro lugar y suma isotónico.
  await page.getByTestId('punto-panel').filter({ hasText: 'ZZ Punto Dos' }).getByRole('button', { name: 'Editar' }).click()
  await page.getByLabel('Lugar').fill('Casco de La Asunción')
  await page.getByLabel('Isotónico').check()
  await foto(page, '10-punto-editando')
  await page.getByRole('button', { name: 'Guardar punto' }).click()
  await expect(page.getByTestId('punto-panel').filter({ hasText: 'Casco de La Asunción' })).toBeVisible()
  expect(sql(`SELECT servicios FROM evento_puntos WHERE evento_id=${eventoId} AND nombre='ZZ Punto Dos'`)).toContain('isotonico')

  // Ordenar: bajar el primero un lugar.
  await page.getByTestId('punto-panel').first().getByRole('button', { name: 'Bajar' }).click()
  await expect(page.getByTestId('punto-panel').first()).toContainText('ZZ Punto Dos')
  expect(sql(`SELECT GROUP_CONCAT(nombre ORDER BY orden SEPARATOR ',') FROM evento_puntos WHERE evento_id=${eventoId}`)).toBe('ZZ Punto Dos,ZZ Punto Uno,ZZ Punto Tres')
  await foto(page, '11-puntos-ordenados')

  // Marcas: las dos en el Uno, la Beta como principal.
  await page.getByTestId('punto-panel').filter({ hasText: 'ZZ Punto Uno' }).getByRole('button', { name: 'Editar' }).click()
  await page.getByLabel('ZZ Marca Alfa').check()
  await page.getByLabel('ZZ Marca Beta').check()
  await page.getByLabel('ZZ Marca Beta').locator('xpath=ancestor::div[1]').getByRole('button', { name: 'Hacer principal' }).click()
  await foto(page, '12-punto-marcas-principal')
  await page.getByRole('button', { name: 'Guardar punto' }).click()
  await expect(page.getByTestId('punto-panel').filter({ hasText: '2 marca(s)' })).toBeVisible()
  expect(sql(`SELECT GROUP_CONCAT(CONCAT(p.empresa,':',m.principal) ORDER BY p.empresa SEPARATOR ',') FROM evento_punto_marcas m JOIN patrocinios p ON p.id=m.patrocinio_id JOIN evento_puntos e ON e.id=m.punto_id WHERE e.nombre='ZZ Punto Uno'`)).toBe('ZZ Marca Alfa:0,ZZ Marca Beta:1')

  // En la landing: Alfa se ve (publicada por acuerdo); Beta no (sin pago ni acuerdo).
  const publico = await page.context().newPage()
  await publico.goto(`/evento/${slug}/ruta`, { waitUntil: 'networkidle' })
  const tarjetas = publico.getByTestId('estacion-ruta')
  // La ruta ordena por kilómetro (es una ruta); el orden manual solo manda en el panel.
  await expect(tarjetas.first()).toContainText('ZZ Punto Uno')
  await expect(tarjetas.nth(1)).toContainText('ZZ Punto Dos')
  const uno = tarjetas.filter({ hasText: 'ZZ Punto Uno' })
  await expect(uno.getByTestId('estacion-marcas')).toContainText('ZZ Marca Alfa')
  await expect(uno.getByTestId('estacion-marcas')).not.toContainText('ZZ Marca Beta')
  await foto(publico, '13-landing-puntos')
  await publico.close()
})

test('Salida y meta: se editan en Sitio, se guardan y vacíos quedan en null', async ({ page }) => {
  await abrirSitio(page)
  const form = page.getByTestId('form-extremos')
  await form.getByLabel('Nombre de la salida (opcional)').fill('ZZ Pampatar')
  await form.getByLabel('Nombre de la meta (opcional)').fill('ZZ El Valle')
  await form.getByRole('button', { name: 'Guardar' }).click()
  await expect(page.getByText('Salida y meta guardadas.')).toBeVisible()
  expect(sql(`SELECT CONCAT(salida_nombre,'|',meta_nombre) FROM eventos WHERE id=${eventoId}`)).toBe('ZZ Pampatar|ZZ El Valle')
  await form.getByLabel('Nombre de la salida (opcional)').fill('')
  await form.getByLabel('Nombre de la meta (opcional)').fill('')
  await form.getByRole('button', { name: 'Guardar' }).click()
  await expect.poll(() => sql(`SELECT CONCAT(salida_nombre IS NULL, meta_nombre IS NULL) FROM eventos WHERE id=${eventoId}`)).toBe('11')
})

test('Vista previa: generar, abrir, copiar y revocar', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  sql(`UPDATE eventos SET tema='clasico' WHERE id=${eventoId}`)
  await abrirSitio(page)
  await foto(page, '14-vista-previa-sin-enlace')
  await page.getByRole('button', { name: 'Ver vista previa' }).click()
  const campo = page.locator('#vp-url')
  await expect(campo).toBeVisible()
  const url = await campo.inputValue()
  expect(url).toContain('?vp=')
  await page.getByRole('button', { name: 'Copiar' }).click()
  await expect(page.getByText('Enlace copiado.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url)
  await foto(page, '15-vista-previa-enlace')

  const publico = await context.newPage()
  await publico.goto(`/evento/${slug}?vp=${new URL(url).searchParams.get('vp')}`, { waitUntil: 'networkidle' })
  await expect(publico.getByTestId('landing-vdv')).toBeVisible()
  await expect(publico.getByTestId('franja-vista-previa')).toBeVisible()
  await foto(publico, '16-vista-previa-abierta')

  await page.getByRole('button', { name: 'Revocar enlaces' }).click()
  await expect(page.getByText('Enlaces revocados.')).toBeVisible()
  await expect(page.locator('#vp-url')).toHaveCount(0)
  await foto(page, '17-vista-previa-revocada')
  await publico.reload({ waitUntil: 'networkidle' })
  await expect(publico.getByTestId('landing-vdv')).toHaveCount(0)
  await publico.close()
})
