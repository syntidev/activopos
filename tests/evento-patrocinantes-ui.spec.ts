import path from 'path'
import { rmSync } from 'fs'
import { test, request as pwRequest, type APIRequestContext, type Page } from '@playwright/test'
import { expect } from './helpers/expect'
import { SignJWT } from 'jose'
import sharp from 'sharp'
import { envValue, sql } from './alta-helpers'
import { ensureOwnBusinessA } from './helpers/own-business'
import { servirStorage } from './helpers/storage-publico'
import { businessDateKey, shiftDateKey } from '../src/lib/business-day'
import { whatsappUrl } from '../src/lib/whatsapp-message'

/**
 * UI de patrocinios (L2-B). SOLO en una base temporal: TEST_DB = la base del dev server, arrancado sin antesala.
 * Con EVENTO_200K_ANTESALA=1 (en el server y en el spec) corre solo la prueba de la portada tapada.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3001'
const DB = process.env.TEST_DB ?? ''
const BID = ensureOwnBusinessA({ guardarEnv: false }).businessId
const HOY = businessDateKey()
const ANTESALA = process.env.EVENTO_200K_ANTESALA === '1'
const CAPTURAS = path.join('.doc', 'evento-200k', 'capturas', 'L2')
const ANCHOS = [375, 768, 1024, 1280] as const

test.use({ baseURL: BASE, storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial', timeout: 240_000 })

let admin: APIRequestContext
let token = ''
let slug = ''
let api = ''
const id = { oficial: 0, aliado: 0, vencido: 0, impago: 0 }

interface Creado { id: number; patrocinio: { id: number }; activo: { id: number } }

async function post(url: string, data: unknown): Promise<Creado> {
  const res = await admin.post(url, { data })
  expect(res.ok(), `${url}: ${await res.text()}`).toBe(true)
  return await res.json() as Creado
}

const alta = async (empresa: string, extra: Record<string, unknown>): Promise<number> =>
  (await post(`${api}/patrocinios`, { empresa, contacto_nombre: 'ZZ Contacto', telefono: '04143954211', modalidad: 'temporada', ...extra })).patrocinio.id

const pagar = (pid: number, data: Record<string, unknown>) =>
  post(`${api}/patrocinios/${pid}/pago`, { monto: 100, metodo: 'Zelle', fecha: HOY, ...data })

async function sinDesborde(page: Page, donde: string): Promise<void> {
  const sobra = await page.evaluate(() => {
    const ancho = document.documentElement.clientWidth
    return [document.documentElement, ...Array.from(document.querySelectorAll('main, main > *'))]
      .filter(e => e.scrollWidth - ancho > 1).map(e => `${e.tagName}.${e.className}: ${e.scrollWidth}>${ancho}`)
  })
  expect(sobra, donde).toEqual([])
}

/** B1/B2: ningún logo recortado (object-fit: contain) y ninguna grilla de logos con una casilla sola en la última fila. */
async function logosSanos(page: Page, donde: string): Promise<void> {
  const r = await page.evaluate(() => ({
    cover: Array.from(document.querySelectorAll<HTMLImageElement>('img[data-logo-src]')).filter(i => getComputedStyle(i).objectFit !== 'contain').length,
    huerfanas: Array.from(document.querySelectorAll('ul[data-cm]')).filter(ul => {
      const m = new Map<number, number>()
      for (const li of Array.from(ul.children)) { const y = Math.round(li.getBoundingClientRect().top); m.set(y, (m.get(y) ?? 0) + 1) }
      const filas = [...m.values()]
      return filas.length > 1 && filas[filas.length - 1] === 1
    }).length,
  }))
  expect(r, donde).toEqual({ cover: 0, huerfanas: 0 })
}

const foto = (page: Page, nombre: string) => page.screenshot({ path: path.join(CAPTURAS, `${nombre}.png`), fullPage: true })

let quitarStorage: () => void = () => {}
test.beforeAll(() => { quitarStorage = servirStorage() })
test.afterAll(() => { quitarStorage() })

test.beforeAll(async () => {
  test.setTimeout(120_000)
  if (!DB || DB === 'activopos') throw new Error('Este spec escribe: define TEST_DB con una base TEMPORAL')
  slug = sql(`SELECT catalog_slug FROM businesses WHERE id=${BID} AND name LIKE 'ZZ%'`)
  if (!slug) throw new Error(`El negocio ${BID} no es de pruebas`)
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZB Evento Kit'`)
  const config = JSON.stringify({ nombre_evento: 'ZZB Gran Fondo', fecha_texto: '', badge_hero: '', seo_title: '', seo_description: '', activo: true, mostrar_en_header: false })
  sql(`UPDATE businesses SET catalog_active=1, active=1, reservas_enabled=1, evento_enabled=1, kit200k_config='${config}' WHERE id=${BID}`)
  sql(`INSERT INTO products (business_id,name,images,price_per_unit_usd,sale_mode,product_type,active,updated_at) VALUES (${BID},'ZZB Evento Kit','[]',50,'unit','combo',1,NOW(3))`)
  sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (${BID},'${slug}','ZZB Gran Fondo 200K',2027,'2027-09-08',NOW(3))`)
  api = `/api/evento/${Number(sql(`SELECT id FROM eventos WHERE business_id=${BID}`))}`

  const userId = Number(sql(`SELECT id FROM users WHERE business_id=${BID} AND role='admin' ORDER BY id LIMIT 1`))
  token = await new SignJWT({ userId, businessId: BID, role: 'admin', name: 'ZZ B Admin' })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h')
    .sign(new TextEncoder().encode(envValue('JWT_SECRET')))
  admin = await pwRequest.newContext({ baseURL: BASE, extraHTTPHeaders: { cookie: `activopos_session=${token}` } })
})

test.afterAll(() => {
  sql(`DELETE FROM eventos WHERE business_id=${BID}`)
  sql(`UPDATE businesses SET evento_enabled=0, reservas_enabled=0, kit200k_config=NULL WHERE id=${BID}`)
  sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZB Evento Kit'`)
  rmSync(path.join('storage', 'tenants', String(BID), 'evento'), { recursive: true, force: true })
})

test('antesala encendida: la portada sigue tapada; el muro queda visible', async ({ page }) => {
  test.skip(!ANTESALA, 'Se corre aparte con EVENTO_200K_ANTESALA=1')
  const portada = (await post(`${api}/activos`, { tipo: 'web', nombre: 'Portada', ubicacion: 'portada_oficial', precio_usd: 100, cupos: 5 })).activo.id
  const muro = (await post(`${api}/activos`, { tipo: 'web', nombre: 'Muro', ubicacion: 'pagina', precio_usd: 100, cupos: 5 })).activo.id
  await pagar(await alta('ZZ Tapado', { precio_usd: 100, activo_ids: [portada, muro] }), {})
  await page.goto(`/evento/${slug}`)
  await expect(page.getByTestId('franja-oficial')).toHaveCount(0)
  await expect(page.getByText('ZZ Tapado')).toHaveCount(0)
  await page.goto(`/evento/${slug}/patrocinantes`)
  await expect(page.getByText('ZZ Tapado')).toBeVisible()
})

test('sin patrocinantes: sin franjas y el muro invita', async ({ page }) => {
  test.skip(ANTESALA)
  await page.goto(`/evento/${slug}`)
  await expect(page.getByRole('link', { name: 'Reserva tu kit' })).toBeVisible()
  await expect(page.locator('[data-testid^="franja-"]')).toHaveCount(0)
  await page.goto(`/evento/${slug}/patrocinantes`)
  await expect(page.getByText('Sé el primero en patrocinar el 200K')).toBeVisible()
  await foto(page, 'muro-vacio-1280')

  // Sin el módulo Evento: ni enlace ni muro.
  sql(`UPDATE businesses SET evento_enabled=0 WHERE id=${BID}`)
  await page.goto(`/evento/${slug}`)
  await expect(page.getByRole('link', { name: 'Patrocinantes del 200K' })).toHaveCount(0)
  expect((await page.goto(`/evento/${slug}/patrocinantes`))?.status()).toBe(404)
  sql(`UPDATE businesses SET evento_enabled=1 WHERE id=${BID}`)
})

test('pagado visible en sus ubicaciones; impago y vencido invisibles', async ({ page }) => {
  test.skip(ANTESALA)
  const web: Record<string, number> = {}
  for (const u of ['portada_oficial', 'portada_franja', 'pagina', 'kit', 'pie']) {
    web[u] = (await post(`${api}/activos`, { tipo: 'web', nombre: `ZZ ${u}`, ubicacion: u, precio_usd: 100, cupos: 10 })).activo.id
  }
  const arco = (await post(`${api}/activos`, { tipo: 'fisico', nombre: 'ZZ Arco de meta', precio_usd: 80, cupos: 2 })).activo.id
  const oficial = (await post(`${api}/niveles`, { nombre: 'Patrocinador oficial', precio_temporada_usd: 500, precio_mensual_usd: 60, cupos_max: 3, orden: 0, tamano: 'grande', activo_ids: [web.portada_oficial, web.pagina, web.kit, arco] })).id
  const aliado = (await post(`${api}/niveles`, { nombre: 'Aliado', precio_temporada_usd: 200, precio_mensual_usd: 30, cupos_max: 8, orden: 1, tamano: 'mediano', activo_ids: [web.portada_franja, web.pagina, web.pie] })).id

  id.oficial = await alta('ZZ Cauchos Margarita', { nivel_id: oficial, url_destino: 'https://example.com/cauchos', frase: 'Rodamos contigo en cada kilómetro' })
  const logo = await sharp({ create: { width: 600, height: 200, channels: 4, background: { r: 11, g: 79, b: 204, alpha: 1 } } }).png().toBuffer()
  const subida = await admin.post(`${api}/patrocinios/${id.oficial}/logo`, { multipart: { file: { name: 'logo.png', mimeType: 'image/png', buffer: logo } } })
  expect(subida.status(), await subida.text()).toBe(201)
  await pagar(id.oficial, { monto: 500 })
  id.aliado = await alta('ZZ Panadería La Cima', { nivel_id: aliado })
  await pagar(id.aliado, { monto: 200 })
  id.vencido = await alta('ZZ Vencido C.A.', { nivel_id: aliado })
  await pagar(id.vencido, { monto: 200, vigente_desde: shiftDateKey(HOY, -60), vigente_hasta: shiftDateKey(HOY, -1) })
  id.impago = await alta('ZZ Impago C.A.', { nivel_id: aliado })

  const nunca = async (): Promise<void> => {
    await expect(page.getByText('ZZ Impago C.A.')).toHaveCount(0)
    await expect(page.getByText('ZZ Vencido C.A.')).toHaveCount(0)
  }
  for (const ancho of ANCHOS) {
    await page.setViewportSize({ width: ancho, height: 900 })
    await page.goto(`/evento/${slug}`)
    await expect(page.getByTestId('franja-oficial').getByRole('img', { name: 'ZZ Cauchos Margarita' })).toBeVisible()
    await expect(page.getByTestId('franja-aliados').getByText('ZZ Panadería La Cima')).toBeVisible()
    await expect(page.getByTestId('franja-pie').getByText('ZZ Panadería La Cima')).toBeVisible()
    await nunca()
    await logosSanos(page, `portada ${ancho}`)
    await sinDesborde(page, `portada ${ancho}`)
    await foto(page, `portada-${ancho}`)

    await page.goto(`/evento/${slug}/patrocinantes`)
    await expect(page.getByTestId('muro-nivel')).toHaveCount(2)
    await expect(page.getByTestId('muro-nivel').first()).toContainText('Patrocinador oficial')
    await nunca()
    await logosSanos(page, `muro ${ancho}`)
    await sinDesborde(page, `muro ${ancho}`)
    await foto(page, `muro-${ancho}`)

    await page.goto(`/evento/${slug}/kit`)
    const franjaKit = page.getByTestId('franja-kit')
    await franjaKit.scrollIntoViewIfNeeded()
    await expect(franjaKit.getByRole('img', { name: 'ZZ Cauchos Margarita' })).toBeVisible()
    await nunca()
    await logosSanos(page, `kit ${ancho}`)
    await sinDesborde(page, `kit ${ancho}`)
    await page.screenshot({ path: path.join(CAPTURAS, `kit-${ancho}.png`) })
  }
  await expect(page.getByTestId('franja-kit').getByTestId('cuadro-patrocinante')).toHaveAttribute('href', `/evento/${slug}/r/${id.oficial}?u=kit`)
})

test('panel: estados, abono, anulación, "Activo sin pago" y WhatsApp internacional', async ({ page }) => {
  test.skip(ANTESALA)
  expect(whatsappUrl('04143954211', 'x')).toBe('https://wa.me/584143954211?text=x')
  await page.context().addCookies([{ name: 'activopos_session', value: token, url: BASE }])
  const vista = (nombre: string) => page.getByRole('navigation', { name: 'Evento' }).getByRole('button', { name: nombre })
  const seccion = (nombre: string) => page.getByRole('navigation', { name: 'Patrocinantes' }).getByRole('button', { name: nombre })
  const tarjeta = (empresa: string) => page.getByTestId('patrocinante').filter({ hasText: empresa })

  await page.goto('/configuracion?tab=evento')
  await vista('Patrocinantes').click()
  await expect(tarjeta('ZZ Impago')).toContainText('Esperando pago')
  await expect(tarjeta('ZZ Vencido')).toContainText('Vencido')
  await expect(tarjeta('ZZ Cauchos')).toContainText('Activo hasta')
  await expect(tarjeta('ZZ Cauchos').getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/584143954211\?/)

  // Cambiar de paquete sin tocar el precio toma el del paquete nuevo.
  const nivelAliado = Number(sql("SELECT n.id FROM patrocinio_niveles n JOIN eventos e ON e.id=n.evento_id WHERE n.nombre='Aliado' AND e.business_id=" + BID))
  await alta('ZZ Cambia Paquete', { nivel_id: nivelAliado })
  await page.reload()
  await vista('Patrocinantes').click()
  await tarjeta('ZZ Cambia').getByRole('button', { name: 'Editar' }).click()
  await page.getByRole('dialog').getByLabel('Paquete').selectOption({ label: 'Patrocinador oficial' })
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar' }).click()
  await expect(tarjeta('ZZ Cambia')).toContainText('$500.00')

  // Abono parcial desde la lista: queda activo pero todavía no cubre la cuota.
  const dialogo = page.getByRole('dialog')
  await tarjeta('ZZ Impago').getByRole('button', { name: 'Registrar pago' }).click()
  await dialogo.getByLabel('Monto (USD)').fill('50')
  await dialogo.getByLabel('Método').fill('Pago móvil')
  await dialogo.getByLabel('Referencia (opcional)').fill('0099')
  await dialogo.getByRole('button', { name: 'Registrar pago' }).click()
  await expect(tarjeta('ZZ Impago')).toContainText('Falta pago')

  await seccion('Cobranza').click()
  const abonada = page.getByTestId('cuota-abonada').filter({ hasText: 'ZZ Impago' })
  await expect(abonada).toContainText('$150.00')
  await expect(abonada).toContainText('Bs.')
  await expect(abonada.getByRole('link', { name: 'Recordar' })).toHaveAttribute('href', /^https:\/\/wa\.me\/584143954211\?/)

  await abonada.getByRole('button', { name: 'Registrar pago' }).click()
  await dialogo.getByLabel('Método').fill('Zelle')
  await dialogo.getByRole('button', { name: 'Registrar pago' }).click()
  const cobrada = page.getByTestId('cuota-cobrada').filter({ hasText: 'ZZ Impago' })
  await expect(cobrada.getByTestId('pago')).toHaveCount(2)

  await cobrada.getByTestId('pago').last().getByRole('button', { name: 'Anular' }).click()
  await dialogo.getByLabel('Motivo').fill('Se registró dos veces')
  await dialogo.getByRole('button', { name: 'Anular pago' }).click()
  await expect(abonada).toContainText('Anulado: Se registró dos veces')
  await expect(abonada).not.toContainText('Activo sin pago')

  // Sin ningún pago válido: ahora sí es "Activo sin pago".
  await abonada.getByTestId('pago').first().getByRole('button', { name: 'Anular' }).click()
  await dialogo.getByLabel('Motivo').fill('El pago móvil no llegó')
  await dialogo.getByRole('button', { name: 'Anular pago' }).click()
  await expect(page.getByTestId('cuota-por_cobrar').filter({ hasText: 'ZZ Impago' })).toContainText('Activo sin pago')

  // Un vencido que se queda con saldo se puede cobrar.
  const vencida = page.getByTestId('cuota-cobrada').filter({ hasText: 'ZZ Vencido' })
  await vencida.getByRole('button', { name: 'Anular' }).click()
  await dialogo.getByLabel('Motivo').fill('Rebotó')
  await dialogo.getByRole('button', { name: 'Anular pago' }).click()
  await expect(page.getByTestId('cuota-por_cobrar').filter({ hasText: 'ZZ Vencido' }).getByRole('button', { name: 'Registrar pago' })).toBeVisible()

  // Mensual con meses atrasados: cuota vencida.
  const mensual = await alta('ZZ Mensual Atrasado', { modalidad: 'mensual', precio_usd: 30 })
  await pagar(mensual, { monto: 30, vigente_desde: shiftDateKey(HOY, -75), vigente_hasta: shiftDateKey(HOY, 40) })
  await page.reload()
  await vista('Patrocinantes').click()
  await seccion('Cobranza').click()
  await expect(page.getByTestId('cuota-vencida').first()).toContainText('ZZ Mensual Atrasado')

  for (const ancho of ANCHOS) {
    await page.setViewportSize({ width: ancho, height: 1400 })
    for (const nombre of ['Cobranza', 'Patrocinantes', 'Paquetes', 'Activos']) {
      await seccion(nombre).click()
      await sinDesborde(page, `${nombre} ${ancho}`)
      if (ancho === 375 || ancho === 1280) await foto(page, `panel-${nombre.toLowerCase()}-${ancho}`)
    }
  }
  await vista('Evento').click()
  await foto(page, 'panel-evento-1280')
})
