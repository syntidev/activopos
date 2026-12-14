import { test, type APIRequestContext } from '@playwright/test'
import { expect } from './helpers/expect'
import { sql } from './alta-helpers'
import { ensureOnbikeTemporal, ensureOwnBusinessA } from './helpers/own-business'
import { cleanToNative, legacyToClean, nativeToClean, parseCustomDomains, rewriteTarget } from '../src/lib/custom-domains'

/**
 * Subdominio del evento (L0 200K). Unitarios: puros, corren siempre.
 * HTTP: necesitan CUSTOM_DOMAINS en el servidor Y en el proceso de Playwright (si falta aquí, se saltan con aviso):
 *   export CUSTOM_DOMAINS="premium.zza.test=zza-pruebas:premium,200k.zza.test=zza-pruebas:evento"
 *   export TEST_DB=<base temporal> DB_NAME=<la misma> DATABASE_URL=mysql://root@127.0.0.1:3306/<la misma>
 *   npx next dev -p 3001                      # en una terminal, con esas variables
 *   E2E_BASE_URL=http://localhost:3001 npx playwright test evento-dominio   # en otra, con las mismas
 * Datos propios (negocio ZZA): activa kit y catálogo, y restaura al final. TEST_DB = la base del dev server.
 */
const { businessId: BID, slug: SLUG } = ensureOwnBusinessA({ guardarEnv: false })
const HOST = '200k.zza.test'
const EV = { host: HOST, slug: SLUG, kind: 'evento' as const }
const MAPEADO = (process.env.CUSTOM_DOMAINS ?? '').includes(`${HOST}=${SLUG}:evento`)
const SIN_MAPEO = `evento-dominio (HTTP) SALTADA: falta CUSTOM_DOMAINS con ${HOST}=${SLUG}:evento (ver cabecera del spec)`
if (!MAPEADO) console.warn(SIN_MAPEO)

test.describe('mapa de rutas del evento', () => {
  test('se acepta el tipo evento', () => {
    expect(parseCustomDomains('200k.onbikemargarita.com=onbike:evento')).toEqual([{ host: '200k.onbikemargarita.com', slug: 'onbike', kind: 'evento' }])
  })

  test('cada ruta limpia va a su nativa bajo /evento/<slug> y vuelve', () => {
    for (const p of ['/', '/kit', '/patrocinantes', '/se-patrocinante', '/preparacion', '/preparacion/mi-post', '/galeria', '/galeria/2026', '/r/12', '/reporte/abcdefghij0123456789']) {
      const nativa = `/evento/${SLUG}${p === '/' ? '' : p}`
      expect(rewriteTarget(EV, p), p).toBe(nativa)
      expect(legacyToClean(EV, nativa), nativa).toBe(p)
    }
  })

  test('todo lo demás queda fuera: ni tienda, ni panel, ni kit-200k, ni /c/', () => {
    for (const p of ['/tienda', '/productos', '/marcas', '/p/5', '/200k', '/kit-200k', '/privacidad', '/configuracion', '/login', '/c/onbike', '/kit/x', '/r/abc', '/reporte/corto', '/preparacion/../x', '/evento/otro']) {
      expect(rewriteTarget(EV, p), p).toBeNull()
    }
    expect(legacyToClean(EV, `/c/${SLUG}`)).toBeNull()
    expect(legacyToClean(EV, '/evento/otro-negocio/kit')).toBeNull()
    expect(cleanToNative('premium', '/kit')).toBeNull()
    expect(nativeToClean('evento', '/productos')).toBeNull()
  })
})

async function get(request: APIRequestContext, host: string | null, path: string): Promise<{ status: number; location: string | null; text: string }> {
  const res = await request.get(path, { maxRedirects: 0, headers: host ? { 'x-forwarded-host': host, 'x-forwarded-proto': 'https' } : {} })
  return { status: res.status(), location: res.headers()['location'] ?? null, text: await res.text() }
}

test.describe('subdominio del evento (HTTP)', () => {
  test.skip(!MAPEADO, SIN_MAPEO)
  // Páginas y APIs públicas: sin la sesión guardada del config (ese archivo no existe en un entorno limpio).
  test.use({ storageState: { cookies: [], origins: [] } })
  test.describe.configure({ mode: 'serial', timeout: 180_000 })
  let before: string[] = []

  test.beforeAll(() => {
    before = sql(`SELECT CONCAT_WS('|', catalog_active, reservas_enabled, IFNULL(HEX(kit200k_config),'')) FROM businesses WHERE id=${BID}`).split('|')
    const config = JSON.stringify({ nombre_evento: 'ZZA Gran Fondo', fecha_texto: '8 de septiembre', badge_hero: '', seo_title: '', seo_description: '', activo: true, mostrar_en_header: true })
    sql(`UPDATE businesses SET catalog_active=1, reservas_enabled=1, kit200k_config='${config}', evento_enabled=1 WHERE id=${BID}`)
    sql(`DELETE FROM eventos WHERE business_id=${BID}`)
    sql(`INSERT INTO eventos (business_id,slug,nombre,edicion,fecha_evento,updated_at) VALUES (${BID},'${SLUG}','ZZA Gran Fondo',2027,'2027-09-08',NOW(3))`)
    sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZA Evento Kit'`)
    sql(`INSERT INTO products (business_id,name,images,price_per_unit_usd,sale_mode,product_type,active,updated_at) VALUES (${BID},'ZZA Evento Kit','[]',50,'unit','combo',1,NOW(3))`)
  })

  test.afterAll(() => {
    const [catalog, reservas, config = ''] = before
    sql(`DELETE FROM products WHERE business_id=${BID} AND name='ZZA Evento Kit'`)
    sql(`DELETE FROM eventos WHERE business_id=${BID}`)
    sql(`UPDATE businesses SET evento_enabled=0, catalog_active=${catalog}, reservas_enabled=${reservas},kit200k_config=${config ? `UNHEX('${config.trim()}')` : 'NULL'} WHERE id=${BID}`)
  })

  test('/ es la portada, con canonical del subdominio', async ({ request }) => {
    const r = await get(request, HOST, '/')
    expect(r.status).toBe(200)
    expect(r.text).toContain('ZZA Gran Fondo')
    expect(r.text).toContain(`<link rel="canonical" href="https://${HOST}/"`)
    expect(r.text).toContain('href="/kit"')
  })

  test('/kit es la reserva con el encabezado 200K; ningún enlace relativo a la tienda (404 en el subdominio)', async ({ request }) => {
    const r = await get(request, HOST, '/kit')
    expect(r.status).toBe(200)
    expect(r.text).toContain('Reservar mi kit')
    // Desde ed28360 la reserva usa el encabezado y pie del sitio 200K: ya no enlaza a la tienda.
    expect(r.text).toContain('data-testid="cta-encabezado"')
    expect(r.text).not.toContain('href="/tienda"')
  })

  test('panel, tienda y APIs privadas → 404; sin redirección al panel', async ({ request }) => {
    for (const p of ['/configuracion', '/productos', '/login', '/escritorio', '/tienda', '/kit-200k', '/c/onbike', '/api/auth/login', '/api/catalog/onbike/order']) {
      expect((await get(request, HOST, p)).status, p).toBe(404)
    }
  })

  test('la ruta nativa en el subdominio → 301 a la limpia; slug sin evento → 404', async ({ request }) => {
    const r = await get(request, HOST, `/evento/${SLUG}/kit`)
    expect([r.status, r.location]).toEqual([301, `https://${HOST}/kit`])
    expect((await get(request, null, '/evento/no-existe-zz')).status).toBe(404)
  })

  test('/kit-200k y activopos.com siguen igual', async ({ request }) => {
    // /kit-200k es del slug fijo "onbike": 200 si tiene combo de kit activo; si no, 404. Con la venta abierta (sin telón).
    const restaurarOnbike = ensureOnbikeTemporal()
    sql(`UPDATE businesses SET kit200k_config='${JSON.stringify({ nombre_evento: 'ZZ', fecha_texto: '', badge_hero: '', seo_title: '', seo_description: '', activo: true, mostrar_en_header: false })}' WHERE catalog_slug='onbike'`)
    try {
      const combos = Number(sql("SELECT COUNT(*) FROM products p JOIN businesses b ON b.id=p.business_id WHERE b.catalog_slug='onbike' AND p.product_type='combo' AND p.active=1"))
      const kit = await get(request, null, '/kit-200k')
      expect(kit.status).toBe(combos > 0 ? 200 : 404)
      if (combos > 0) expect(kit.text).toContain('Reservar mi kit')
      expect((await get(request, null, `/evento/${SLUG}`)).status).toBe(200)
    } finally {
      restaurarOnbike()
    }
  })

  test('reservar desde el subdominio crea la reserva, igual que en activopos.com', async ({ request }) => {
    // El dev server de esta prueba va con SMTP_HOST apagado: no sale ningún correo.
    const kitId = Number(sql(`SELECT id FROM products WHERE business_id=${BID} AND name='ZZA Evento Kit'`))
    const data = {
      cliente_nombre: 'ZZA Cliente Evento', cliente_telefono: '04140000000', cliente_cedula: 'V-12345678', cliente_correo: 'zza@example.com',
      kit_id: kitId, kits: [{ componentes_tallas: { maillot: 'M', franela_dama: 'M' } }], extras: [],
    }
    try {
      const res = await request.post(`/api/public/reservas/${SLUG}`, { data, headers: { 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https' } })
      const body = await res.text()
      expect(res.ok(), body).toBe(true)
      expect(body).toContain('ticket_number')
      expect(Number(sql(`SELECT COUNT(*) FROM reservas WHERE business_id=${BID} AND cliente_nombre='ZZA Cliente Evento'`))).toBe(1)
    } finally {
      sql(`DELETE FROM reservas WHERE business_id=${BID} AND cliente_nombre='ZZA Cliente Evento'`)
    }
  })

  test('navegador: de la portada a la reserva (375 y 1280), con capturas', async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3001', extraHTTPHeaders: { 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https' } })
    const page = await ctx.newPage()
    for (const [width, height] of [[375, 812], [1280, 800]]) {
      await page.setViewportSize({ width, height })
      await page.goto('/')
      await expect(page.getByRole('heading', { level: 1, name: 'ZZA Gran Fondo' })).toBeVisible()
      await page.screenshot({ path: `.doc/evento-200k/capturas/L0/portada-${width}.png` })
      await page.getByRole('link', { name: 'Reserva tu kit' }).click()
      await expect(page).toHaveURL(/\/kit$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Kit oficial 2027' })).toBeVisible()
      await page.screenshot({ path: `.doc/evento-200k/capturas/L0/kit-${width}.png` })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `overflow ${width}`).toBeLessThanOrEqual(0)
    }
    await ctx.close()
  })
})
